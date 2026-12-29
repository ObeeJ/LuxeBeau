package seller

import (
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"luxebeau/internal/domain"
	"luxebeau/internal/media"
)

// websiteCategories reads the departments the website offers sellers.
func websiteCategories(t *testing.T) []string {
	t.Helper()
	src, err := os.ReadFile("../../../web/lib/categories.ts")
	if err != nil {
		t.Fatal(err)
	}
	list := regexp.MustCompile(`CATEGORIES = \[([^\]]+)\]`).FindSubmatch(src)
	if list == nil {
		t.Fatal("CATEGORIES not found in web/lib/categories.ts")
	}
	var names []string
	for _, m := range regexp.MustCompile(`"([^"]+)"`).FindAllSubmatch(list[1], -1) {
		names = append(names, string(m[1]))
	}
	return names
}

// The shop shows a button for every category it finds on a product, so the
// server accepts exactly the departments the website offers, and nothing else.
func TestSaveProduct_AcceptsOnlyTheWebsitesCategories(t *testing.T) {
	gin.SetMode(gin.TestMode)
	s, db := newTestService(t)
	h := NewHandler(s, &media.Images{}, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	r := gin.New()
	r.Use(func(c *gin.Context) { c.Set("userID", sellerA) })
	r.POST("/products", h.CreateProduct)
	r.PATCH("/products/:id", h.UpdateProduct)
	save := func(method, path, category string) int {
		body, _ := json.Marshal(map[string]any{"name": "Glow", "brand": "Ada", "price": 1000, "stock": 1, "category": category})
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(string(body))))
		return w.Code
	}

	p := domain.Product{SellerID: sellerA, Name: "Owned", Slug: "owned", Brand: "b", Price: 1000, Category: "Body"}
	if err := db.Create(&p).Error; err != nil {
		t.Fatal(err)
	}
	edit := fmt.Sprintf("/products/%d", p.ID)

	offered := websiteCategories(t)
	for _, name := range offered {
		if code := save(http.MethodPost, "/products", name); code != http.StatusCreated {
			t.Errorf("create in %q = %d, want 201", name, code)
		}
		if code := save(http.MethodPatch, edit, name); code != http.StatusOK {
			t.Errorf("edit to %q = %d, want 200", name, code)
		}
	}
	accepted := serverCategories(t)
	if strings.Join(accepted, ",") != strings.Join(offered, ",") {
		t.Errorf("server accepts %v, website offers %v", accepted, offered)
	}
	for _, name := range []string{"Skin", "skincare", " Skincare", "Skincare Haircare", "Candles", ""} {
		if code := save(http.MethodPost, "/products", name); code != http.StatusBadRequest {
			t.Errorf("create in %q = %d, want 400", name, code)
		}
		if code := save(http.MethodPatch, edit, name); code != http.StatusBadRequest {
			t.Errorf("edit to %q = %d, want 400", name, code)
		}
	}
	var stray int64
	db.Model(&domain.Product{}).Where("category NOT IN ?", offered).Count(&stray)
	if stray != 0 {
		t.Errorf("%d products saved under a category the website does not offer", stray)
	}
}

// serverCategories reads the names the server's own rule allows.
func serverCategories(t *testing.T) []string {
	t.Helper()
	f, _ := reflect.TypeOf(productRequest{}).FieldByName("Category")
	_, names, ok := strings.Cut(f.Tag.Get("binding"), "oneof=")
	if !ok {
		t.Fatal("the category rule is missing from productRequest")
	}
	return strings.Fields(names)
}
