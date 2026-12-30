package response

import (
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"luxebeau/internal/domain"
)

func TestPageFrom(t *testing.T) {
	for query, want := range map[string]*domain.Page{
		"":                        nil,
		"?limit=5":                nil, // a caller that asks for no page keeps the whole list
		"?page=2&limit=20":        {Number: 2, Size: 20},
		"?page=1":                 {Number: 1, Size: 100},
		"?page=1&limit=99999":     {Number: 1, Size: 100},
		"?page=-3&limit=-1":       {Number: 1, Size: 100},
		"?page=x&limit=y":         {Number: 1, Size: 100},
		"?page=999999999&limit=1": {Number: 10_000, Size: 1},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest("GET", "/"+query, nil)
		got := PageFrom(c)
		if (got == nil) != (want == nil) || (got != nil && *got != *want) {
			t.Errorf("%q: got %+v, want %+v", query, got, want)
		}
	}
}
