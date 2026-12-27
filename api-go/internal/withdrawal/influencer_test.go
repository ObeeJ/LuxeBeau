package withdrawal

import (
	"context"
	"testing"

	"gorm.io/gorm"

	"luxebeau/internal/domain"
)

func setupInfluencer(t *testing.T, amounts ...int64) (*Service, *fakeBank, *gorm.DB) {
	t.Helper()
	s, bank, db := setup(t)
	bank.configured, bank.resolveName = true, "CHIOMA OBI"
	if err := db.AutoMigrate(&domain.InfluencerPackage{}, &domain.InfluencerCommission{}); err != nil {
		t.Fatal(err)
	}
	db.Create(&domain.InfluencerPackage{ID: 1, OwnerID: uid, Slug: "chioma", InfluencerName: "Chioma", Scope: "Reels",
		CommissionBps: 1000, BankCode: "058", AccountNumber: "0123456789", State: "active"})
	for _, a := range amounts {
		db.Create(&domain.InfluencerCommission{PackageID: 1, ReferralID: 1, OrderID: "LB-1", OrderAmount: a, SellerNet: a, CommissionAmount: a, State: domain.CommissionEarned})
	}
	return s, bank, db
}

func ownerBalance(db *gorm.DB) int64 {
	var w domain.Wallet
	db.First(&w, "user_id = ?", uid)
	return w.Balance
}

func commissionsIn(db *gorm.DB, state string) (n int64) {
	db.Model(&domain.InfluencerCommission{}).Where("state = ?", state).Count(&n)
	return n
}

func TestPayInfluencers_OneTransferThenPaid(t *testing.T) {
	ctx := context.Background()
	s, bank, db := setupInfluencer(t, 60_000, 70_000)
	before := ownerBalance(db)
	for range 2 { // the job runs every few minutes
		if _, err := s.PayInfluencers(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if bank.called("transfer") != 1 {
		t.Fatalf("%d transfers, want exactly 1", bank.called("transfer"))
	}
	if commissionsIn(db, domain.CommissionPaying) != 2 {
		t.Fatal("commissions must wait for the bank before they count as paid")
	}
	if list, _ := s.List(ctx, uid); len(list) != 0 {
		t.Fatal("the seller sees an influencer's payout as their own withdrawal")
	}
	if err := s.HandleWebhook(ctx, "transfer.success", bank.refs[0]); err != nil {
		t.Fatal(err)
	}
	if commissionsIn(db, domain.CommissionPaid) != 2 || ownerBalance(db) != before {
		t.Fatal("payout did not settle cleanly")
	}
}

func TestPayInfluencers_FailedTransferNeverPaysTheSeller(t *testing.T) {
	ctx := context.Background()
	s, bank, db := setupInfluencer(t, 150_000)
	before := ownerBalance(db)
	if _, err := s.PayInfluencers(ctx); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := s.HandleWebhook(ctx, "transfer.failed", bank.refs[0]); err != nil {
			t.Fatal(err)
		}
	}
	if got := ownerBalance(db); got != before {
		t.Fatalf("the seller gained %d from a failed influencer payout", got-before)
	}
	if commissionsIn(db, domain.CommissionEarned) != 1 {
		t.Fatal("the commission is still owed")
	}
	// Held until the owner checks the bank details, then sent again.
	s.PayInfluencers(ctx)
	if bank.called("transfer") != 1 {
		t.Fatal("retried a payout to details the bank rejected")
	}
	db.Model(&domain.InfluencerPackage{}).Where("id = 1").Update("payout_issue", "")
	s.PayInfluencers(ctx)
	if bank.called("transfer") != 2 || bank.refs[0] == bank.refs[1] {
		t.Fatalf("retry after correction: %v", bank.refs)
	}
}

func TestPayInfluencers_WaitsWhenItShould(t *testing.T) {
	ctx := context.Background()
	s, bank, _ := setupInfluencer(t, 99_999) // below ₦1,000
	s.PayInfluencers(ctx)
	s2, bank2, db2 := setupInfluencer(t, 200_000)
	bank2.resolveErr = ErrAccountNotFound
	s2.PayInfluencers(ctx)
	if bank.called("transfer")+bank2.called("transfer") != 0 {
		t.Fatal("paid when it should have waited")
	}
	var p domain.InfluencerPackage
	db2.First(&p, 1)
	if p.PayoutIssue == "" {
		t.Fatal("the owner is not told the account is wrong")
	}
}

func TestPayInfluencers_NeedsAVerifiedActiveOwner(t *testing.T) {
	for _, change := range []map[string]any{{"kyc_status": "pending"}, {"status": "suspended"}} {
		s, bank, db := setupInfluencer(t, 200_000)
		db.Model(&domain.User{}).Where("id = ?", uid).Updates(change)
		if _, err := s.PayInfluencers(context.Background()); err != nil {
			t.Fatal(err)
		}
		if len(bank.calls) != 0 || commissionsIn(db, domain.CommissionEarned) != 1 {
			t.Fatalf("paid out for an owner with %v", change)
		}
	}
}
