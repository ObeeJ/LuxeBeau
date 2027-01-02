package promotion

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"luxebeau/internal/domain"
)

// Ad IDs are UUIDs. PostgreSQL answers a malformed one with an error rather than
// "no rows", which used to surface as a 500, so it is turned away as not found
// before the database is asked.
var adIDRe = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

func validAdID(id string) bool { return adIDRe.MatchString(id) }

var (
	ErrInvalidPlan   = errors.New("invalid promotion plan: choose 7_days, 30_days, or annual")
	ErrInvalidTarget = errors.New("invalid target: specify product, storefront, or artisan")
	ErrTitleRequired = errors.New("title and image url are required")
)

type CreatePromotionInput struct {
	Type        domain.PromotionType `json:"type"`
	TargetID    string               `json:"target_id"`
	Title       string               `json:"title"`
	Tagline     string               `json:"tagline"`
	Description string               `json:"description"`
	Badge       string               `json:"badge"`
	ImageURL    string               `json:"image_url"`
	LinkURL     string               `json:"link_url"`
	Plan        domain.PromotionPlan `json:"plan"`
}

// Errors the HTTP layer maps to status codes. Messages are safe to show.
var (
	ErrAdNotFound          = errors.New("ad not found")
	ErrInsufficientBalance = errors.New("insufficient wallet balance")
	ErrAdNotPayable        = errors.New("this ad can no longer be paid for")
	ErrAdNotPaid           = errors.New("this ad has not been paid for")
	ErrInvalidStatus       = errors.New("invalid status")
	ErrBadAdLink           = errors.New("ads can only link to pages on LuxeBeau and use a secure image")
	ErrNotApproved         = errors.New("your account must be approved before you can run ads")
	ErrPaidClosed          = errors.New("paid ads are not open yet")
	ErrIntroOver           = errors.New("the starter offer has ended; choose one of the current plans")
	ErrWeeksAhead          = errors.New("you already have four extra weeks lined up")
	ErrLaunchUsed          = errors.New("you have already had your free launch week")
	ErrLaunchFull          = errors.New("all the free launch weeks have been taken")
	ErrAdTooLong           = errors.New("shorten the ad's title or text and try again")
)

// sitePath reports whether s is a page on this site ("/shop/x"), not another
// host ("//evil.example", "/\\evil.example") or a script.
func sitePath(s string) bool {
	return strings.HasPrefix(s, "/") && !strings.HasPrefix(s, "//") && !strings.ContainsAny(s, "\\\r\n\t")
}

// requireApproved turns away partners the public cannot see, so nobody pays for
// an ad that would never be shown.
func requireApproved(db *gorm.DB, merchantID string) error {
	var n int64
	if err := domain.OnSale(db.Model(&domain.User{})).Where("id = ?", merchantID).Count(&n).Error; err != nil {
		return fmt.Errorf("check merchant approval: %w", err)
	}
	if n == 0 {
		return ErrNotApproved
	}
	return nil
}

// creditPlatform adds money to the platform wallet and fails if the wallet row
// does not exist, so a merchant is never charged for money that goes nowhere.
func creditPlatform(tx *gorm.DB, amount int64) error {
	res := tx.Model(&domain.Wallet{}).
		Where("user_id = ?", domain.PlatformWalletID).
		Update("balance", gorm.Expr("balance + ?", amount))
	if res.Error != nil {
		return fmt.Errorf("credit platform wallet: %w", res.Error)
	}
	if res.RowsAffected == 0 {
		return errors.New("platform wallet is missing; payment not recorded")
	}
	return nil
}

type Service struct {
	repo       domain.PromotionRepository
	db         *gorm.DB
	logger     *slog.Logger
	launchOnly bool
}

func NewService(repo domain.PromotionRepository, logger *slog.Logger) *Service {
	return &Service{
		repo:   repo,
		logger: logger,
	}
}

func NewServiceWithDB(repo domain.PromotionRepository, db *gorm.DB, logger *slog.Logger) *Service {
	return &Service{
		repo:   repo,
		db:     db,
		logger: logger,
	}
}

