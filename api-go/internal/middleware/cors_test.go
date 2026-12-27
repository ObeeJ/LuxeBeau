package middleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

// Checkout sends Idempotency-Key. If the preflight answer leaves it out, every
// browser blocks "Place order" when the site and API are on different addresses.
func TestCORS_AllowsEveryHeaderTheSiteSends(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(CORS([]string{"https://shop.test"}))
	r.POST("/orders", func(c *gin.Context) { c.Status(http.StatusOK) })
	req := httptest.NewRequest(http.MethodOptions, "/orders", nil)
	req.Header.Set("Origin", "https://shop.test")
	req.Header.Set("Access-Control-Request-Method", "POST")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	allowed := strings.ToLower(w.Header().Get("Access-Control-Allow-Headers"))
	for _, h := range []string{"content-type", "idempotency-key", strings.ToLower(CSRFHeader)} {
		if !strings.Contains(allowed, h) {
			t.Errorf("preflight does not allow %q: %q", h, allowed)
		}
	}
}
