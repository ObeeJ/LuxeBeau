package middleware

import (
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

func TestDeadline_StopsSlowWorkButNotStreams(t *testing.T) {
	r := gin.New()
	r.Use(Deadline(20*time.Millisecond, "/stream"))
	wait := func(c *gin.Context) {
		select {
		case <-c.Request.Context().Done():
			c.String(503, "stopped")
		case <-time.After(300 * time.Millisecond):
			c.String(200, "finished")
		}
	}
	r.GET("/slow", wait)
	r.GET("/stream", wait)
	for path, want := range map[string]int{"/slow": 503, "/stream": 200} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != want {
			t.Errorf("%s answered %d, want %d", path, w.Code, want)
		}
	}
}
