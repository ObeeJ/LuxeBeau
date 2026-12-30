package order

import (
	"context"
	"io"
	"log/slog"
	"strings"
	"sync"
	"testing"

	"luxebeau/internal/domain"
)

// Two buyers paying together for the same items, listed in opposite orders, used
// to wait on each other until PostgreSQL killed one of them (a deadlock), and
// that buyer was told something went wrong.
func TestPostgres_BuyersWithTheSameItemsInADifferentOrderNeverBlockEachOther(t *testing.T) {
	db := pgDB(t)
	models := []any{&domain.User{}, &domain.Wallet{}, &domain.Product{}, &domain.Order{}, &domain.OrderItem{}, &domain.DeliveryZone{}, &domain.Escrow{}}
	_ = db.Migrator().DropTable(models...)
	if err := db.AutoMigrate(models...); err != nil {
		t.Fatal(err)
	}
	const seller, buyer = "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"
	for _, u := range []domain.User{
		{ID: seller, Name: "S", Email: "s@example.test", Role: "seller", Status: "active", Verified: true},
		{ID: buyer, Name: "B", Email: "b@example.test", Role: "buyer", Status: "active"},
	} {
		if err := db.Create(&u).Error; err != nil {
			t.Fatal(err)
		}
	}
	const products, rounds, buyers, stock = 6, 10, 8, 10_000
	type line = struct {
		ProductID uint `json:"product_id"`
		Qty       int  `json:"qty"`
	}
	var forward, backward []line
	for i := range products {
		p := domain.Product{SellerID: seller, Slug: "p-" + string(rune('a'+i)), Name: "P", Brand: "B", Price: 1000, Category: "Body", Stock: stock}
		if err := db.Create(&p).Error; err != nil {
			t.Fatal(err)
		}
		forward = append(forward, line{p.ID, 1})
		backward = append([]line{{p.ID, 1}}, backward...)
	}
	svc := NewOrderService(NewGormOrderRepository(db), nil, db, slog.New(slog.NewTextHandler(io.Discard, nil)))

	var wg sync.WaitGroup
	errs := make(chan error, buyers*rounds)
	for b := range buyers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for r := range rounds {
				bag := forward
				if (b+r)%2 == 1 {
					bag = backward
				}
				if _, err := svc.CreateCheckout(context.Background(), buyer, bag, "1 Test St", "Lagos", "Lagos", "0800", "card"); err != nil {
					errs <- err
				}
			}
		}()
	}
	wg.Wait()
	close(errs)
	failed, deadlocks := 0, 0
	for err := range errs {
		failed++
		if strings.Contains(err.Error(), "deadlock") || strings.Contains(err.Error(), "not found") {
			deadlocks++
		}
	}
	if failed > 0 {
		t.Fatalf("%d of %d checkouts failed (%d from blocking each other), want none", failed, buyers*rounds, deadlocks)
	}
	var left []int
	db.Model(&domain.Product{}).Pluck("stock", &left)
	for _, n := range left {
		if n != stock-buyers*rounds {
			t.Errorf("stock is %d, want %d", n, stock-buyers*rounds)
		}
	}
	if backward[0].ProductID < backward[1].ProductID {
		t.Error("checkout reordered the caller's own bag")
	}
}
