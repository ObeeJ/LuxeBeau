package promotion_test

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"luxebeau/internal/domain"
	"luxebeau/internal/promotion"
)

// The site labels every ad "Approved seller", so the server has to make it true.
func TestAds_OnlyApprovedSellersCanAdvertise(t *testing.T) {
	db := setupTestDB(t)
	svc := promotion.NewServiceWithDB(promotion.NewGormRepository(db), db, testLogger())
	addSeller(t, db, "waiting", false, "active")
	addSeller(t, db, "banned", true, "suspended")

	for _, id := range []string{"waiting", "banned", "nobody"} {
		_, err := svc.CreatePromotion(context.Background(), id, promotion.CreatePromotionInput{
			Type: domain.PromotionTypeStorefront, TargetID: "shop", Title: "Shop",
			ImageURL: "https://example.com/a.jpg", Plan: domain.Plan7Days,
		})
		assert.ErrorIs(t, err, promotion.ErrNotApproved, id)
	}
	var n int64
	db.Model(&domain.FeaturedAd{}).Count(&n)
	assert.Zero(t, n)
}

func TestAds_SuspensionHidesTheAdAndStopsPayment(t *testing.T) {
	db := setupTestDB(t)
	svc := promotion.NewServiceWithDB(promotion.NewGormRepository(db), db, testLogger())
	ctx := context.Background()
	db.Create(&domain.Wallet{UserID: "m1", Balance: 1000000})
	live, unpaid := newPendingAd(t, svc, "m1"), newPendingAd(t, svc, "m1")
	require.NoError(t, svc.PayWithWallet(ctx, "m1", live.ID))
	shown, err := svc.ListActive(ctx, 10)
	require.NoError(t, err)
	require.Len(t, shown, 1)

	setStatus := func(st string) {
		require.NoError(t, db.Model(&domain.User{}).Where("id = ?", "m1").Update("status", st).Error)
	}
	setStatus("suspended")
	shown, err = svc.ListActive(ctx, 10)
	require.NoError(t, err)
	assert.Empty(t, shown, "a suspended seller's ad must leave the site")
	assert.ErrorIs(t, svc.PayWithWallet(ctx, "m1", unpaid.ID), promotion.ErrNotApproved)
	var w domain.Wallet
	require.NoError(t, db.First(&w, "user_id = ?", "m1").Error)
	assert.Equal(t, 1000000-live.AmountKobo, w.Balance, "no money may move for an ad nobody will see")

	setStatus("active")
	shown, err = svc.ListActive(ctx, 10)
	require.NoError(t, err)
	assert.Len(t, shown, 1, "the ad comes back when the seller does")
}