// CalculatePlan returns the Kobo amount and time duration for the chosen plan.
func (s *Service) CalculatePlan(plan domain.PromotionPlan) (int64, time.Duration, error) {
	switch plan {
	case domain.PlanLaunch:
		return 0, domain.LaunchDays * 24 * time.Hour, nil
	case domain.PlanWeekly:
		return domain.AdPriceWeeklyKobo, domain.WeeklyDays * 24 * time.Hour, nil
	case domain.Plan7Days:
		return domain.AdPrice7DaysKobo, 7 * 24 * time.Hour, nil
	case domain.Plan30Days:
		return domain.AdPrice30DaysKobo, 30 * 24 * time.Hour, nil
	case domain.PlanAnnual:
		return domain.AdPriceAnnualKobo, 365 * 24 * time.Hour, nil
	default:
		return 0, 0, ErrInvalidPlan
	}
}

func (s *Service) CreatePromotion(ctx context.Context, merchantID string, input CreatePromotionInput) (*domain.FeaturedAd, error) {
	if strings.TrimSpace(input.Title) == "" || strings.TrimSpace(input.ImageURL) == "" {
		return nil, ErrTitleRequired
	}
	if input.Type != domain.PromotionTypeProduct &&
		input.Type != domain.PromotionTypeStorefront &&
		input.Type != domain.PromotionTypeArtisan {
		return nil, ErrInvalidTarget
	}

	amountKobo, duration, err := s.CalculatePlan(input.Plan)
	if err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	badge := strings.TrimSpace(input.Badge)
	if badge == "" {
		badge = "Featured Partner"
	}

	linkURL := strings.TrimSpace(input.LinkURL)
	if linkURL == "" {
		switch input.Type {
		case domain.PromotionTypeStorefront:
			linkURL = fmt.Sprintf("/s/%s", strings.TrimPrefix(input.TargetID, "/s/"))
		case domain.PromotionTypeProduct:
			linkURL = fmt.Sprintf("/shop/%s", strings.TrimPrefix(input.TargetID, "/shop/"))
		case domain.PromotionTypeArtisan:
			linkURL = fmt.Sprintf("/services/%s", strings.TrimPrefix(input.TargetID, "/services/"))
		}
	}

	image := strings.TrimSpace(input.ImageURL)
	if !sitePath(linkURL) || !(sitePath(image) || strings.HasPrefix(image, "https://")) {
		return nil, ErrBadAdLink
	}
	if utf8.RuneCountInString(input.Title) > 150 || utf8.RuneCountInString(input.Tagline) > 255 ||
		utf8.RuneCountInString(badge) > 50 || utf8.RuneCountInString(input.Description) > 2000 ||
		len(linkURL) > 255 || len(image) > 500 || len(input.TargetID) > 100 {
		return nil, ErrAdTooLong
	}

	if s.db != nil {
		if err := requireApproved(s.db.WithContext(ctx), merchantID); err != nil {
			return nil, err
		}
	}

	launch := input.Plan == domain.PlanLaunch
	starter := launch || input.Plan == domain.PlanWeekly
	intro, err := s.introOnly(s.session(ctx))
	if err != nil {
		return nil, err
	}
	if intro && !starter {
		return nil, ErrPaidClosed
	}
	if !intro && starter {
		return nil, ErrIntroOver
	}
	if input.Plan == domain.PlanWeekly && s.db != nil {
		var ahead int64
		if err := s.db.WithContext(ctx).Model(&domain.FeaturedAd{}).
			Where("merchant_id = ? AND plan = ? AND (status = ? OR (status = ? AND starts_at > ?))",
				merchantID, domain.PlanWeekly, domain.PromotionStatusPending, domain.PromotionStatusActive, now).
			Count(&ahead).Error; err != nil {
			return nil, fmt.Errorf("count extra weeks: %w", err)
		}
		if ahead >= domain.WeeksAhead {
			return nil, ErrWeeksAhead
		}
	}

	ad := &domain.FeaturedAd{
		ID:          uuid.New().String(),
		MerchantID:  merchantID,
		Type:        input.Type,
		TargetID:    input.TargetID,
		Title:       strings.TrimSpace(input.Title),
		Tagline:     strings.TrimSpace(input.Tagline),
		Description: strings.TrimSpace(input.Description),
		Badge:       badge,
		ImageURL:    strings.TrimSpace(input.ImageURL),
		LinkURL:     linkURL,
		Plan:        input.Plan,
		AmountKobo:  amountKobo,
		StartsAt:    now,
		ExpiresAt:   now.Add(duration),
		Status:      domain.PromotionStatusPending,
		CreatedAt:   now,
		UpdatedAt:   now,
	}

	if launch {
		if err := s.claimLaunchSpot(ctx, ad); err != nil {
			return nil, err
		}
		return ad, nil
	}

	if err := s.repo.Create(ctx, ad); err != nil {
		s.logger.Error("failed to create featured ad", slog.Any("error", err))
		return nil, err
	}

	return ad, nil
}

