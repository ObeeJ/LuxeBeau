package promotion_test

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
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

// Every advertiser pays for the same spot, so nobody may be pushed off it by
// newer ads, and a visit counts as one view: the ad that was on show.
func TestAds_EveryoneGetsATurnAndAVisitIsOneView(t *testing.T) {
	db := setupTestDB(t)
	svc := promotion.NewServiceWithDB(promotion.NewGormRepository(db), db, testLogger())
	addSeller(t, db, "many", true, "active")
	now := time.Now().UTC()
	from, to := now.Add(-time.Hour), now.Add(time.Hour)
	for i := 0; i < 8; i++ {
		require.NoError(t, db.Create(&domain.FeaturedAd{ID: fmt.Sprintf("00000000-0000-0000-0000-00000000000%d", i), MerchantID: "many",
			Type: domain.PromotionTypeStorefront, Title: "Ad", Status: domain.PromotionStatusActive, StartsAt: from, ExpiresAt: to}).Error)
	}
	first := map[string]bool{}
	for i := 0; i < 300; i++ {
		ads, err := svc.ListActive(context.Background(), 6)
		require.NoError(t, err)
		require.Len(t, ads, 6)
		first[ads[0].ID] = true
	}
	assert.Len(t, first, 8, "every ad leads sometimes")

	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/ads", promotion.NewHandler(svc, testLogger()).ListActive)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/ads", nil))
	require.Equal(t, 200, w.Code)
	assert.Eventually(t, func() bool {
		var views int64
		db.Model(&domain.FeaturedAd{}).Select("COALESCE(SUM(impressions_count),0)").Scan(&views)
		return views == 1
	}, 2*time.Second, 20*time.Millisecond, "one visit is one view")
}

// While the shop is new the only ad is a free week: approved partners, once each,
// ten in all, and nobody can be charged.
func TestLaunchWeek_FreeOnceEachTenInAll(t *testing.T) {
	db := setupTestDB(t)
	svc := promotion.NewServiceWithDB(promotion.NewGormRepository(db), db, testLogger())
	svc.SetLaunchOnly(true)
	ctx := context.Background()
	claim := func(who string, plan domain.PromotionPlan) (*domain.FeaturedAd, error) {
		return svc.CreatePromotion(ctx, who, promotion.CreatePromotionInput{Type: domain.PromotionTypeStorefront, TargetID: "shop", Title: "Shop", ImageURL: "/a.webp", Plan: plan})
	}
	addSeller(t, db, "waiting", false, "active")
	_, err := claim("waiting", domain.PlanLaunch)
	require.ErrorIs(t, err, promotion.ErrNotApproved)
	for i := 0; i <= domain.LaunchSpots; i++ {
		addSeller(t, db, fmt.Sprintf("s%d", i), true, "active")
	}
	_, err = claim("s0", domain.Plan7Days)
	require.ErrorIs(t, err, promotion.ErrPaidClosed)
	for i := 0; i < domain.LaunchSpots; i++ {
		ad, err := claim(fmt.Sprintf("s%d", i), domain.PlanLaunch)
		require.NoError(t, err)
		assert.Equal(t, domain.PromotionStatusActive, ad.Status)
		assert.Zero(t, ad.AmountKobo)
		assert.InDelta(t, 7*24, ad.ExpiresAt.Sub(ad.StartsAt).Hours(), 0.01)
	}
	_, err = claim("s1", domain.PlanLaunch)
	assert.ErrorIs(t, err, promotion.ErrLaunchUsed)
	_, err = claim(fmt.Sprintf("s%d", domain.LaunchSpots), domain.PlanLaunch)
	assert.ErrorIs(t, err, promotion.ErrLaunchFull)
	_, left, err := svc.LaunchOffer(ctx)
	require.NoError(t, err)
	assert.Zero(t, left)

	svc.SetLaunchOnly(false)
	_, err = claim("s1", domain.PlanLaunch)
	assert.ErrorIs(t, err, promotion.ErrIntroOver, "the free week ends when paid ads open")
}

// After the free week an ad can be kept up for ₦500 a week. A renewal starts when
// the running week ends, and the full programme opens at a thousand members.
func TestWeeklyRenewal_StartsWhenTheFreeWeekEnds(t *testing.T) {
	db := setupTestDB(t)
	svc := promotion.NewServiceWithDB(promotion.NewGormRepository(db), db, testLogger())
	svc.SetLaunchOnly(true)
	ctx := context.Background()
	addSeller(t, db, "ada", true, "active")
	in := promotion.CreatePromotionInput{Type: domain.PromotionTypeStorefront, TargetID: "shop", Title: "Shop", ImageURL: "/a.webp", Plan: domain.PlanLaunch}
	free, err := svc.CreatePromotion(ctx, "ada", in)
	require.NoError(t, err)

	in.Plan = domain.PlanWeekly
	for i := 1; i <= 2; i++ {
		var last domain.FeaturedAd
		ad, err := svc.CreatePromotion(ctx, "ada", in)
		require.NoError(t, err)
		require.EqualValues(t, 50000, ad.AmountKobo)
		require.Equal(t, domain.PromotionStatusPending, ad.Status, "nothing runs before it is paid")
		out, err := svc.ConfirmPayment(ctx, domain.PaymentNotice{Provider: "paystack", Reference: ad.ID, Amount: 50000, Currency: "NGN", Succeeded: true})
		require.NoError(t, err)
		require.Equal(t, domain.PaymentMarkedPaid, out)
		require.NoError(t, db.First(&last, "id = ?", ad.ID).Error)
		assert.WithinDuration(t, free.ExpiresAt.AddDate(0, 0, 7*(i-1)), last.StartsAt, time.Second, "week %d follows the one before", i)
		assert.WithinDuration(t, free.ExpiresAt.AddDate(0, 0, 7*i), last.ExpiresAt, time.Second)
	}

	people := make([]domain.User, domain.FullAdsMembers)
	for i := range people {
		people[i] = domain.User{ID: fmt.Sprintf("member%d", i), Email: fmt.Sprintf("member%d@example.test", i), Phone: fmt.Sprintf("member%d", i), Role: "buyer", Status: "active"}
	}
	require.NoError(t, db.CreateInBatches(people, 50).Error)
	saved, err := svc.CreatePromotion(ctx, "ada", in)
	require.NoError(t, err, "a thousand unconfirmed sign-ups change nothing")
	_, err = svc.CreatePromotion(ctx, "ada", in)
	require.NoError(t, err)
	_, err = svc.CreatePromotion(ctx, "ada", in)
	require.ErrorIs(t, err, promotion.ErrWeeksAhead, "four extra weeks at most")
	require.NoError(t, db.Model(&domain.User{}).Where("id LIKE ?", "member%").Update("email_verified", true).Error)
	require.ErrorIs(t, svc.PayWithWallet(ctx, "ada", saved.ID), promotion.ErrIntroOver, "a saved-up week cannot be paid for later")
	intro, _, err := svc.LaunchOffer(ctx)
	require.NoError(t, err)
	assert.False(t, intro, "a thousand members open the full programme")
	_, err = svc.CreatePromotion(ctx, "ada", in)
	assert.ErrorIs(t, err, promotion.ErrIntroOver)
	in.Plan = domain.Plan7Days
	_, err = svc.CreatePromotion(ctx, "ada", in)
	assert.NoError(t, err)
}
