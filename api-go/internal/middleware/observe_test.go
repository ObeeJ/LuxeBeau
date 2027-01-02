package middleware

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"

	"luxebeau/internal/domain"
)

func TestRecordAdminActions(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:adminlog?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&domain.AdminAction{}); err != nil {
		t.Fatal(err)
	}
	r := gin.New()
	r.Use(func(c *gin.Context) { c.Set("userID", "admin-1"); c.Set("userRole", c.GetHeader("X-Role")) }, RecordAdminActions(db, slog.New(slog.NewTextHandler(io.Discard, nil))))
	echo := func(c *gin.Context) { b, _ := io.ReadAll(c.Request.Body); c.String(200, string(b)) }
	r.PATCH("/admin/users/:id", echo)
	r.GET("/admin/users/:id", echo)
	r.DELETE("/admin/users/:id", func(c *gin.Context) { c.String(409, "no") })

	r.POST("/escrows/:id/refund", echo)
	send := func(role, method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("X-Role", role)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		return w
	}
	w := send("admin", "PATCH", "/admin/users/7", `{"status":"suspended"}`)
	if w.Body.String() != `{"status":"suspended"}` {
		t.Fatalf("the handler no longer sees the request: %q", w.Body.String())
	}
	send("admin", "GET", "/admin/users/7", "")
	send("admin", "DELETE", "/admin/users/7", "")
	send("buyer", "POST", "/escrows/3/refund", `{}`)

	var got []domain.AdminAction
	db.Find(&got)
	if len(got) != 1 {
		t.Fatalf("recorded %d actions, want only the successful change", len(got))
	}
	if a := got[0]; a.AdminID != "admin-1" || a.Method != "PATCH" || a.Path != "/admin/users/7" || a.Details != `{"status":"suspended"}` {
		t.Fatalf("wrong record: %+v", a)
	}

	// Shared routes count too, without copying what was sent.
	if w := send("admin", "POST", "/escrows/3/refund", `{"note":"private"}`); w.Body.String() != `{"note":"private"}` {
		t.Fatalf("the handler no longer sees the request: %q", w.Body.String())
	}
	// Padding can't hide the real change.
	send("admin", "PATCH", "/admin/users/8", "{"+strings.Repeat(" ", 20000)+`"status":"active"}`)
	send("admin", "PATCH", "/admin/users/9", `{"x":"`+strings.Repeat("a", 20000)+`"}`)
	got = nil
	db.Order("id").Find(&got)
	if len(got) != 4 {
		t.Fatalf("recorded %d actions, want 4", len(got))
	}
	if got[1].Path != "/escrows/3/refund" || got[1].Details != "" || got[2].Details != `{"status":"active"}` || !strings.HasPrefix(got[3].Details, "[CUT SHORT]") {
		t.Fatalf("wrong records: %+v", got[1:3])
	}
}

func TestLogger_SaysWhoAndTellsGoneVisitorsFromFaults(t *testing.T) {
	var out bytes.Buffer
	r := gin.New()
	r.Use(RequestID(), Logger(slog.New(slog.NewJSONHandler(&out, nil))), Deadline(time.Minute)) // same order as the live server
	r.GET("/x", func(c *gin.Context) { c.Set("userID", "user-9"); c.Status(500) })

	r.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/x", nil))
	if s := out.String(); !strings.Contains(s, `"level":"ERROR"`) || !strings.Contains(s, `"user":"user-9"`) {
		t.Errorf("a fault should be an error that names the user: %s", s)
	}
	out.Reset()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	r.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/x", nil).WithContext(ctx))
	if s := out.String(); strings.Contains(s, `"level":"ERROR"`) || !strings.Contains(s, "visitor left") {
		t.Errorf("a visitor who left is not a fault: %s", s)
	}
}

func TestRequestID_IgnoresHugeOnes(t *testing.T) {
	r := gin.New()
	r.Use(RequestID())
	r.GET("/", func(c *gin.Context) {})
	for sent, keep := range map[string]bool{"abc-123": true, strings.Repeat("a", 500): false, "a b\tc": false} {
		req := httptest.NewRequest("GET", "/", nil)
		req.Header.Set(RequestIDHeader, sent)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if got := w.Header().Get(RequestIDHeader); (got == sent) != keep || got == "" {
			t.Errorf("sent %.20q, got %.20q", sent, got)
		}
	}
}

func TestRecovery_LogsWhereItHappened(t *testing.T) {
	var out bytes.Buffer
	r := gin.New()
	r.Use(RequestID(), Recovery(slog.New(slog.NewJSONHandler(&out, nil))))
	r.GET("/", func(c *gin.Context) { panic("boom") })
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest("GET", "/", nil))
	if w.Code != 500 || !strings.Contains(out.String(), "observe_test.go") || !strings.Contains(out.String(), w.Header().Get(RequestIDHeader)) {
		t.Errorf("code %d, log %s", w.Code, out.String())
	}
}
