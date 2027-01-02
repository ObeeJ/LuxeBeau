package audit

import (
	"context"
	"io"
	"log/slog"
	"testing"

	"luxebeau/internal/domain"
)

func TestDaily_TellsAdminsOnlyWhenMoneyDoesNotAddUp(t *testing.T) {
	db := testDB(t)
	db.Create(&domain.User{ID: "boss", Name: "Boss", Email: "boss@test.ng", Role: "admin", Status: "active"})
	db.Create(&domain.User{ID: "s1", Name: "S", Email: "s1@test.ng", Role: "seller", Status: "active"})
	wallet(db, "s1", 5000)
	db.Create(&domain.LedgerEntry{EscrowID: "wd-1", Type: "withdrawal_reversal", FromAccount: "bank", ToAccount: "s1", Amount: 5000})
	var told []string
	check := Daily(db, slog.New(slog.NewTextHandler(io.Discard, nil)), func(_ context.Context, to string, wallets, _ int) error {
		told = append(told, to)
		if wallets != 1 {
			t.Errorf("reported %d wallets", wallets)
		}
		return nil
	})
	if n, err := check(context.Background()); n != 0 || err != nil || len(told) != 0 {
		t.Fatalf("balanced books: n=%d err=%v told=%v", n, err, told)
	}
	db.Model(&domain.Wallet{}).Where("user_id = ?", "s1").Update("balance", 9000)
	if n, err := check(context.Background()); n != 1 || err != nil || len(told) != 1 || told[0] != "boss@test.ng" {
		t.Fatalf("extra money: n=%d err=%v told=%v", n, err, told)
	}
}