// SetLaunchOnly offers only the starter plans (the free launch week, then the
// weekly price) until FullAdsMembers people have joined. ADS_PAID_OPEN=true opens
// the full programme sooner.
func (s *Service) SetLaunchOnly(on bool) { s.launchOnly = on }

// session is the database for this request, or nil when running without one.
func (s *Service) session(ctx context.Context) *gorm.DB {
	if s.db == nil {
		return nil
	}
	return s.db.WithContext(ctx)
}

// introOnly reports whether the shop is still too small for the full ads programme.
func (s *Service) introOnly(db *gorm.DB) (bool, error) {
	if !s.launchOnly || db == nil {
		return s.launchOnly, nil
	}
	var members int64
	if err := db.Model(&domain.User{}).
		// Real people only, so throwaway sign-ups cannot open the programme.
		Where("role IN ? AND email_verified = ? AND status = ?", []string{"buyer", "seller", "artisan"}, true, "active").
		Count(&members).Error; err != nil {
		return true, fmt.Errorf("count members: %w", err)
	}
	return members < domain.FullAdsMembers, nil
}

// startAfterCurrent is when a newly paid ad begins: straight away, or when the
// partner's running ad for the same thing ends, so renewing early loses no days.
func startAfterCurrent(tx *gorm.DB, ad *domain.FeaturedAd, now time.Time) (time.Time, error) {
	var last []domain.FeaturedAd
	err := tx.Where("merchant_id = ? AND type = ? AND target_id = ? AND id <> ? AND status = ? AND expires_at > ?",
		ad.MerchantID, ad.Type, ad.TargetID, ad.ID, domain.PromotionStatusActive, now).
		Order("expires_at DESC").Limit(1).Find(&last).Error
	if err != nil {
		return now, fmt.Errorf("find running ad: %w", err)
	}
	if len(last) == 0 {
		return now, nil
	}
	return last[0].ExpiresAt, nil
}

// LaunchOffer reports whether only the starter plans are on offer and how many are left.
func (s *Service) LaunchOffer(ctx context.Context) (launchOnly bool, left int64, err error) {
	intro, err := s.introOnly(s.session(ctx))
	if err != nil || !intro || s.db == nil {
		return intro, 0, err
	}
	var used int64
	if err := s.db.WithContext(ctx).Model(&domain.FeaturedAd{}).Where("plan = ?", domain.PlanLaunch).Count(&used).Error; err != nil {
		return true, 0, err
	}
	return true, max(0, domain.LaunchSpots-used), nil
}

// launchLock is an arbitrary number that names the launch-offer queue in PostgreSQL.
const launchLock = 7305510

// claimLaunchSpot puts a free ad live: one per partner, LaunchSpots in all. Claims
// queue behind one lock so people clicking together cannot take an extra spot.
func (s *Service) claimLaunchSpot(ctx context.Context, ad *domain.FeaturedAd) error {
	if s.db == nil {
		return errors.New("database connection not available")
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if tx.Name() == "postgres" {
			if err := tx.Exec("SELECT pg_advisory_xact_lock(?)", launchLock).Error; err != nil {
				return fmt.Errorf("queue for launch spot: %w", err)
			}
		}
		var mine, all int64
		launched := func() *gorm.DB { return tx.Model(&domain.FeaturedAd{}).Where("plan = ?", domain.PlanLaunch) }
		if err := launched().Where("merchant_id = ?", ad.MerchantID).Count(&mine).Error; err != nil {
			return fmt.Errorf("count own launch ads: %w", err)
		}
		if mine > 0 {
			return ErrLaunchUsed
		}
		if err := launched().Count(&all).Error; err != nil {
			return fmt.Errorf("count launch ads: %w", err)
		}
		if all >= domain.LaunchSpots {
			return ErrLaunchFull
		}
		now := ad.StartsAt
		ad.Status, ad.PaidAt, ad.PaymentMethod = domain.PromotionStatusActive, &now, "launch offer"
		if err := tx.Create(ad).Error; err != nil {
			return fmt.Errorf("save launch ad: %w", err)
		}
		return nil
	})
}

