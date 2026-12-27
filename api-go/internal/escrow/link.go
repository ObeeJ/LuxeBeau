package escrow

import (
	"context"
	"errors"
	"log/slog"
	"regexp"
	"strings"
	"time"

	"gorm.io/gorm"

	"luxebeau/internal/domain"
	"luxebeau/internal/paystack"
)

// Trust links: a seller makes one for a sale agreed outside the shop, sends it
// to the buyer, and the buyer pays it on LuxeBeau. The money is held until the
// buyer confirms, exactly like an order.

var (
	ErrLinkNotFound   = errors.New("We couldn't find that payment link.")
	ErrLinkClosed     = errors.New("This payment link is no longer open.")
	ErrLinkTaken      = errors.New("This payment link is already being paid from another account. Ask the seller for a new one.")
	ErrLinkOwn        = errors.New("You can't pay your own payment link.")
	ErrSellerInactive = errors.New("This seller isn't taking payments right now.")
	ErrNotDeliverable = errors.New("Only a paid link of yours can be marked delivered.")
)

// linkRefRe matches the payment references of a link: its id, optionally with a
// suffix, because Paystack refuses to reuse a reference after a closed attempt.
var linkRefRe = regexp.MustCompile(`^(ESC-[A-Z2-7]{16})(-[A-Za-z0-9]{1,16})?$`)

// PublicLink is what anyone holding a link may see. It never carries the
// buyer's or the seller's contact details.
type PublicLink struct {
	ID            string `json:"id"`
	Title         string `json:"title"`
	Amount        int64  `json:"amount"`         // kobo, to the seller
	ProcessingFee int64  `json:"processing_fee"` // kobo, added when paying by card
	DeliveryCity  string `json:"delivery_city"`
	State         string `json:"state"`
	Seller        string `json:"seller"`
	Payable       bool   `json:"payable"`
}

func (s *Service) canSell(tx *gorm.DB, userID string) (bool, error) {
	var n int64
	err := domain.OnSale(tx.Model(&domain.User{})).Where("id = ?", userID).Count(&n).Error
	return n > 0, err
}

// CreateLink makes a trust link for an approved partner.
func (s *Service) CreateLink(ctx context.Context, in CreateInput) (*domain.Escrow, error) {
	ok, err := s.canSell(s.repo.DB().WithContext(ctx), in.PayeeID)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, ErrSellerInactive
	}
	in.Kind = domain.EscrowKindLink
	// The rail decides whether funding takes real money, so it is never the
	// caller's choice.
	in.Rail = domain.RailWallet
	return s.Create(ctx, in)
}

// PublicLink returns the payment page's view of a link.
func (s *Service) PublicLink(ctx context.Context, id string) (*PublicLink, error) {
	var e domain.Escrow
	err := s.repo.DB().WithContext(ctx).Where("id = ? AND kind = ?", id, domain.EscrowKindLink).First(&e).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrLinkNotFound
	}
	if err != nil {
		return nil, err
	}
	var seller domain.User
	if err := s.repo.DB().WithContext(ctx).Select("id", "name").First(&seller, "id = ?", e.PayeeID).Error; err != nil {
		return nil, err
	}
	ok, err := s.canSell(s.repo.DB().WithContext(ctx), e.PayeeID)
	if err != nil {
		return nil, err
	}
	return &PublicLink{
		ID: e.ID, Title: e.Title, Amount: e.Amount, ProcessingFee: domain.ProcessingFee(e.Amount),
		DeliveryCity: e.DeliveryCity, State: e.State, Seller: seller.Name,
		Payable: ok && e.State == domain.EscrowPending,
	}, nil
}

// ClaimLink ties an unpaid link to the signed-in buyer before they pay, so the
// money always has an owner to confirm delivery or be refunded. The first buyer
// keeps it; claiming again is harmless.
func (s *Service) ClaimLink(ctx context.Context, id, buyerID string) (*domain.Escrow, error) {
	var out *domain.Escrow
	err := s.repo.DB().WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		e, err := s.lockedGet(tx, id)
		if err != nil || e.Kind != domain.EscrowKindLink {
			return ErrLinkNotFound
		}
		switch {
		case e.PayeeID == buyerID:
			return ErrLinkOwn
		case e.BuyerID != "" && e.BuyerID != buyerID:
			return ErrLinkTaken
		case e.State != domain.EscrowPending:
			return ErrLinkClosed
		}
		ok, err := s.canSell(tx, e.PayeeID)
		if err != nil {
			return err
		}
		if !ok {
			return ErrSellerInactive
		}
		e.BuyerID = buyerID
		e.ProcessingFee = domain.ProcessingFee(e.Amount)
		out = e
		return tx.Model(&domain.Escrow{}).Where("id = ?", e.ID).
			Updates(map[string]any{"buyer_id": buyerID, "processing_fee": e.ProcessingFee}).Error
	})
	return out, err
}

