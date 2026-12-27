package middleware

import (
	"net/netip"
	"strings"

	"github.com/gin-gonic/gin"
)

// SiteClientIPHeader carries the visitor's address when the website's Worker
// passes an API call on (web/worker.js).
const SiteClientIPHeader = "X-LuxeBeau-Visitor-IP"

// workerIP is the one address Cloudflare reports for every request a Worker
// sends to a site outside its own account.
var workerIP = netip.MustParseAddr("2a06:98c0:3600::103")

// SiteVisitorIP restores the visitor's own address on calls passed on by our
// website, so rate limits count each customer and not the whole site as one.
//
// The header is believed only when Cloudflare itself says the call came from a
// Worker (that fixed address) on our account (CF-Worker, which Cloudflare sets
// on every Worker call). Anyone else sending the header is ignored. Use it only
// when Cloudflare is the trusted platform, and before any rate limit.
func SiteVisitorIP(workerZone string) gin.HandlerFunc {
	return func(c *gin.Context) {
		h := c.Request.Header
		claimed := h.Get(SiteClientIPHeader)
		h.Del(SiteClientIPHeader)
		if claimed == "" || workerZone == "" {
			return
		}
		from, err := netip.ParseAddr(h.Get("CF-Connecting-IP"))
		if err != nil || from != workerIP {
			return
		}
		zone := h.Get("CF-Worker")
		if zone != workerZone && !strings.HasSuffix(zone, "."+workerZone) {
			return
		}
		if ip, err := netip.ParseAddr(claimed); err == nil {
			h.Set("CF-Connecting-IP", ip.String())
		}
	}
}