// PayWithWallet debits the merchant's wallet atomically, credits the platform wallet,
// creates an immutable ledger entry, and activates the featured ad promotion.
func (s *Service) PayWithWallet(ctx context.Context, merchantID string, adID string) error {
	if s.db == nil {
		return errors.New("database connection not available")
	}
	if !validAdID(adID) {
		return ErrAdNotFound
	}

	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var ad domain.FeaturedAd
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&ad, "id = ?", adID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrAdNotFound
			}
			return err
		}

		// Someone else's ad must look exactly like a missing one.
		if ad.MerchantID != merchantID {
			return ErrAdNotFound
		}

		if ad.Status == domain.PromotionStatusActive {
			return nil // already active/paid
		}

		if ad.Status != domain.PromotionStatusPending {
			return fmt.Errorf("%w (status: %s)", ErrAdNotPayable, ad.Status)
		}

		if err := requireApproved(tx, merchantID); err != nil {
			return err
		}

		// An unpaid starter week cannot be saved up and paid for after the offer
		// ends. (A card payment that has already been taken is still honoured.)
		if ad.Plan == domain.PlanWeekly {
			intro, err := s.introOnly(tx)
			if err != nil {
				return err
			}
			if !intro {
				return ErrIntroOver
			}
		}

		// 1. Conditional UPDATE: atomically debit merchant's wallet
		res := tx.Model(&domain.Wallet{}).
			Where("user_id = ? AND balance >= ?", merchantID, ad.AmountKobo).
			Update("balance", gorm.Expr("balance - ?", ad.AmountKobo))
		if res.Error != nil {
			return fmt.Errorf("failed to deduct wallet balance: %w", res.Error)
		}
		if res.RowsAffected == 0 {
			return ErrInsufficientBalance
		}

		// 2. Credit platform wallet (fails if the wallet row is missing)
		if err := creditPlatform(tx, ad.AmountKobo); err != nil {
			return err
		}

		// 3. Write immutable ledger entry
		now := time.Now().UTC()
		ledger := &domain.LedgerEntry{
			EscrowID:    "ad-" + ad.ID,
			Type:        "ad",
			FromAccount: merchantID,
			ToAccount:   "platform",
			Amount:      ad.AmountKobo,
			Memo:        "Featured ad promotion payment (wallet): " + ad.Title,
			CreatedAt:   now,
		}
		if err := tx.Create(ledger).Error; err != nil {
			return fmt.Errorf("failed to record ledger entry: %w", err)
		}

		// 4. Activate ad
		_, duration, err := s.CalculatePlan(ad.Plan)
		if err != nil {
			return err
		}
		ad.Status = domain.PromotionStatusActive
		ad.PaidAt = &now
		ad.PaymentMethod = "wallet"
		ad.PaymentRef = "wallet-" + ad.ID
		if ad.StartsAt, err = startAfterCurrent(tx, &ad, now); err != nil {
			return err
		}
		ad.ExpiresAt = ad.StartsAt.Add(duration)
		ad.UpdatedAt = now

		if err := tx.Save(&ad).Error; err != nil {
			return fmt.Errorf("failed to update ad status: %w", err)
		}

		s.logger.Info("ad activated via wallet", slog.String("ad_id", ad.ID), slog.String("merchant_id", merchantID), slog.Int64("amount_kobo", ad.AmountKobo))
		return nil
	})
}

