package auth

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func sessionServer(t *testing.T) (*gin.Engine, *Service, func()) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	svc, _, db := newTestService(t)
	h := &AuthHandler{service: svc, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	r := gin.New()
	r.POST("/refresh", h.Refresh)
	r.GET("/me", AuthMiddleware(svc), h.Me)
	return r, svc, func() { sqlDB, _ := db.DB(); _ = sqlDB.Close() }
}

// The answer to a visitor's failed renewal can arrive after they sign in, so it
// must not delete the cookies they have just been given.
func TestRefresh_FailureNeverDeletesCookies(t *testing.T) {
	r, _, _ := sessionServer(t)
	for _, cookie := range []string{"", "long-dead"} {
		req := httptest.NewRequest(http.MethodPost, "/refresh", nil)
		if cookie != "" {
			req.AddCookie(&http.Cookie{Name: RefreshCookie, Value: cookie})
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusUnauthorized || len(w.Header().Values("Set-Cookie")) != 0 {
			t.Fatalf("cookie %q: status %d, Set-Cookie %v", cookie, w.Code, w.Header().Values("Set-Cookie"))
		}
	}
}

// A database outage must not look like "your session is over".
func TestSession_DatabaseOutageDoesNotSignPeopleOut(t *testing.T) {
	r, svc, closeDB := sessionServer(t)
	u := verifiedUser(t, svc, svc.db, "outage@example.com")
	s, err := svc.StartSession(t.Context(), u)
	if err != nil {
		t.Fatal(err)
	}
	closeDB()
	me := httptest.NewRequest(http.MethodGet, "/me", nil)
	me.AddCookie(&http.Cookie{Name: AccessCookie, Value: s.AccessToken})
	renew := httptest.NewRequest(http.MethodPost, "/refresh", nil)
	renew.AddCookie(&http.Cookie{Name: RefreshCookie, Value: s.RefreshToken})
	for _, req := range []*http.Request{me, renew} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusInternalServerError {
			t.Errorf("%s answered %d, want 500", req.URL.Path, w.Code)
		}
	}
}
