package withdrawal

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"

	"luxebeau/internal/admin"
	"luxebeau/internal/domain"
	"luxebeau/internal/kyc"
)

// The whole journey: locked, approved by an admin, paid, and locked again if approval is taken away.
func TestApprovalUnlocksWithdrawals(t *testing.T) {
	ctx := context.Background()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	s, _, db := setup(t)
	admins := admin.NewService(admin.NewGormRepository(db), log)
	ids := kyc.NewService(kyc.NewProviderRouter(kyc.NewPremblyProvider("", "", log), nil, nil, nil), db, log)
	db.Model(&domain.User{}).Where("id = ?", uid).Updates(map[string]any{"role": "seller", "kyc_status": "unverified", "verified": false})

	locked := func(step, key string) {
		t.Helper()
		if _, err := s.Initiate(ctx, in(key, 100_000)); !errors.Is(err, ErrKYCRequired) {
			t.Errorf("%s: got %v, want withdrawals locked", step, err)
		}
	}
	open := func(step, key string) {
		t.Helper()
		if _, err := s.Initiate(ctx, in(key, 100_000)); err != nil {
			t.Errorf("%s: got %v, want withdrawals open", step, err)
		}
	}

	locked("new seller", "k-approval-1")
	if r, err := ids.Submit(ctx, uid, "NG", kyc.NIN, "12345678901"); err != nil || r.Status != "pending" {
		t.Fatalf("submit: %+v %v", r, err)
	}
	locked("waiting for review", "k-approval-2")
	if _, err := admins.VerifyUser(ctx, uid, ""); err != nil {
		t.Fatal(err)
	}
	open("approved", "k-approval-3")

	// An old tab can still send the form after approval. It must not undo the approval.
	if r, err := ids.Submit(ctx, uid, "NG", kyc.NIN, "12345678901"); err != nil || r.Status != "verified" {
		t.Errorf("submit after approval: %+v %v, want still verified", r, err)
	}
	open("approved, form sent again", "k-approval-4")

	no := false
	if _, err := admins.UpdateUser(ctx, "admin", uid, admin.UserUpdate{Verified: &no}); err != nil {
		t.Fatal(err)
	}
	locked("approval removed", "k-approval-5")
}
