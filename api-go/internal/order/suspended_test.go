package order

import (
	"context"
	"testing"

	"luxebeau/internal/domain"
)

func TestSuspendedSellerCannotSell(t *testing.T) {
	s, db, p := stockFixture(t)
	if err := db.AutoMigrate(&domain.DeliveryZone{}); err != nil {
		t.Fatal(err)
	}
	seller := &domain.User{ID: "s1", Name: "S", Email: "s@test.ng", Role: "seller", Verified: true, Status: "active"}
	if err := db.Create(seller).Error; err != nil {
		t.Fatal(err)
	}
	items := []struct {
		ProductID uint `json:"product_id"`
		Qty       int  `json:"qty"`
	}{{ProductID: p.ID, Qty: 1}}
	if _, err := s.QuoteCheckout(context.Background(), items, "Lagos", "card"); err != nil {
		t.Fatalf("an active seller's product was refused: %v", err)
	}
	db.Model(seller).Update("status", "suspended")
	if _, err := s.QuoteCheckout(context.Background(), items, "Lagos", "card"); err == nil {
		t.Fatal("a suspended seller's product can still be bought")
	}
}
