package escrow

import (
	"context"
	"errors"
	"testing"
	"time"

	"gorm.io/gorm"

	"luxebeau/internal/audit"
	"luxebeau/internal/domain"
	"luxebeau/internal/influencer"
)

const other = "00000000-0000-0000-0000-0000000000c1"

func newLinkService(t *testing.T) (*Service, *gorm.DB) {
	t.Helper()
	s, db := newTestService(t)
	s.rails = NewRegistry(NewWalletSettlement(s.logger), NewHeldSettlement())
	if err := db.AutoMigrate(&domain.User{}, &domain.Order{}, &domain.OrderItem{}, &domain.Product{},
		&domain.InfluencerPackage{}, &domain.InfluencerReferral{}, &domain.InfluencerCommission{}, &domain.Storefront{}); err != nil {
		t.Fatal(err)
	}
	for _, tbl := range []string{"users", "orders", "order_items", "products", "influencer_packages", "influencer_referrals", "influencer_commissions"} {
		db.Exec("DELETE FROM " + tbl)
	}
	db.Create(&domain.User{ID: payee, Name: "Ada Beauty", Email: "ada@test.ng", Role: "seller", Verified: true, Status: "active"})
	db.Create(&domain.User{ID: buyer, Name: "Bola", Email: "bola@test.ng", Role: "buyer", Status: "active"})
	wallet(t, db, buyer, 0)
	wallet(t, db, payee, 0)
	return s, db
}

func balance(db *gorm.DB, id string) int64 {
	var w domain.Wallet
	db.First(&w, "user_id = ?", id)
	return w.Balance
}

func newLink(t *testing.T, s *Service) *domain.Escrow {
	t.Helper()
	e, err := s.CreateLink(context.Background(), CreateInput{PayeeID: payee, BuyerPhone: "08030000001", Title: "Bridal set", Amount: 1_000_000})
	if err != nil {
		t.Fatal(err)
	}
	return e
}

func paid(ref string, amount int64) domain.PaymentNotice {
	return domain.PaymentNotice{Provider: "paystack", Reference: ref, Succeeded: true, Amount: amount, Currency: "NGN"}
}

func TestLink_PaidByCardThenConfirmed(t *testing.T) {
	ctx := context.Background()
	s, db := newLinkService(t)
	l := newLink(t, s)

	// Nobody has opened it yet, so a payment has no owner and must not count.
	if out, _ := s.ConfirmPayment(ctx, paid(l.ID, 1_000_000)); out != domain.PaymentAmountInvalid {
		t.Fatalf("unclaimed link: %s", out)
	}
	e, err := s.ClaimLink(ctx, l.ID, buyer)
	if err != nil {
		t.Fatal(err)
	}
	total := e.Amount + e.ProcessingFee
	if e.ProcessingFee <= 0 {
		t.Fatal("the card fee must be added on top, or LuxeBeau pays it")
	}
	if out, _ := s.ConfirmPayment(ctx, paid(l.ID+"-a1", total-1)); out != domain.PaymentAmountInvalid {
		t.Fatalf("short payment: %s", out)
	}
	if out, err := s.ConfirmPayment(ctx, paid(l.ID+"-a1", total)); err != nil || out != domain.PaymentMarkedPaid {
		t.Fatalf("payment: %s %v", out, err)
	}
	// The same notice again changes nothing.
	if out, _ := s.ConfirmPayment(ctx, paid(l.ID+"-a1", total)); out != domain.PaymentIgnored || balance(db, buyer) != 0 {
		t.Fatalf("repeat: %s, buyer has %d", out, balance(db, buyer))
	}
	// A second, different payment is returned to the buyer, once.
	for range 2 {
		if _, err := s.ConfirmPayment(ctx, paid(l.ID+"-b2", total)); err != nil {
			t.Fatal(err)
		}
	}
	if got := balance(db, buyer); got != total {
		t.Fatalf("second payment: buyer has %d, want %d back", got, total)
	}

	// Paid but not delivered: time alone never releases the money.
	got, _ := s.Get(ctx, l.ID)
	if got.ReleaseEligibleAt != nil {
		t.Fatal("the release window opened before delivery")
	}
	if _, err := s.MarkDelivered(ctx, l.ID, buyer); !errors.Is(err, ErrNotDeliverable) {
		t.Fatalf("buyer marked it delivered: %v", err)
	}
	if _, err := s.MarkDelivered(ctx, l.ID, payee); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Release(ctx, l.ID, buyer, false); err != nil {
		t.Fatal(err)
	}
	if got := balance(db, payee); got != 990_000 { // less the 1% fee
		t.Fatalf("seller has %d, want 990000", got)
	}
	assertBooksBalance(t, db)
}