// ConfirmPayment settles a card payment for a trust link. It answers "unknown"
// for references that are not links, so the webhook can offer them elsewhere.
func (s *Service) ConfirmPayment(ctx context.Context, n domain.PaymentNotice) (domain.PaymentOutcome, error) {
	m := linkRefRe.FindStringSubmatch(n.Reference)
	if m == nil {
		return domain.PaymentUnknownOrder, nil
	}
	outcome := domain.PaymentIgnored
	var funded *domain.Escrow
	err := s.repo.DB().WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		e, err := s.lockedGet(tx, m[1])
		if err != nil || e.Kind != domain.EscrowKindLink {
			outcome = domain.PaymentUnknownOrder
			return nil
		}
		if !n.Succeeded {
			outcome = domain.PaymentMarkedFailed // the link stays open for another try
			return nil
		}
		total := e.Amount + e.ProcessingFee
		if e.BuyerID == "" || n.Amount != total || !strings.EqualFold(n.Currency, "NGN") {
			s.logger.Error("trust link payment does not match; link left unpaid",
				slog.String("escrow", e.ID), slog.Int64("expected", total), slog.Int64("received", n.Amount),
				slog.String("currency", n.Currency), slog.Bool("has_buyer", e.BuyerID != ""))
			outcome = domain.PaymentAmountInvalid
			return nil
		}
		// Money already given back can never pay for the link later, for example
		// after a suspended seller is reinstated.
		if returned, err := paymentReturned(tx, e.ID, n.Reference); err != nil || returned {
			return err
		}
		if e.State != domain.EscrowPending {
			if e.PaymentRef == n.Reference {
				return nil // the same payment reported again
			}
			return s.returnPayment(tx, e, n)
		}
		// Suspended while the buyer was paying: the money goes back to the buyer.
		ok, err := s.canSell(tx, e.PayeeID)
		if err != nil {
			return err
		}
		if !ok {
			return s.returnPayment(tx, e, n)
		}

		now := time.Now()
		if err := tx.Model(&domain.Escrow{}).Where("id = ?", e.ID).Updates(map[string]any{
			"state": domain.EscrowFunded, "funded_at": now, "payment_ref": n.Reference,
			// The gateway already collected the money, so nothing is taken from a wallet.
			"settlement_rail": domain.RailHeld,
		}).Error; err != nil {
			return err
		}
		if err := s.ledger(tx, e, "fund", GatewayAccount, "escrow", e.Amount, "trust link paid, held until delivery"); err != nil {
			return err
		}
		if e.ProcessingFee > 0 {
			if err := s.ledger(tx, e, "processing", GatewayAccount, "processor", e.ProcessingFee, "payment processing fee, paid by the buyer"); err != nil {
				return err
			}
		}
		e.State = domain.EscrowFunded
		funded = e
		outcome = domain.PaymentMarkedPaid
		return nil
	})
	if err != nil {
		return "", err
	}
	if funded != nil {
		s.notify(ctx, funded, EventFunded)
	}
	return outcome, nil
}

func paymentReturned(tx *gorm.DB, escrowID, reference string) (bool, error) {
	var n int64
	err := tx.Model(&domain.LedgerEntry{}).
		Where("escrow_id = ? AND type = ? AND memo = ?", escrowID, "overpayment", reference).
		Count(&n).Error
	return n > 0, err
}

// returnPayment credits the buyer's wallet with a card payment the link cannot
// take: a second one, or one for a seller who has just been suspended. Each
// payment is returned once: ConfirmPayment checks paymentReturned first, with the
// escrow locked.
func (s *Service) returnPayment(tx *gorm.DB, e *domain.Escrow, n domain.PaymentNotice) error {
	if err := adjust(tx, e.BuyerID, n.Amount); err != nil {
		return err
	}
	s.logger.Warn("trust link payment returned to the buyer's wallet", slog.String("escrow", e.ID))
	return s.ledger(tx, e, "overpayment", GatewayAccount, e.BuyerID, n.Amount, n.Reference)
}

// VerifyLinkPayment asks Paystack directly, for when its webhook is late.
func (s *Service) VerifyLinkPayment(ctx context.Context, id, buyerID, reference string) (*domain.Escrow, error) {
	e, err := s.repo.Get(ctx, id)
	if err != nil || e == nil || e.Kind != domain.EscrowKindLink || e.BuyerID != buyerID {
		return nil, ErrLinkNotFound
	}
	if e.State != domain.EscrowPending {
		return e, nil
	}
	if m := linkRefRe.FindStringSubmatch(reference); m == nil || m[1] != e.ID {
		return nil, errors.New("payment reference does not belong to this link")
	}
	t, err := paystack.Verify(ctx, reference)
	if err != nil {
		return nil, err
	}
	outcome, err := s.ConfirmPayment(ctx, domain.PaymentNotice{
		Provider: "paystack", Reference: t.Reference, Succeeded: true, Amount: t.Amount, Currency: t.Currency,
	})
	if err != nil {
		return nil, err
	}
	if outcome == domain.PaymentAmountInvalid {
		return nil, errors.New("payment amount does not match the link")
	}
	return s.repo.Get(ctx, id)
}

// MarkDelivered starts the buyer's confirmation window on a paid link. Until the
// seller does this the money is never released by itself.
func (s *Service) MarkDelivered(ctx context.Context, id, payeeID string) (*domain.Escrow, error) {
	res := s.repo.DB().WithContext(ctx).Model(&domain.Escrow{}).
		Where("id = ? AND kind = ? AND payee_id = ? AND state = ? AND release_eligible_at IS NULL",
			id, domain.EscrowKindLink, payeeID, domain.EscrowFunded).
		Where("payee_id IN (?)", domain.OnSale(s.repo.DB().Model(&domain.User{}).Select("id"))).
		Update("release_eligible_at", time.Now().Add(domain.OrderReleaseWindow))
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected == 0 {
		return nil, ErrNotDeliverable
	}
	return s.repo.Get(ctx, id)
}