// ConfirmPayment handles Paystack/payment gateway notices for paid ads.
func (s *Service) ConfirmPayment(ctx context.Context, n domain.PaymentNotice) (domain.PaymentOutcome, error) {
	if s.db == nil {
		return "", errors.New("database connection not available")
	}

	var ad domain.FeaturedAd
	err := s.db.WithContext(ctx).First(&ad, "id = ?", n.Reference).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return domain.PaymentUnknownOrder, nil
	}
	if err != nil {
		return "", err
	}

	if !n.Succeeded {
		return domain.PaymentMarkedFailed, nil
	}

	if n.Amount != ad.AmountKobo || !strings.EqualFold(n.Currency, "NGN") {
		s.logger.Warn("ad payment amount mismatch; ad left pending",
			slog.String("ad_id", ad.ID), slog.String("provider", n.Provider),
			slog.Int64("expected", ad.AmountKobo), slog.Int64("received", n.Amount), slog.String("currency", n.Currency))
		return domain.PaymentAmountInvalid, nil
	}

	outcome := domain.PaymentIgnored
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var current domain.FeaturedAd
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&current, "id = ?", ad.ID).Error; err != nil {
			return err
		}

		// Only a pending, unpaid ad can be settled. Anything else must not revive
		// the ad or credit the platform a second time; the outcome stays "ignored".
		if current.Status != domain.PromotionStatusPending || current.PaidAt != nil {
			if current.PaidAt != nil && current.PaymentRef == n.Reference {
				return nil // the same payment reported again
			}
			return s.returnPayment(tx, &current, n)
		}

		now := time.Now().UTC()
		_, duration, _ := s.CalculatePlan(current.Plan)
		current.Status = domain.PromotionStatusActive
		current.PaidAt = &now
		current.PaymentMethod = n.Provider
		current.PaymentRef = n.Reference
		start, err := startAfterCurrent(tx, &current, now)
		if err != nil {
			return err
		}
		current.StartsAt = start
		current.ExpiresAt = start.Add(duration)
		current.UpdatedAt = now

		if err := tx.Save(&current).Error; err != nil {
			return err
		}

		// Credit platform wallet (fails if the wallet row is missing)
		if err := creditPlatform(tx, current.AmountKobo); err != nil {
			return err
		}

		// Write ledger entry
		from := "gateway"
		ledger := &domain.LedgerEntry{
			EscrowID:    "ad-" + current.ID,
			Type:        "ad",
			FromAccount: from,
			ToAccount:   "platform",
			Amount:      current.AmountKobo,
			Memo:        "Featured ad promotion payment (" + n.Provider + "): " + current.Title,
			CreatedAt:   now,
		}
		if err := tx.Create(ledger).Error; err != nil {
			return err
		}

		outcome = domain.PaymentMarkedPaid
		return nil
	})
	if err != nil {
		return "", err
	}

	return outcome, nil
}

// returnPayment gives a card payment an ad can't use back to its owner's wallet:
// one already paid from the wallet, or stopped by an admin meanwhile. Each ad has
// one card reference, and the caller holds its lock, so it is returned once.
func (s *Service) returnPayment(tx *gorm.DB, ad *domain.FeaturedAd, n domain.PaymentNotice) error {
	var done int64
	if err := tx.Model(&domain.LedgerEntry{}).
		Where("escrow_id = ? AND type = ?", "ad-"+ad.ID, "overpayment").Count(&done).Error; err != nil || done > 0 {
		return err
	}
	res := tx.Model(&domain.Wallet{}).Where("user_id = ?", ad.MerchantID).Update("balance", gorm.Expr("balance + ?", n.Amount))
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return fmt.Errorf("wallet for %s is missing; cannot return the payment for ad %s", ad.MerchantID, ad.ID)
	}
	s.logger.Warn("ad payment returned to the seller's wallet", slog.String("ad_id", ad.ID), slog.Int64("amount_kobo", n.Amount))
	return tx.Create(&domain.LedgerEntry{
		EscrowID: "ad-" + ad.ID, Type: "overpayment", FromAccount: "gateway", ToAccount: ad.MerchantID,
		Amount: n.Amount, Memo: n.Reference, CreatedAt: time.Now().UTC(),
	}).Error
}

func (s *Service) ListActive(ctx context.Context, limit int) ([]domain.FeaturedAd, error) {
	return s.repo.ListActive(ctx, limit)
}

func (s *Service) ListByMerchant(ctx context.Context, merchantID string) ([]domain.FeaturedAd, error) {
	return s.repo.ListByMerchant(ctx, merchantID)
}

func (s *Service) RecordImpression(ctx context.Context, id string) error {
	return s.repo.IncrementImpression(ctx, id)
}

func (s *Service) RecordClick(ctx context.Context, id string) error {
	return s.repo.IncrementClick(ctx, id)
}

func (s *Service) AdminList(ctx context.Context, limit, offset int) ([]domain.FeaturedAd, int64, error) {
	if limit <= 0 {
		limit = 20
	}
	return s.repo.ListAll(ctx, limit, offset)
}

func (s *Service) AdminUpdateStatus(ctx context.Context, id string, status domain.PromotionStatus) error {
	switch status {
	case domain.PromotionStatusActive, domain.PromotionStatusPaused, domain.PromotionStatusExpired:
	default:
		return ErrInvalidStatus
	}
	if !validAdID(id) {
		return ErrAdNotFound
	}
	// Payment, not an admin click, is what makes an ad live.
	if status == domain.PromotionStatusActive {
		ad, err := s.repo.GetByID(ctx, id)
		if err != nil {
			return ErrAdNotFound
		}
		if ad.PaidAt == nil {
			return ErrAdNotPaid
		}
	}
	if err := s.repo.UpdateStatus(ctx, id, status); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrAdNotFound
		}
		return err
	}
	return nil
}