func TestLink_WhoMayPay(t *testing.T) {
	ctx := context.Background()
	s, db := newLinkService(t)
	l := newLink(t, s)
	if _, err := s.ClaimLink(ctx, l.ID, payee); !errors.Is(err, ErrLinkOwn) {
		t.Fatalf("own link: %v", err)
	}
	if _, err := s.ClaimLink(ctx, l.ID, buyer); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ClaimLink(ctx, l.ID, buyer); err != nil {
		t.Fatalf("claiming again: %v", err)
	}
	if _, err := s.ClaimLink(ctx, l.ID, other); !errors.Is(err, ErrLinkTaken) {
		t.Fatalf("second person: %v", err)
	}
	db.Model(&domain.User{}).Where("id = ?", payee).Update("status", "suspended")
	if _, err := s.ClaimLink(ctx, l.ID, buyer); !errors.Is(err, ErrSellerInactive) {
		t.Fatalf("suspended seller: %v", err)
	}
	if _, err := s.CreateLink(ctx, CreateInput{PayeeID: payee, BuyerPhone: "080", Title: "x", Amount: 1}); !errors.Is(err, ErrSellerInactive) {
		t.Fatalf("suspended seller made a link: %v", err)
	}
	for _, ref := range []string{"LB-1234ABCD", "ad_1", "ESC-SHORT", l.ID + "-", l.ID + "x"} {
		if out, err := s.ConfirmPayment(ctx, paid(ref, 1)); err != nil || out != domain.PaymentUnknownOrder {
			t.Errorf("%q should not be a link: %s %v", ref, out, err)
		}
	}
}

