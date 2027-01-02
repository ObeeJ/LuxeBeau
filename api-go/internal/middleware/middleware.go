package middleware

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/netip"
	"runtime/debug"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"golang.org/x/time/rate"
)

const RequestIDKey = "request_id"
const RequestIDHeader = "X-Request-Id"

// RequestID generates a UUID for every request, injects it into the Gin
// context under RequestIDKey, and echoes it back as X-Request-Id so clients
// and logs can correlate a request end-to-end.
func RequestID() gin.HandlerFunc {
	return func(c *gin.Context) {
		id := c.GetHeader(RequestIDHeader)
		if !validRequestID(id) {
			id = uuid.NewString()
		}
		c.Set(RequestIDKey, id)
		c.Header(RequestIDHeader, id)
		c.Next()
	}
}

// validRequestID keeps a caller's id only if it is short and plain, because it
// is copied into every log line.
func validRequestID(id string) bool {
	if id == "" || len(id) > 64 {
		return false
	}
	return !strings.ContainsFunc(id, func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_' || r == '.')
	})
}

func Logger(logger *slog.Logger) gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		// Keep the visitor's own context: Deadline swaps in one that is always cancelled by the time we log.
		visitor := c.Request.Context()
		path := c.Request.URL.Path
		raw := c.Request.URL.RawQuery

		c.Next()

		if raw != "" {
			path = path + "?" + raw
		}

		status := c.Writer.Status()
		duration := time.Since(start)
		requestID, _ := c.Get(RequestIDKey)

		attrs := []any{
			slog.String("method", c.Request.Method),
			slog.String("path", path),
			slog.Int("status", status),
			slog.Duration("duration", duration),
			slog.String("ip", c.ClientIP()),
			slog.Any("request_id", requestID),
		}
		if id := c.GetString("userID"); id != "" {
			attrs = append(attrs, slog.String("user", id))
		}
		switch {
		case status >= 500 && errors.Is(visitor.Err(), context.Canceled):
			// They closed the page before we answered; nothing broke.
			logger.Info("HTTP Request abandoned: visitor left", attrs...)
		case status >= 500:
			logger.Error("HTTP Request Failed", attrs...)
		case status >= 400:
			logger.Warn("HTTP Request Error", attrs...)
		default:
			logger.Info("HTTP Request Completed", attrs...)
		}
	}
}

func Recovery(logger *slog.Logger) gin.HandlerFunc {
	return func(c *gin.Context) {
		defer func() {
			if err := recover(); err != nil {
				logger.Error("Panic recovered", slog.Any("error", err), slog.String("path", c.Request.URL.Path),
					slog.String("request_id", c.GetString(RequestIDKey)), slog.String("stack", string(debug.Stack())))
				c.JSON(http.StatusInternalServerError, gin.H{
					"success": false,
					"error": gin.H{
						"code":    "INTERNAL_SERVER_ERROR",
						"message": "An unexpected error occurred. Please try again later.",
					},
				})
				c.Abort()
			}
		}()
		c.Next()
	}
}

// CORS allows credentialed requests only from an exact list of origins
// (ALLOWED_ORIGINS, comma separated). A wildcard is never honoured because
// session cookies ride on these requests.
func CORS(allowedOrigins []string) gin.HandlerFunc {
	allowed := make(map[string]bool, len(allowedOrigins))
	for _, o := range allowedOrigins {
		if o = strings.TrimRight(strings.TrimSpace(o), "/"); o != "" && o != "*" {
			allowed[o] = true
		}
	}
	return func(c *gin.Context) {
		origin := c.Request.Header.Get("Origin")
		c.Writer.Header().Add("Vary", "Origin")
		if origin != "" && allowed[origin] {
			c.Writer.Header().Set("Access-Control-Allow-Origin", origin)
			c.Writer.Header().Set("Access-Control-Allow-Credentials", "true")
			c.Writer.Header().Set("Access-Control-Allow-Headers", "Content-Type, Accept, Idempotency-Key, "+CSRFHeader)
			c.Writer.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS")
			c.Writer.Header().Set("Access-Control-Max-Age", "600")
		}
		c.Writer.Header().Set("X-Content-Type-Options", "nosniff")
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

// CSRFHeader must accompany every state-changing request. Browsers cannot
// attach a custom header cross-site without a CORS preflight, which CORS
// above only grants to allowed origins. Together with SameSite=Strict
// cookies this blocks cross-site request forgery.
const CSRFHeader = "X-LuxeBeau-Client"

func CSRF() gin.HandlerFunc {
	return func(c *gin.Context) {
		switch c.Request.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
			c.Next()
			return
		}
		if c.GetHeader(CSRFHeader) == "" {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
				"success": false,
				"error":   gin.H{"code": "CSRF_REJECTED", "message": "Request blocked. Please reload the page and try again."},
			})
			return
		}
		c.Next()
	}
}

type clientLimiter struct {
	limiter  *rate.Limiter
	lastSeen time.Time
}

// IPRateLimiter holds per-(route,IP) token-bucket state. Create one with
// NewIPRateLimiter and pass its RateLimit method as a Gin middleware.
// NOTE: state is in-process memory. Replace with a Redis-backed sliding window
// before running more than one API instance.
type IPRateLimiter struct {
	mu       sync.Mutex
	limiters map[string]*clientLimiter
}

func NewIPRateLimiter(ctx context.Context) *IPRateLimiter {
	rl := &IPRateLimiter{limiters: make(map[string]*clientLimiter)}
	go rl.cleanup(ctx)
	return rl
}

func (rl *IPRateLimiter) cleanup(ctx context.Context) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			rl.mu.Lock()
			for key, cl := range rl.limiters {
				if time.Since(cl.lastSeen) > 5*time.Minute {
					delete(rl.limiters, key)
				}
			}
			rl.mu.Unlock()
		}
	}
}

// network is who a limit applies to. One home or phone line owns a whole IPv6
// /64 block and can change address inside it at will, so the block counts as one.
func network(ip string) string {
	addr, err := netip.ParseAddr(ip)
	if err != nil || addr.Unmap().Is4() {
		return ip
	}
	p, err := addr.Prefix(64)
	if err != nil {
		return ip
	}
	return p.String()
}

// RateLimiter returns a middleware that limits requests by (route, IP).
// r: tokens per second; b: burst size.
func (rl *IPRateLimiter) RateLimit(r rate.Limit, b int) gin.HandlerFunc {
	return func(c *gin.Context) {
		key := c.FullPath() + "|" + network(c.ClientIP())
		rl.mu.Lock()
		cl, exists := rl.limiters[key]
		if !exists {
			cl = &clientLimiter{limiter: rate.NewLimiter(r, b)}
			rl.limiters[key] = cl
		}
		cl.lastSeen = time.Now()
		rl.mu.Unlock()

		if !cl.limiter.Allow() {
			c.JSON(http.StatusTooManyRequests, gin.H{
				"success": false,
				"error": gin.H{
					"code":    "TOO_MANY_REQUESTS",
					"message": "Too many requests. Please slow down and try again.",
				},
			})
			c.Abort()
			return
		}
		c.Next()
	}
}

// RateLimiter is kept for backward compatibility in tests. Production code
// should use NewIPRateLimiter and call RateLimit on the returned struct so the
// cleanup goroutine respects the server's shutdown context.
