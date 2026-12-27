package influencer

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"regexp"
	"strings"
	"time"

	"gorm.io/gorm"

	"luxebeau/internal/domain"
)

// Account is the ledger account holding commissions that sellers have paid and
// influencers have not been sent yet.
const Account = "influencer"

var tokenRe = regexp.MustCompile(`^[a-f0-9]{32}$`)

// Visit is the answer to someone opening an influencer's link.
type Visit struct {
	Token  string `json:"token"`  // kept by the browser and sent at checkout
	Handle string `json:"handle"` // the shop's own page, if it is live
	Brand  string `json:"brand"`  // otherwise a brand to show
}

// RecordVisit notes that a visitor arrived through a package's link. A visitor
// keeps one token however many links they open, so an order can credit a
// different influencer for each seller in it.
func (s *Service) RecordVisit(ctx context.Context, id uint, slug, token string) (*Visit, error) {
	db := s.db.WithContext(ctx)
	now := time.Now()
	var pkg domain.InfluencerPackage
	err := db.Where("id = ? AND slug = ? AND state = ?", id, strings.ToLower(slug), domain.InfluencerPackageActive).
		Where("owner_id IN (?)", domain.OnSale(db.Model(&domain.User{}).Select("id"))).
		Where("(starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?)", now, now).
		First(&pkg).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrPackageNotFound
	}
	if err != nil {
		return nil, err
	}

	if !tokenRe.MatchString(token) {
		b := make([]byte, 16)
		if _, err := rand.Read(b); err != nil {
			return nil, err
		}
		token = hex.EncodeToString(b)
	}
	// Refreshing the page is not a new visit; one row a day is enough.
	var recent int64
	if err := db.Model(&domain.InfluencerReferral{}).
		Where("package_id = ? AND token = ? AND clicked_at > ?", pkg.ID, token, now.Add(-24*time.Hour)).
		Count(&recent).Error; err != nil {
		return nil, err
	}
	if recent == 0 {
		if err := db.Create(&domain.InfluencerReferral{
			PackageID: pkg.ID, Token: token, ClickedAt: now, ExpiresAt: now.AddDate(0, 0, domain.AttributionWindowDays),
		}).Error; err != nil {
			return nil, err
		}
	}

	v := &Visit{Token: token}
	var sf domain.Storefront
	if db.Select("handle").Where("owner_id = ? AND live = ?", pkg.OwnerID, true).Limit(1).Find(&sf).Error == nil {
		v.Handle = sf.Handle
	}
	var p domain.Product
	if db.Select("brand").Where("seller_id = ?", pkg.OwnerID).Order("id").Limit(1).Find(&p).Error == nil {
		v.Brand = p.Brand
	}
	return v, nil
}

// CreateCommission records what an influencer will earn from one seller's share
// of a paid order. It does nothing when the buyer did not come from a link of
// that seller's in the 30 days before ordering. It runs in the transaction that
// holds the order's money, so the two can never disagree.
func CreateCommission(tx *gorm.DB, o *domain.Order, escrowID, sellerID string, sellerShare int64, feeBps int) error {
	if o.ReferralToken == "" || o.BuyerID == sellerID {
		return nil
	}
	var refs []domain.InfluencerReferral
	if err := tx.Where("token = ? AND clicked_at <= ? AND expires_at > ?", o.ReferralToken, o.CreatedAt, o.CreatedAt).
		Where("package_id IN (?)", tx.Model(&domain.InfluencerPackage{}).Select("id").
			Where("owner_id = ? AND state IN ?", sellerID,
				[]string{domain.InfluencerPackageActive, domain.InfluencerPackageExpired})).
		Order("clicked_at DESC, id DESC").Limit(1).Find(&refs).Error; err != nil {
		return err
	}
	if len(refs) == 0 {
		return nil
	}
	ref := refs[0]
	var pkg domain.InfluencerPackage
	if err := tx.First(&pkg, ref.PackageID).Error; err != nil {
		return err
	}
	fee := sellerShare * int64(feeBps) / 10000
	net := sellerShare - fee
	commission := net * int64(pkg.CommissionBps) / 10000
	if commission <= 0 {
		return nil
	}
	if err := tx.Create(&domain.InfluencerCommission{
		PackageID: pkg.ID, ReferralID: ref.ID, OrderID: o.ID, EscrowID: escrowID,
		OrderAmount: sellerShare, PlatformFee: fee, SellerNet: net,
		CommissionAmount: commission, State: domain.CommissionPending,
	}).Error; err != nil {
		return err
	}
	return tx.Model(&ref).Updates(map[string]any{"converted": true, "order_id": o.ID, "buyer_id": o.BuyerID}).Error
}

// EarnCommissions marks an escrow's commission earned when its money is released
// and returns how much the seller owes for it. Called inside the release.
func EarnCommissions(tx *gorm.DB, escrowID string) (int64, error) {
	var due []domain.InfluencerCommission
	if err := tx.Where("escrow_id = ? AND state = ?", escrowID, domain.CommissionPending).Find(&due).Error; err != nil {
		if isTableMissing(err) {
			return 0, nil
		}
		return 0, err
	}
	var total int64
	for _, c := range due {
		if err := tx.Model(&domain.InfluencerCommission{}).Where("id = ?", c.ID).
			Update("state", domain.CommissionEarned).Error; err != nil {
			return 0, err
		}
		total += c.CommissionAmount
	}
	return total, nil
}
