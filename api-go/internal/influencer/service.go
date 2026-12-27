// Package influencer manages the affiliate/influencer program.
// Business owners create packages for influencers; each package generates a
// unique tracking link. When a buyer arrives via that link and purchases,
// a commission is created and held until the escrow releases.
package influencer

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"strings"
	"time"

	"gorm.io/gorm"

	"luxebeau/internal/domain"
)

var (
	ErrPackageNotFound   = errors.New("influencer package not found")
	ErrSlugTaken         = errors.New("that link name is already used by another package for this business")
	ErrSlugInvalid       = errors.New("link name may only contain lowercase letters, numbers and hyphens")
	ErrCommissionTooHigh = errors.New("commission cannot exceed 50% of your net payout")
	ErrNotOwner          = errors.New("not your package")

	slugRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$`)
)

const maxCommissionBps = 5000 // 50%

type Service struct {
	db     *gorm.DB
	logger *slog.Logger
}

func NewService(db *gorm.DB, logger *slog.Logger) *Service {
	return &Service{db: db, logger: logger}
}

// PackageInput is what a business owner submits to create or update a package.
type PackageInput struct {
	Slug             string
	InfluencerName   string
	InfluencerEmail  string
	InfluencerPhone  string
	InfluencerHandle string
	Scope            string
	Agreement        string
	CommissionBps    int
	BankCode         string
	AccountNumber    string
	AccountName      string
	StartsAt         *time.Time
	EndsAt           *time.Time
}

func (s *Service) validate(in PackageInput) error {
	slug := strings.ToLower(strings.TrimSpace(in.Slug))
	if !slugRe.MatchString(slug) {
		return ErrSlugInvalid
	}
	if in.InfluencerName == "" || in.Scope == "" {
		return fmt.Errorf("influencer name and scope are required")
	}
	if in.CommissionBps <= 0 || in.CommissionBps > maxCommissionBps {
		return ErrCommissionTooHigh
	}
	return nil
}

// Create makes a new influencer package for a business owner.
func (s *Service) Create(ctx context.Context, ownerID string, in PackageInput) (*domain.InfluencerPackage, error) {
	if err := s.validate(in); err != nil {
		return nil, err
	}
	slug := strings.ToLower(strings.TrimSpace(in.Slug))
	pkg := &domain.InfluencerPackage{
		OwnerID:          ownerID,
		Slug:             slug,
		InfluencerName:   strings.TrimSpace(in.InfluencerName),
		InfluencerEmail:  strings.TrimSpace(in.InfluencerEmail),
		InfluencerPhone:  strings.TrimSpace(in.InfluencerPhone),
		InfluencerHandle: strings.TrimSpace(in.InfluencerHandle),
		Scope:            strings.TrimSpace(in.Scope),
		Agreement:        strings.TrimSpace(in.Agreement),
		CommissionBps:    in.CommissionBps,
		BankCode:         strings.TrimSpace(in.BankCode),
		AccountNumber:    strings.TrimSpace(in.AccountNumber),
		AccountName:      strings.TrimSpace(in.AccountName),
		StartsAt:         in.StartsAt,
		EndsAt:           in.EndsAt,
		State:            domain.InfluencerPackageActive,
	}
	if err := s.db.WithContext(ctx).Create(pkg).Error; err != nil {
		if strings.Contains(err.Error(), "unique") || strings.Contains(err.Error(), "duplicate") {
			return nil, ErrSlugTaken
		}
		return nil, err
	}
	return pkg, nil
}

// Update applies editable fields to an existing package. Slug is immutable
// after creation (links are already shared).
func (s *Service) Update(ctx context.Context, ownerID string, id uint, in PackageInput) (*domain.InfluencerPackage, error) {
	pkg, err := s.ownerGet(ctx, ownerID, id)
	if err != nil {
		return nil, err
	}
	if in.CommissionBps <= 0 || in.CommissionBps > maxCommissionBps {
		return nil, ErrCommissionTooHigh
	}
	updates := map[string]any{
		"influencer_name":   strings.TrimSpace(in.InfluencerName),
		"influencer_email":  strings.TrimSpace(in.InfluencerEmail),
		"influencer_phone":  strings.TrimSpace(in.InfluencerPhone),
		"influencer_handle": strings.TrimSpace(in.InfluencerHandle),
		"scope":             strings.TrimSpace(in.Scope),
		"agreement":         strings.TrimSpace(in.Agreement),
		"commission_bps":    in.CommissionBps,
		"bank_code":         strings.TrimSpace(in.BankCode),
		"account_number":    strings.TrimSpace(in.AccountNumber),
		"account_name":      strings.TrimSpace(in.AccountName),
		"starts_at":         in.StartsAt,
		"ends_at":           in.EndsAt,
		"payout_issue":      "", // let the next payout try the details again
	}
	if err := s.db.WithContext(ctx).Model(pkg).Updates(updates).Error; err != nil {
		return nil, err
	}
	return pkg, nil
}

// SetState lets an owner pause, resume or cancel a package.
func (s *Service) SetState(ctx context.Context, ownerID string, id uint, state string) error {
	switch state {
	case domain.InfluencerPackageActive, domain.InfluencerPackagePaused, domain.InfluencerPackageCancelled:
	default:
		return fmt.Errorf("invalid state")
	}
	pkg, err := s.ownerGet(ctx, ownerID, id)
	if err != nil {
		return err
	}
	return s.db.WithContext(ctx).Model(pkg).Update("state", state).Error
}

// List returns all packages for a business owner, with summary stats.
func (s *Service) List(ctx context.Context, ownerID string) ([]domain.InfluencerPackage, error) {
	var pkgs []domain.InfluencerPackage
	if err := s.db.WithContext(ctx).
		Where("owner_id = ?", ownerID).
		Order("created_at DESC").
		Find(&pkgs).Error; err != nil {
		return nil, err
	}
	s.attachStats(ctx, pkgs)
	return pkgs, nil
}

// Get returns one package with stats. Owners see full details; the public
// endpoint (for the influencer's link page) strips bank details.
func (s *Service) Get(ctx context.Context, id uint) (*domain.InfluencerPackage, error) {
	var pkg domain.InfluencerPackage
	if err := s.db.WithContext(ctx).First(&pkg, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrPackageNotFound
		}
		return nil, err
	}
	one := []domain.InfluencerPackage{pkg}
	s.attachStats(ctx, one)
	return &one[0], nil
}

// CancelCommissions voids commissions when an escrow is refunded.
// Called inside the Refund transaction.
func CancelCommissions(tx *gorm.DB, escrowID string) error {
	err := tx.Model(&domain.InfluencerCommission{}).
		Where("escrow_id = ? AND state = ?", escrowID, domain.CommissionPending).
		Update("state", domain.CommissionCancelled).Error
	if err != nil && isTableMissing(err) {
		return nil
	}
	return err
}

func isTableMissing(err error) bool {
	if err == nil {
		return false
	}
	s := err.Error()
	return strings.Contains(s, "no such table") || strings.Contains(s, "does not exist")
}

// ── helpers ──────────────────────────────────────────────────────────────────

func (s *Service) ownerGet(ctx context.Context, ownerID string, id uint) (*domain.InfluencerPackage, error) {
	var pkg domain.InfluencerPackage
	if err := s.db.WithContext(ctx).First(&pkg, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrPackageNotFound
		}
		return nil, err
	}
	if pkg.OwnerID != ownerID {
		return nil, ErrNotOwner
	}
	return &pkg, nil
}

func (s *Service) attachStats(ctx context.Context, pkgs []domain.InfluencerPackage) {
	if len(pkgs) == 0 {
		return
	}
	ids := make([]uint, len(pkgs))
	idx := make(map[uint]int, len(pkgs))
	for i, p := range pkgs {
		ids[i] = p.ID
		idx[p.ID] = i
	}
	type row struct {
		PackageID uint
		State     string
		Total     int64
		Count     int
	}
	var rows []row
	s.db.WithContext(ctx).Model(&domain.InfluencerCommission{}).
		Select("package_id, state, COALESCE(SUM(commission_amount),0) AS total, COUNT(*) AS count").
		Where("package_id IN ?", ids).
		Group("package_id, state").Scan(&rows)
	for _, r := range rows {
		i, ok := idx[r.PackageID]
		if !ok {
			continue
		}
		if r.State != domain.CommissionCancelled {
			pkgs[i].ConversionCount += r.Count
		}
		switch r.State {
		case domain.CommissionPending:
			pkgs[i].TotalPending += r.Total
		case domain.CommissionEarned, domain.CommissionPaying:
			pkgs[i].TotalEarned += r.Total
		case domain.CommissionPaid:
			pkgs[i].TotalPaid += r.Total
		}
	}
}