func assertBooksBalance(t *testing.T, db *gorm.DB) {
	t.Helper()
	es, err := audit.Escrows(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	if bad := audit.Broken(es); len(bad) > 0 {
		t.Fatalf("escrows out of balance: %+v", bad)
	}
	ws, err := audit.Wallets(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	if bad := audit.Unexplained(ws); len(bad) > 0 {
		t.Fatalf("wallet money unexplained: %+v", bad)
	}
}

// orderVia places a card order for one 1,000,000 kobo product and holds it.
func orderVia(t *testing.T, db *gorm.DB, id, token string, at time.Time) *domain.Escrow {
	t.Helper()
	o := &domain.Order{ID: id, BuyerID: buyer, Subtotal: 1_000_000, DeliveryFee: 200_000, Total: 1_200_000,
		PaymentMethod: "card", PaymentStatus: "paid", Address: "a", City: "Lagos", State: "Lagos", Phone: "0", ReferralToken: token, CreatedAt: at}
	o.SetDeliveryBySeller(map[string]int64{payee: 200_000})
	if err := db.Omit("Buyer").Create(o).Error; err != nil {
		t.Fatal(err)
	}
	db.Create(&domain.OrderItem{OrderID: id, ProductID: 1, Qty: 1, Price: 1_000_000})
	var held []domain.Escrow
	if err := db.Transaction(func(tx *gorm.DB) (err error) { held, err = HoldOrder(tx, o); return }); err != nil {
		t.Fatal(err)
	}
	return &held[0]
}

func TestCommission_ComesOutOfTheSellersMoney(t *testing.T) {
	ctx := context.Background()
	s, db := newLinkService(t)
	db.Create(&domain.Product{ID: 1, SellerID: payee, Name: "Oil", Slug: "oil", Brand: "Ada", Category: "Skin", Price: 1_000_000, Stock: 9})
	inf := influencer.NewService(db, s.logger)
	pkg, err := inf.Create(ctx, payee, influencer.PackageInput{Slug: "chioma", InfluencerName: "Chioma", Scope: "Two reels", CommissionBps: 1000})
	if err != nil {
		t.Fatal(err)
	}
	v, err := inf.RecordVisit(ctx, pkg.ID, "chioma", "")
	if err != nil || v.Brand != "Ada" {
		t.Fatalf("visit: %+v %v", v, err)
	}
	if again, _ := inf.RecordVisit(ctx, pkg.ID, "chioma", v.Token); again.Token != v.Token {
		t.Fatal("a returning visitor lost their token")
	}

	now := time.Now().Add(time.Second)
	won := orderVia(t, db, "LB-1", v.Token, now)
	refunded := orderVia(t, db, "LB-2", v.Token, now)
	orderVia(t, db, "LB-3", "", now)                                 // no link
	orderVia(t, db, "LB-4", v.Token, now.AddDate(0, 0, 31))          // too late
	orderVia(t, db, "LB-5", v.Token, time.Now().Add(-time.Hour))     // before the visit
	orderVia(t, db, "LB-6", "0123456789abcdef0123456789abcdef", now) // made up
	var n int64
	db.Model(&domain.InfluencerCommission{}).Count(&n)
	if n != 2 {
		t.Fatalf("%d commissions, want 2", n)
	}

	if _, err := s.Release(ctx, won.ID, buyer, false); err != nil {
		t.Fatal(err)
	}
	// Goods 1,000,000 + delivery 200,000, less 10% of the goods only.
	if got := balance(db, payee); got != 1_100_000 {
		t.Fatalf("seller has %d, want 1100000", got)
	}
	if _, err := s.Refund(ctx, refunded.ID, payee, false); err != nil {
		t.Fatal(err)
	}
	got, _ := inf.Get(ctx, pkg.ID)
	if got.TotalEarned != 100_000 || got.TotalPending != 0 || got.ConversionCount != 1 {
		t.Fatalf("totals: %+v", got)
	}

	inf.SetState(ctx, payee, pkg.ID, domain.InfluencerPackagePaused)
	if _, err := inf.RecordVisit(ctx, pkg.ID, "chioma", ""); !errors.Is(err, influencer.ErrPackageNotFound) {
		t.Fatalf("paused link still works: %v", err)
	}
	assertBooksBalance(t, db)
}

func TestLink_SellerSuspendedMidPayment(t *testing.T) {
	ctx := context.Background()
	s, db := newLinkService(t)
	paying, held := newLink(t, s), newLink(t, s)
	for _, l := range []*domain.Escrow{paying, held} {
		if _, err := s.ClaimLink(ctx, l.ID, buyer); err != nil {
			t.Fatal(err)
		}
	}
	total := int64(1_000_000) + domain.ProcessingFee(1_000_000)
	s.ConfirmPayment(ctx, paid(held.ID, total))
	s.MarkDelivered(ctx, held.ID, payee)
	db.Model(&domain.Escrow{}).Where("id = ?", held.ID).Update("release_eligible_at", time.Now().Add(-time.Hour))
	db.Model(&domain.User{}).Where("id = ?", payee).Update("status", "suspended")

	for range 2 {
		if _, err := s.ConfirmPayment(ctx, paid(paying.ID, total)); err != nil {
			t.Fatal(err)
		}
	}
	if got := balance(db, buyer); got != total {
		t.Fatalf("buyer has %d, want their %d back once", got, total)
	}
	if _, err := s.Fund(ctx, paying.ID); !errors.Is(err, ErrSellerInactive) {
		t.Fatalf("wallet payment to a suspended seller: %v", err)
	}
	if n, err := s.SweepAutoReleases(ctx); err != nil || n != 0 {
		t.Fatalf("released %d to a suspended seller (%v)", n, err)
	}
	// Reinstated later: the refunded payment must not also pay for the link.
	db.Model(&domain.User{}).Where("id = ?", payee).Update("status", "active")
	if out, err := s.ConfirmPayment(ctx, paid(paying.ID, total)); err != nil || out != domain.PaymentIgnored {
		t.Fatalf("replayed a refunded payment: %s %v", out, err)
	}
	if got, _ := s.Get(ctx, paying.ID); got.State != domain.EscrowPending || balance(db, buyer) != total {
		t.Fatalf("refunded payment counted twice: link %s, buyer %d", got.State, balance(db, buyer))
	}
	assertBooksBalance(t, db)
}
