package auth

import (
	"context"
	"os"
	"sync"
	"testing"

	"github.com/google/uuid"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	"luxebeau/internal/domain"
)

// Guesses sent at the same moment must each count, or a burst of them gets
// past the five-guess limit.
func TestPostgres_SimultaneousWrongCodesAllCount(t *testing.T) {
	dsn := os.Getenv("TEST_PG_DSN")
	if dsn == "" {
		t.Skip("TEST_PG_DSN not set")
	}
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&domain.EmailOTP{}); err != nil {
		t.Fatal(err)
	}
	ctx, user := context.Background(), uuid.NewString()
	o := NewOTPStore(db, testSecret)
	code, err := o.Issue(ctx, user, PurposePasswordReset)
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for range 20 {
		wg.Add(1)
		go func() { defer wg.Done(); _ = o.Verify(ctx, user, PurposePasswordReset, wrongCode(code)) }()
	}
	wg.Wait()
	var row domain.EmailOTP
	db.Where("user_id = ?", user).First(&row)
	if row.Attempts != otpMaxAttempts || row.ConsumedAt == nil {
		t.Fatalf("20 wrong guesses counted as %d (burnt: %v), want %d and burnt", row.Attempts, row.ConsumedAt != nil, otpMaxAttempts)
	}
}
