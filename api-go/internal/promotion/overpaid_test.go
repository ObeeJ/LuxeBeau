package promotion_test

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"

	"luxebeau/internal/audit"
	"luxebeau/internal/domain"
	"luxebeau/internal/promotion"
)

// An ad paid from the wallet while its card window is still open gets paid
// twice. The card money must come back to the seller, once.
func TestConfirmPayment_ASecondPaymentGoesBackToTheSeller(t *testing.T) {
	ctx := context.Background()
	db := setupTestDB(t)
	require.NoError(t, db.AutoMigrate(&domain.Order{}, &domain.Escrow{}))
	svc := promotion.NewServiceWithDB(promotion.NewGormRepository(db), db, testLogger())
	db.Create(&domain.Wallet{UserID: "m1", Balance: 500_000})
	ad, err := svc.CreatePromotion(ctx, "m1", promotion.CreatePromotionInput{
		Type: domain.PromotionTypeProduct, TargetID: "x", Title: "X", ImageURL: "https://example.com/x.jpg", Plan: domain.Plan7Days,
	})
	require.NoError(t, err)
	require.NoError(t, svc.PayWithWallet(ctx, "m1", ad.ID))

	for range 2 { // Paystack repeats its messages
		_, err = svc.ConfirmPayment(ctx, domain.PaymentNotice{Provider: "paystack", Reference: ad.ID, Succeeded: true, Amount: ad.AmountKobo, Currency: "NGN"})
		require.NoError(t, err)
	}
	var w domain.Wallet
	db.First(&w, "user_id = ?", "m1")
	require.Equal(t, int64(500_000), w.Balance, "the card money is back in the wallet")

	all, err := audit.Wallets(ctx, db)
	require.NoError(t, err)
	for _, f := range all {
		if f.UserID == "m1" {
			require.Equal(t, int64(500_000), f.Difference, "only the opening balance has no record")
		}
	}
}
