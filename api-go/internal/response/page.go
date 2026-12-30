package response

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"luxebeau/internal/domain"
)

// maxPage keeps a made-up page number from asking the database to skip billions of rows.
const maxPage = 10_000

// PageFrom reads ?page= and ?limit=. It returns nil when no page is asked for.
func PageFrom(c *gin.Context) *domain.Page {
	raw := c.Query("page")
	if raw == "" {
		return nil
	}
	number, err := strconv.Atoi(raw)
	if err != nil || number < 1 {
		number = 1
	}
	size, err := strconv.Atoi(c.Query("limit"))
	if err != nil || size < 1 || size > domain.MaxPageSize {
		size = domain.MaxPageSize
	}
	return &domain.Page{Number: min(number, maxPage), Size: size}
}

// List sends rows under key, with the total when a page was asked for.
func List(c *gin.Context, key string, rows any, p *domain.Page) {
	body := gin.H{key: rows}
	if p != nil {
		body["total"] = p.Total
	}
	OK(c, body)
}
