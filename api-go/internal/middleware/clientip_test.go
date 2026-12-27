package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestSiteVisitorIP(t *testing.T) {
	gin.SetMode(gin.TestMode)
	const zone, worker, visitor = "ours.workers.dev", "2a06:98c0:3600::103", "102.89.1.2"
	for name, tc := range map[string]struct{ from, zone, claimed, want string }{
		"our website":            {worker, zone, visitor, visitor},
		"our website, full name": {worker, "luxebeau." + zone, visitor, visitor},
		"someone else's worker":  {worker, "evil.workers.dev", visitor, worker},
		"look-alike worker":      {worker, "notours.workers.dev", visitor, worker},
		"a person faking it":     {"41.1.1.1", zone, visitor, "41.1.1.1"},
		"nonsense address":       {worker, zone, "1.2.3.4, 5.6.7.8", worker},
		"direct call":            {"41.1.1.1", "", "", "41.1.1.1"},
	} {
		r := gin.New()
		r.TrustedPlatform = gin.PlatformCloudflare
		r.Use(SiteVisitorIP(zone))
		r.GET("/", func(c *gin.Context) { c.String(200, c.ClientIP()) })
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.Header.Set("CF-Connecting-IP", tc.from)
		req.Header.Set("CF-Worker", tc.zone)
		req.Header.Set(SiteClientIPHeader, tc.claimed)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Body.String() != tc.want {
			t.Errorf("%s: counted as %s, want %s", name, w.Body.String(), tc.want)
		}
	}
}
