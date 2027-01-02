package withdrawal

import (
	"context"
	"testing"
	"time"

	"luxebeau/internal/domain"
)

// Someone who names a withdrawal after the next one's bank reference must not
// get the first one's money back when the second fails.
func TestWebhook_AKeyThatLooksLikeAReferenceMatchesNothing(t *testing.T) {
	ctx := context.Background()
	s, _, db := setup(t)
	next := referenceFor(&domain.Withdrawal{ID: 2, IdempotencyKey: "small-one"})
	if _, err := s.Initiate(ctx, in(next, 500_000)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Initiate(ctx, in("small-one", 100_000)); err != nil {
		t.Fatal(err)
	}
	if err := s.HandleWebhook(ctx, "transfer.failed", next); err != nil {
		t.Fatal(err)
	}
	if got := balance(db); got != 500_000 {
		t.Fatalf("wallet = %d, want 500000: only the failed 100000 comes back", got)
	}
}

// If the bank's message never reaches us, asking the bank must finish the payout.
func TestSettleProcessing_AsksTheBankWhenItsMessageWasMissed(t *testing.T) {
	for _, c := range []struct {
		bank    string
		found   bool
		state   string
		balance int64
	}{
		{"success", true, domain.WithdrawalSucceeded, 500_000},
		{"failed", true, domain.WithdrawalFailed, 1_000_000},
		{"reversed", true, domain.WithdrawalReversed, 1_000_000},
		{"pending", true, domain.WithdrawalProcessing, 500_000},
		{"", false, domain.WithdrawalProcessing, 500_000}, // never guess: leave it
	} {
		t.Run("bank says "+c.bank, func(t *testing.T) {
			ctx := context.Background()
			s, bank, db := setup(t)
			w, err := s.Initiate(ctx, in("key-missed", 500_000))
			if err != nil {
				t.Fatal(err)
			}
			bank.verifyFound, bank.verifyStatus = c.found, c.bank
			if _, err := s.SettleProcessing(ctx, time.Hour); err != nil || bank.called("verify") != 0 {
				t.Fatalf("a payout just sent was checked too early (err %v)", err)
			}
			db.Model(w).UpdateColumn("updated_at", time.Now().Add(-2*time.Hour))
			for range 2 { // running twice must not return the money twice
				if _, err := s.SettleProcessing(ctx, time.Hour); err != nil {
					t.Fatal(err)
				}
			}
			var got domain.Withdrawal
			db.First(&got, w.ID)
			if got.State != c.state || balance(db) != c.balance {
				t.Fatalf("state %s, wallet %d; want %s, %d", got.State, balance(db), c.state, c.balance)
			}
		})
	}
}

// Close to the refund deadline a payout is no longer resent, so the bank is
// never asked about a transfer that was sent a moment ago.
func TestRetryPending_StopsBeforeTheRefundDeadline(t *testing.T) {
	ctx := context.Background()
	s, bank, db := setup(t)
	bank.transferErr = context.DeadlineExceeded
	w, err := s.Initiate(ctx, in("key-old", 500_000))
	if err != nil {
		t.Fatal(err)
	}
	db.Model(w).UpdateColumn("created_at", time.Now().Add(-GiveUpAfter).UTC())
	if _, err := s.RetryPending(ctx, time.Minute); err != nil || bank.called("transfer") != 1 {
		t.Fatalf("transfers sent = %d (err %v), want only the first", bank.called("transfer"), err)
	}
}
