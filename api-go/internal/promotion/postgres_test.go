package promotion_test

import (
	"context"
	"os"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"luxebeau/internal/domain"
	"luxebeau/internal/promotion"
)

// PostgreSQL refuses a malformed value for a uuid column with an error, where
// SQLite quietly finds nothing. So "an ad ID that is not an ID" only shows up as
// a 500 on the real database. Skipped unless TEST_PG_DSN is set, e.g.
//
//	TEST_PG_DSN="host=localhost port=55440 user=postgres password=test dbname=lb_promo sslmode=disable" go test ./internal/promotion -run Postgres
func pgDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := os.Getenv("TEST_PG_DSN")
	if dsn == "" {
		t.Skip("TEST_PG_DSN not set")
	}
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Discard})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&domain.FeaturedAd{}, &domain.Wallet{}, &domain.User{}))
	return db
}

func TestPostgres_MalformedAdIDIsNotFoundNeverAServerError(t *testing.T) {
	db := pgDB(t)
	svc := promotion.NewServiceWithDB(promotion.NewGormRepository(db), db, testLogger())
	ctx := context.Background()

	for _, id := range []string{"does-not-exist", "99999", "'; DROP TABLE featured_ads;--", "00000000-0000-0000-0000-000000000099"} {
		assert.ErrorIs(t, svc.PayWithWallet(ctx, "m1", id), promotion.ErrAdNotFound, "pay: %q", id)
		assert.ErrorIs(t, svc.AdminUpdateStatus(ctx, id, domain.PromotionStatusPaused), promotion.ErrAdNotFound, "admin pause: %q", id)
		assert.ErrorIs(t, svc.AdminUpdateStatus(ctx, id, domain.PromotionStatusActive), promotion.ErrAdNotFound, "admin activate: %q", id)
	}
}

func TestPostgres_ActiveAdsQueryRuns(t *testing.T) {
	_, err := promotion.NewGormRepository(pgDB(t)).ListActive(context.Background(), 5)
	assert.NoError(t, err)
}

// Thirty approved sellers ask at the same moment: exactly ten get the free week,
// and someone double-clicking gets one.
func TestPostgres_LaunchWeekCannotBeOversold(t *testing.T) {
	db := pgDB(t)
	require.NoError(t, db.Where("plan = ?", domain.PlanLaunch).Delete(&domain.FeaturedAd{}).Error)
	svc := promotion.NewServiceWithDB(promotion.NewGormRepository(db), db, testLogger())
	svc.SetLaunchOnly(true)
	sellers := make([]string, 30)
	for i := range sellers {
		sellers[i] = uuid.NewString()
		require.NoError(t, db.Create(&domain.User{ID: sellers[i], Name: "S", Email: sellers[i] + "@example.test", Role: "seller", Verified: true, Status: "active"}).Error)
	}
	var wg sync.WaitGroup
	var won atomic.Int64
	for _, who := range append(sellers, sellers...) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := svc.CreatePromotion(context.Background(), who, promotion.CreatePromotionInput{Type: domain.PromotionTypeStorefront, TargetID: "shop", Title: "Shop", ImageURL: "/a.webp", Plan: domain.PlanLaunch})
			if err == nil {
				won.Add(1)
			}
		}()
	}
	wg.Wait()
	assert.EqualValues(t, domain.LaunchSpots, won.Load())
	var people int64
	db.Model(&domain.FeaturedAd{}).Where("plan = ?", domain.PlanLaunch).Distinct("merchant_id").Count(&people)
	assert.EqualValues(t, domain.LaunchSpots, people, "one each")
}
