package order

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"

	"luxebeau/internal/domain"
)

func stockFixture(t *testing.T) (*orderService, *gorm.DB, *domain.Product) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&domain.User{}, &domain.Wallet{}, &domain.Product{}, &domain.Order{}, &domain.OrderItem{}, &domain.Escrow{}, &domain.LedgerEntry{}); err != nil {
		t.Fatal(err)
	}
	p := &domain.Product{SellerID: "s1", Name: "Balm", Slug: "balm", Brand: "B", Price: 500000, Stock: 3}
	if err := db.Create(p).Error; err != nil {
		t.Fatal(err)
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	return &orderService{orderRepo: &mockOrderRepo{db: db}, db: db, logger: logger}, db, p
}

func unpaidOrder(t *testing.T, db *gorm.DB, id string, p *domain.Product, status string, age time.Duration) {
	t.Helper()
	o := &domain.Order{ID: id, BuyerID: "b1", Total: 500000, PaymentStatus: status, CreatedAt: time.Now().Add(-age)}
	if err := db.Create(o).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&domain.OrderItem{OrderID: id, ProductID: p.ID, Qty: 2, Price: 250000}).Error; err != nil {
		t.Fatal(err)
	}
}

func left(t *testing.T, db *gorm.DB, p *domain.Product) int {
	t.Helper()
	var got domain.Product
	if err := db.First(&got, p.ID).Error; err != nil {
		t.Fatal(err)
	}
	return got.Stock
}

func TestReturnUnpaid_OnlyOldUnpaidOrdersAndOnlyOnce(t *testing.T) {
	s, db, p := stockFixture(t)
	unpaidOrder(t, db, "LB-OLD", p, "pending", 3*time.Hour)
	unpaidOrder(t, db, "LB-NEW", p, "pending", time.Minute)
	unpaidOrder(t, db, "LB-PAID", p, "paid", 3*time.Hour)
	k := NewStockKeeper(db, s.logger)
	for run, want := range []int{1, 0} {
		if n, err := k.ReturnUnpaid(context.Background()); err != nil || n != want {
			t.Fatalf("run %d returned %d orders (err %v), want %d", run, n, err, want)
		}
	}
	if got := left(t, db, p); got != 5 {
		t.Fatalf("stock = %d, want 3 + the 2 abandoned", got)
	}
}

func TestRetakeStock_LatePaymentTakesGoodsBackAndNeverGoesNegative(t *testing.T) {
	s, db, p := stockFixture(t)
	unpaidOrder(t, db, "LB-LATE", p, "pending", 3*time.Hour)
	if _, err := NewStockKeeper(db, s.logger).ReturnUnpaid(context.Background()); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ { // a repeated notice must not take them twice
		if err := db.Transaction(func(tx *gorm.DB) error { return s.retakeStock(tx, "LB-LATE") }); err != nil {
			t.Fatal(err)
		}
	}
	if got := left(t, db, p); got != 3 {
		t.Fatalf("stock = %d, want 3", got)
	}
	unpaidOrder(t, db, "LB-GONE", p, "pending", 3*time.Hour)
	if _, err := NewStockKeeper(db, s.logger).ReturnUnpaid(context.Background()); err != nil {
		t.Fatal(err)
	}
	db.Model(p).Update("stock", 1) // someone else bought most of them
	if err := db.Transaction(func(tx *gorm.DB) error { return s.retakeStock(tx, "LB-GONE") }); err != nil {
		t.Fatal(err)
	}
	if got := left(t, db, p); got != 0 {
		t.Fatalf("stock = %d, want 0", got)
	}
	// Only 1 of the 2 was really taken, so a refund may only put 1 back.
	var it domain.OrderItem
	db.First(&it, "order_id = ?", "LB-GONE")
	if it.StockShort != 1 {
		t.Fatalf("shortfall = %d, want 1", it.StockShort)
	}
}

// Money in another currency must never be reported back as "verified".
func TestVerifyPayment_WrongCurrencyIsAnError(t *testing.T) {
	s, db, p := stockFixture(t)
	unpaidOrder(t, db, "LB-USD", p, "pending", time.Minute)
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"status":true,"message":"ok","data":{"status":"success","amount":500000,"currency":"USD","reference":"LB-USD"}}`)
	}))
	defer gateway.Close()
	t.Setenv("PAYSTACK_API_URL", gateway.URL)
	t.Setenv("PAYSTACK_SECRET_KEY", "sk_test_made_up_for_unit_tests")
	if _, err := s.VerifyPayment(context.Background(), "LB-USD", "LB-USD"); err == nil {
		t.Fatal("a dollar payment was accepted for a naira order")
	}
}

// One successful payment must never settle a different order of the same price.
func TestVerifyPayment_ReferenceMustBelongToTheOrder(t *testing.T) {
	s, db, p := stockFixture(t)
	unpaidOrder(t, db, "LB-TWO", p, "pending", time.Minute)
	answer := "LB-ONE"
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"status":true,"message":"ok","data":{"status":"success","amount":500000,"currency":"NGN","reference":"`+answer+`"}}`)
	}))
	defer gateway.Close()
	t.Setenv("PAYSTACK_API_URL", gateway.URL)
	t.Setenv("PAYSTACK_SECRET_KEY", "sk_test_made_up_for_unit_tests")
	for _, ref := range []string{"LB-ONE", "LB-TWO"} {
		if _, err := s.VerifyPayment(context.Background(), "LB-TWO", ref); err == nil {
			t.Fatalf("reference %s with an answer for LB-ONE was accepted", ref)
		}
	}
	var o domain.Order
	db.First(&o, "id = ?", "LB-TWO")
	if o.PaymentStatus != "pending" {
		t.Fatalf("order became %q", o.PaymentStatus)
	}
}
