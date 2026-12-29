package auth

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestRequireRole_BlocksAdminFromCustomerActions(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set("userRole", c.GetHeader("X-Test-Role"))
		c.Next()
	})
	r.POST("/orders", RequireRole("buyer", "seller", "artisan"), func(c *gin.Context) {
		c.Status(http.StatusCreated)
	})

	for _, tc := range []struct {
		role string
		want int
	}{
		{"buyer", http.StatusCreated},
		{"seller", http.StatusCreated},
		{"artisan", http.StatusCreated},
		{"admin", http.StatusForbidden},
		{"platform", http.StatusForbidden},
		{"", http.StatusForbidden},
	} {
		req := httptest.NewRequest(http.MethodPost, "/orders", nil)
		req.Header.Set("X-Test-Role", tc.role)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != tc.want {
			t.Fatalf("role=%q: got %d, want %d", tc.role, w.Code, tc.want)
		}
	}
}
