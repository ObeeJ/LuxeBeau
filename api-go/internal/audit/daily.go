package audit

import (
	"context"
	"log/slog"

	"gorm.io/gorm"

	"luxebeau/internal/domain"
)

// Daily compares every wallet and every held payment with the money records and
// calls alert for each active admin if anything doesn't add up. It only reads,
// and never corrects anything: a person must decide. Returns how many problems it found.
func Daily(db *gorm.DB, logger *slog.Logger, alert func(ctx context.Context, email string, wallets, payments int) error) func(context.Context) (int, error) {
	return func(ctx context.Context) (int, error) {
		var wallets []WalletFinding
		var payments []EscrowFinding
		// One snapshot, so a payment landing mid-check isn't mistaken for a mismatch.
		err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			if tx.Name() == "postgres" {
				if err := tx.Exec("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY").Error; err != nil {
					return err
				}
			}
			all, err := Wallets(ctx, tx)
			if err != nil {
				return err
			}
			wallets = Unexplained(all)
			held, err := Escrows(ctx, tx)
			payments = Broken(held)
			return err
		})
		if err != nil || len(wallets)+len(payments) == 0 {
			return 0, err
		}
		for i, f := range wallets {
			if i == 20 {
				break
			}
			logger.Error("wallet doesn't match its records", slog.String("user", f.UserID), slog.Int64("difference_kobo", f.Difference))
		}
		for i, f := range payments {
			if i == 20 {
				break
			}
			logger.Error("held payment doesn't balance", slog.String("escrow", f.EscrowID), slog.String("problem", f.Problem))
		}
		var admins []string
		if err := db.WithContext(ctx).Model(&domain.User{}).Where("role = ? AND status = ?", "admin", "active").Limit(5).Pluck("email", &admins).Error; err != nil {
			return len(wallets) + len(payments), err
		}
		for _, to := range admins {
			if err := alert(ctx, to, len(wallets), len(payments)); err != nil {
				logger.Error("money alert not sent", slog.Any("error", err))
			}
		}
		return len(wallets) + len(payments), nil
	}
}
