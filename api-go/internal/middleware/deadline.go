package middleware

import (
	"context"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// Deadline cancels a request's work after d. The server stops answering at 30
// seconds anyway; without this, the database query behind an abandoned answer
// would keep its connection and slow everyone else. Paths ending in one of
// except (long-lived streams) are left alone.
func Deadline(d time.Duration, except ...string) gin.HandlerFunc {
	return func(c *gin.Context) {
		for _, suffix := range except {
			if strings.HasSuffix(c.Request.URL.Path, suffix) {
				c.Next()
				return
			}
		}
		ctx, cancel := context.WithTimeout(c.Request.Context(), d)
		defer cancel()
		c.Request = c.Request.WithContext(ctx)
		c.Next()
	}
}
