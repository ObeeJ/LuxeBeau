package escrow

import (
	"context"
	"testing"

	"luxebeau/internal/domain"
)

// An admin decides disputes between other people, never one they profit from.
func TestAdminCannotSettleTheirOwnPayment(t *testing.T) {
	ctx := context.Background()
	s, db := newTestService(t)
	wallet(t, db, buyer, 9000000)
	wallet(t, db, payee, 0)

	e := createFunded(t, s, db)
	if _, err := s.Resolve(ctx, e.ID, buyer, "refund"); err == nil {
		t.Fatal("an admin who bought something refunded themselves")
	}
	if _, err := s.Resolve(ctx, e.ID, payee, "release"); err == nil {
		t.Fatal("an admin who sold something paid themselves")
	}
	if got, _ := s.Get(ctx, e.ID); got.State != domain.EscrowFunded {
		t.Fatalf("state = %s, want it still held", got.State)
	}
	if _, err := s.Resolve(ctx, e.ID, "another-admin", "release"); err != nil {
		t.Fatalf("a neutral admin must be able to decide: %v", err)
	}
}
