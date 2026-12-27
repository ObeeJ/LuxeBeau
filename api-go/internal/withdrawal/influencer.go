package withdrawal

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"luxebeau/internal/domain"
	"luxebeau/internal/influencer"
)

// KindInfluencer marks a withdrawal that pays an influencer's commissions.
const KindInfluencer = "influencer"

// PayInfluencers sends earned commissions to influencers' banks, one transfer
// per package. Small amounts wait until they reach the minimum withdrawal. The
// money already left the seller's wallet when each order completed, so a failed
// payout puts the commissions back in the queue; it never credits the seller.
// It returns how many payouts were created.
func (s *Service) PayInfluencers(ctx context.Context) (int, error) {
	if !s.bank.Configured() {
		return 0, nil
	}
	var ids []uint
	if err := s.db.WithContext(ctx).Model(&domain.InfluencerCommission{}).
		Where("state = ?", domain.CommissionEarned).
		Group("package_id").Having("SUM(commission_amount) >= ?", minWithdrawalKobo).
		Order("package_id").Pluck("package_id", &ids).Error; err != nil {
		return 0, err
	}
	var pkgs []domain.InfluencerPackage
	if err := s.db.WithContext(ctx).
		Where("id IN ? AND payout_issue = ? AND bank_code <> ? AND account_number <> ?", ids, "", "", "").
		// Same rule as a partner's own withdrawal: no money reaches a bank on
		// behalf of someone unverified or suspended. The commissions wait.
		Where("owner_id IN (?)", s.db.Model(&domain.User{}).Select("id").Where("kyc_status = ? AND status = ?", "verified", "active")).
		Order("id").Limit(50).Find(&pkgs).Error; err != nil {
		return 0, err
	}
	n := 0
	for _, p := range pkgs {
		paid, err := s.payPackage(ctx, p)
		if err != nil {
			s.logger.Error("influencer payout failed", slog.Uint64("package", uint64(p.ID)), slog.Any("error", err))
			continue
		}
		if paid {
			n++
		}
	}
	return n, nil
}

func (s *Service) payPackage(ctx context.Context, p domain.InfluencerPackage) (bool, error) {
	// Everything the bank must accept, before anything is recorded.
	name, err := s.bank.ResolveAccount(ctx, p.AccountNumber, p.BankCode)
	if errors.Is(err, ErrAccountNotFound) {
		return false, s.db.WithContext(ctx).Model(&domain.InfluencerPackage{}).Where("id = ?", p.ID).
			Update("payout_issue", "The bank couldn't find this account. Check the bank and account number.").Error
	}
	if err != nil {
		return false, err
	}
	recipient, err := s.bank.CreateRecipient(ctx, name, p.AccountNumber, p.BankCode)
	if err != nil {
		return false, fmt.Errorf("create recipient: %w", err)
	}

	var w *domain.Withdrawal
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Locked, so a second copy of this job waits and then finds them taken.
		var due []domain.InfluencerCommission
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("package_id = ? AND state = ?", p.ID, domain.CommissionEarned).
			Order("id").Find(&due).Error; err != nil {
			return err
		}
		var total int64
		ids := make([]uint, len(due))
		for i, c := range due {
			total += c.CommissionAmount
			ids[i] = c.ID
		}
		if total < minWithdrawalKobo {
			return nil
		}
		w = &domain.Withdrawal{
			Kind: KindInfluencer, UserID: p.OwnerID, Amount: total,
			BankCode: p.BankCode, AccountNumber: p.AccountNumber, AccountName: name, RecipientCode: recipient,
			IdempotencyKey: fmt.Sprintf("inf-%d-%d-%d", p.ID, ids[0], time.Now().UnixNano()),
			State:          domain.WithdrawalPending,
		}
		if err := tx.Create(w).Error; err != nil {
			return err
		}
		w.Reference = referenceFor(w)
		if err := tx.Model(w).Update("reference", w.Reference).Error; err != nil {
			return err
		}
		if err := tx.Model(&domain.InfluencerCommission{}).Where("id IN ?", ids).
			Updates(map[string]any{"state": domain.CommissionPaying, "withdrawal_id": w.ID}).Error; err != nil {
			return err
		}
		return tx.Create(&domain.LedgerEntry{
			EscrowID: fmt.Sprintf("wd-%d", w.ID), Type: "commission_payout",
			FromAccount: influencer.Account, ToAccount: "bank", Amount: total, Memo: "influencer commission payout",
		}).Error
	})
	if err != nil || w == nil {
		return false, err
	}
	s.startTransfer(ctx, w)
	return true, nil
}

func settleCommissions(tx *gorm.DB, withdrawalID uint, state string) error {
	return tx.Model(&domain.InfluencerCommission{}).Where("withdrawal_id = ?", withdrawalID).Update("state", state).Error
}

// returnCommissions undoes a commission payout the bank did not complete. The
// package is held until its owner checks the bank details, so a wrong account is
// not retried for ever.
func (s *Service) returnCommissions(tx *gorm.DB, w *domain.Withdrawal, state, reason string) error {
	var one domain.InfluencerCommission
	if err := tx.Where("withdrawal_id = ?", w.ID).First(&one).Error; err != nil {
		return err
	}
	if err := tx.Model(&domain.InfluencerCommission{}).Where("withdrawal_id = ?", w.ID).
		Updates(map[string]any{"state": domain.CommissionEarned, "withdrawal_id": nil}).Error; err != nil {
		return err
	}
	if err := tx.Model(&domain.InfluencerPackage{}).Where("id = ?", one.PackageID).
		Update("payout_issue", "The bank didn't complete the last payout. Check the bank details and save to try again.").Error; err != nil {
		return err
	}
	if err := tx.Create(&domain.LedgerEntry{
		EscrowID: fmt.Sprintf("wd-%d", w.ID), Type: "commission_reversal",
		FromAccount: "bank", ToAccount: influencer.Account, Amount: w.Amount, Memo: reason,
	}).Error; err != nil {
		return err
	}
	return tx.Model(w).Updates(map[string]any{"state": state, "fail_reason": reason}).Error
}
