package escrow

import (
	"context"
	"testing"
	"time"

	"luxebeau/internal/domain"
)

// notifyHook runs a function whenever a message is sent, which happens between
// one release and the next.
type notifyHook struct{ then func() }

func (n notifyHook) Notify(context.Context, string, string, *domain.Escrow) error {
	n.then()
	return nil
}

// A buyer who reports a problem while the hourly payout is working through its
// list must keep their dispute: the money may not go to the seller.
func TestSweep_NeverPaysAPaymentDisputedWhileItRuns(t *testing.T) {
	ctx := context.Background()
	s, db := newTestService(t)
	wallet(t, db, buyer, 9_000_000)
	wallet(t, db, payee, 0)
	createFunded(t, s, db)
	createFunded(t, s, db)
	db.Model(&domain.Escrow{}).Where("1 = 1").Update("release_eligible_at", time.Now().Add(-time.Minute))

	s.notifier = notifyHook{func() {
		db.Model(&domain.Escrow{}).Where("state = ?", domain.EscrowFunded).Update("state", domain.EscrowDisputed)
	}}
	n, err := s.SweepAutoReleases(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var disputed int64
	db.Model(&domain.Escrow{}).Where("state = ?", domain.EscrowDisputed).Count(&disputed)
	if n != 1 || disputed != 1 {
		t.Fatalf("released %d, still disputed %d; want 1 and 1", n, disputed)
	}
}
