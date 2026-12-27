package seller

import (
	"context"
	"errors"
	"testing"

	"luxebeau/internal/domain"
)

func TestCreateProduct_SameNameGetsItsOwnAddress(t *testing.T) {
	s, _ := newTestService(t)
	seen := map[string]bool{}
	for _, who := range []string{sellerA, sellerA, sellerB} {
		p, err := s.CreateProduct(context.Background(), who, &domain.Product{Name: "Glow Serum", Brand: "A", Price: 500000, Category: "Skincare"})
		if err != nil {
			t.Fatal(err)
		}
		if p.Slug == "" || seen[p.Slug] {
			t.Fatalf("address %q is empty or already used", p.Slug)
		}
		seen[p.Slug] = true
	}
}

func TestDeleteProduct_RefusedOnceOrdered(t *testing.T) {
	s, db := newTestService(t)
	p, err := s.CreateProduct(context.Background(), sellerA, &domain.Product{Name: "Ordered", Brand: "A", Price: 500000, Category: "Skincare"})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&domain.OrderItem{OrderID: "LB-1", ProductID: p.ID, Qty: 1}).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteProduct(context.Background(), sellerA, p.ID); !errors.Is(err, domain.ErrProductHasOrders) {
		t.Fatalf("got %v", err)
	}
}
