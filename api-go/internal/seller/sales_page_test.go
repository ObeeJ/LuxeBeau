package seller

import (
	"context"
	"fmt"
	"testing"
	"time"

	"luxebeau/internal/domain"
)

func TestListSales_PagesHoldEverySaleOnceAndOnlyTheSellersOwn(t *testing.T) {
	s, db := newTestService(t)
	ctx := context.Background()
	mine, _ := s.CreateProduct(ctx, sellerA, &domain.Product{Name: "A", Brand: "b", Price: 1000, Category: "Body"})
	also, _ := s.CreateProduct(ctx, sellerA, &domain.Product{Name: "A2", Brand: "b", Price: 1000, Category: "Body"})
	other, _ := s.CreateProduct(ctx, sellerB, &domain.Product{Name: "B", Brand: "b", Price: 1000, Category: "Body"})
	at := time.Now() // every order at the same instant: the hardest case for paging
	for i := range 7 {
		id := fmt.Sprintf("LB-%d", i)
		db.Create(&domain.Order{ID: id, BuyerID: "buyer", PaymentMethod: "card", Address: "x", City: "Lagos", State: "Lagos", Phone: "0800", CreatedAt: at})
		products := []uint{mine.ID, also.ID, other.ID}
		if i >= 5 {
			products = []uint{other.ID}
		}
		for _, p := range products {
			db.Create(&domain.OrderItem{OrderID: id, ProductID: p, Qty: 1, Price: 1000})
		}
	}
	seen := map[string]int{}
	for n, want := range []int{2, 2, 1, 0} {
		page := &domain.Page{Number: n + 1, Size: 2}
		sales, err := s.ListSales(ctx, sellerA, page)
		if err != nil {
			t.Fatal(err)
		}
		if len(sales) != want || page.Total != 5 {
			t.Fatalf("page %d has %d sales of %d, want %d of 5", n+1, len(sales), page.Total, want)
		}
		for _, o := range sales {
			seen[o.ID]++
			if len(o.Items) != 2 || o.Total != 2000 {
				t.Errorf("%s shows %d items worth %d, want this seller's 2 worth 2000", o.ID, len(o.Items), o.Total)
			}
		}
	}
	for id, n := range seen {
		if n != 1 {
			t.Errorf("%s appeared %d times", id, n)
		}
	}
	if len(seen) != 5 {
		t.Errorf("saw %d sales, want 5", len(seen))
	}
}
