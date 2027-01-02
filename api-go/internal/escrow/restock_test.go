package escrow

import (
	"context"
	"fmt"
	"testing"

	"luxebeau/internal/domain"
)

func TestRefund_PutsUnshippedGoodsBackOnSale(t *testing.T) {
	for _, c := range []struct {
		status string
		short  int // sold out before a late payment: never taken from the shelf
		want   int
	}{{"pending", 0, 5}, {"shipped", 0, 3}, {"pending", 1, 4}, {"pending", 2, 3}} {
		t.Run(fmt.Sprint(c.status, c.short), func(t *testing.T) {
			s, db := newTestService(t)
			if err := db.AutoMigrate(&domain.Product{}, &domain.OrderItem{}); err != nil {
				t.Fatal(err)
			}
			db.Exec("DELETE FROM products")
			db.Exec("DELETE FROM order_items")
			wallet(t, db, buyer, 5000000)
			p := &domain.Product{SellerID: payee, Name: "Balm", Slug: "balm", Brand: "B", Price: 2000000, Stock: 3}
			db.Create(p)
			db.Create(&domain.OrderItem{OrderID: "LB-R", ProductID: p.ID, Qty: 2, StockShort: c.short, FulfillmentStatus: c.status})
			e := createFunded(t, s, db)
			db.Model(e).Update("reference", "LB-R")
			if _, err := s.Refund(context.Background(), e.ID, payee, false); err != nil {
				t.Fatal(err)
			}
			var got domain.Product
			db.First(&got, p.ID)
			if got.Stock != c.want {
				t.Fatalf("stock = %d, want %d", got.Stock, c.want)
			}
		})
	}
}
