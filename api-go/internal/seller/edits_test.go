package seller

import (
	"context"
	"testing"

	"luxebeau/internal/domain"
)

// A seller may only ever change their own delivery fees, whatever ids they send.
func TestDeliveryZones_AnotherSellersRowCannotBeTaken(t *testing.T) {
	s, db := newTestService(t)
	if err := db.AutoMigrate(&domain.DeliveryZone{}); err != nil {
		t.Fatal(err)
	}
	db.Exec("DELETE FROM delivery_zones")
	ctx := context.Background()
	if err := s.UpsertDeliveryZones(ctx, sellerA, []domain.DeliveryZone{{City: "Lagos", FeeKobo: 200_000}}); err != nil {
		t.Fatal(err)
	}
	theirs, _ := s.ListDeliveryZones(ctx, sellerA)
	if err := s.UpsertDeliveryZones(ctx, sellerB, []domain.DeliveryZone{{ID: theirs[0].ID, City: "Lagos", FeeKobo: 0}}); err != nil {
		t.Fatal(err)
	}
	a, _ := s.ListDeliveryZones(ctx, sellerA)
	b, _ := s.ListDeliveryZones(ctx, sellerB)
	if len(a) != 1 || a[0].FeeKobo != 200_000 || len(b) != 1 {
		t.Fatalf("seller A has %+v, seller B has %+v", a, b)
	}
}

// Units sold while the edit form was open must not come back on sale.
func TestUpdateProduct_KeepsSalesMadeWhileEditing(t *testing.T) {
	for _, c := range []struct{ sold, newStock, want int }{{3, 5, 2}, {3, 8, 5}, {3, 0, 0}, {0, 7, 7}} {
		s, db := newTestService(t)
		ctx := context.Background()
		p, err := s.CreateProduct(ctx, sellerA, &domain.Product{Name: "Balm", Brand: "b", Price: 1000, Category: "Body", Stock: 5})
		if err != nil {
			t.Fatal(err)
		}
		seen := 5
		db.Model(p).Update("stock", 5-c.sold)
		got, err := s.UpdateProduct(ctx, sellerA, p.ID, &domain.Product{Name: "Balm 2", Brand: "b", Price: 1000, Category: "Body", Stock: c.newStock}, &seen)
		if err != nil {
			t.Fatal(err)
		}
		if got.Stock != c.want || got.Name != "Balm 2" {
			t.Errorf("sold %d, typed %d: stock = %d (%s), want %d", c.sold, c.newStock, got.Stock, got.Name, c.want)
		}
	}
}
