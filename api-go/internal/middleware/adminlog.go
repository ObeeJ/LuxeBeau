package middleware

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"luxebeau/internal/domain"
)

// maxDetails is far more than any admin form sends.
const maxDetails = 10000

// RecordAdminActions saves every successful change an admin makes, on any route.
// What was sent is kept only for /admin routes, so private messages and uploads are not copied.
// Failing to save never undoes or hides the change itself; it is logged instead.
func RecordAdminActions(db *gorm.DB, logger *slog.Logger) gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.GetString("userRole") != "admin" || c.Request.Method == http.MethodGet || c.Request.Method == http.MethodHead {
			c.Next()
			return
		}
		var body []byte
		if c.Request.Body != nil && strings.Contains(c.Request.URL.Path, "/admin/") {
			var err error
			if body, err = io.ReadAll(c.Request.Body); err != nil { // already size-limited
				c.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"success": false, "error": gin.H{"code": "BAD_REQUEST", "message": "We couldn't read that request."}})
				return
			}
			c.Request.Body = io.NopCloser(bytes.NewReader(body))
		}
		c.Next()
		if c.Writer.Status() >= 400 {
			return
		}
		a := domain.AdminAction{
			AdminID: c.GetString("userID"), Method: c.Request.Method, Path: clip(c.Request.URL.Path, 255),
			Details: details(body), RequestID: c.GetString(RequestIDKey),
		}
		// The admin may close the page straight after clicking: still record it.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(c.Request.Context()), 5*time.Second)
		defer cancel()
		if err := db.WithContext(ctx).Create(&a).Error; err != nil {
			logger.Error("admin action not recorded", slog.String("admin", a.AdminID), slog.String("method", a.Method), slog.String("path", a.Path), slog.Any("error", err))
		}
	}
}

// details tidies what was sent, so padding can't push the real change out of the record, and says so if it was cut.
func details(body []byte) string {
	var tidy bytes.Buffer
	if json.Compact(&tidy, body) == nil {
		body = tidy.Bytes()
	}
	s := clip(string(body), maxDetails)
	if len([]rune(string(body))) > maxDetails {
		s = "[CUT SHORT] " + s
	}
	return s
}

// clip keeps at most n characters of valid text that PostgreSQL will accept.
func clip(s string, n int) string {
	s = strings.ReplaceAll(strings.ToValidUTF8(s, "?"), "\x00", "")
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}
