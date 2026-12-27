package order

import (
	"context"
	crand "crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"luxebeau/internal/domain"
	"luxebeau/internal/escrow"
	"luxebeau/internal/seller"
)

type orderService struct {
	orderRepo   domain.OrderRepository
	productRepo domain.ProductRepository
	db          *gorm.DB
	logger      *slog.Logger
}

func NewOrderService(orderRepo domain.OrderRepository, productRepo domain.ProductRepository, db *gorm.DB, logger *slog.Logger) domain.OrderService {
	return &orderService{orderRepo: orderRepo, productRepo: productRepo, db: db, logger: logger}
}

// QuoteCheckout prices a cart the same way CreateCheckout charges it (same
// products, same seller delivery fees, same fee rules) but changes nothing, so
// the buyer sees the real total before paying.
func (s *orderService) QuoteCheckout(ctx context.Context, items []struct {
	ProductID uint `json:"product_id"`
	Qty       int  `json:"qty"`
}, city, payMethod string) (*domain.OrderPrice, error) {
	var subtotal int64
	sellerSet := map[string]struct{}{}
	for _, item := range items {
		if item.Qty < 1 || item.Qty > 100 {
			return nil, fmt.Errorf("invalid quantity for product %d", item.ProductID)
		}
		var prod domain.Product
		// Same rule as checkout: only products from approved sellers.
		if err := s.db.WithContext(ctx).
			Where("seller_id IN (?)", s.db.Model(&domain.User{}).Select("id").Where("verified = ?", true)).
			First(&prod, item.ProductID).Error; err != nil {
			return nil, fmt.Errorf("product %d not found", item.ProductID)
		}
		subtotal += prod.Price * int64(item.Qty)
		sellerSet[prod.SellerID] = struct{}{}
	}
	var delivery int64
	for sellerID := range sellerSet {
		fee, err := seller.DeliveryFeeFor(ctx, s.db, sellerID, city)
		if err != nil {
			return nil, fmt.Errorf("delivery fee: %w", err)
		}
		delivery += fee
	}
	price := domain.PriceOrder(subtotal, delivery, domain.ChargesProcessingFee(payMethod))
	return &price, nil
}

func (s *orderService) CreateCheckout(ctx context.Context, buyerID string, items []struct {
	ProductID uint `json:"product_id"`
	Qty       int  `json:"qty"`
}, address, city, state, phone, payMethod string) (*domain.Order, error) {

	var order *domain.Order
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var orderItems []domain.OrderItem
		var subtotal int64
		sellerSet := map[string]struct{}{}

		for _, item := range items {
			// Defence in depth: a non-positive quantity would add stock and make
			// the total negative (crediting a wallet payment).
			if item.Qty < 1 || item.Qty > 100 {
				return fmt.Errorf("invalid quantity for product %d", item.ProductID)
			}
			var prod domain.Product
			// Lock the row for update to prevent race conditions.
			// Only products from admin-approved sellers can be bought.
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
				Where("seller_id IN (?)", tx.Model(&domain.User{}).Select("id").Where("verified = ?", true)).
				First(&prod, item.ProductID).Error; err != nil {
				return fmt.Errorf("product %d not found", item.ProductID)
			}
			if prod.Stock < item.Qty {
				return fmt.Errorf("insufficient stock for %s (available: %d, requested: %d)", prod.Name, prod.Stock, item.Qty)
			}
			res := tx.Model(&domain.Product{}).
				Where("id = ? AND stock >= ?", prod.ID, item.Qty).
				Update("stock", gorm.Expr("stock - ?", item.Qty))
			if res.Error != nil {
				return fmt.Errorf("failed to update stock: %w", res.Error)
			}
			if res.RowsAffected == 0 {
				return fmt.Errorf("insufficient stock for %s (available: %d, requested: %d)", prod.Name, prod.Stock, item.Qty)
			}
			subtotal += prod.Price * int64(item.Qty)
			sellerSet[prod.SellerID] = struct{}{}
			orderItems = append(orderItems, domain.OrderItem{
				ProductID: item.ProductID,
				Qty:       item.Qty,
				Price:     prod.Price,
			})
		}

		// Each seller sets their own delivery fee for the buyer's city (the
		// platform default if they have not set one), and it is that seller's
		// money. The platform fee and any gateway fee are added on top, and paid
		// by the buyer.
		split := map[string]int64{}
		var deliveryFee int64
		for sellerID := range sellerSet {
			fee, err := seller.DeliveryFeeFor(ctx, tx, sellerID, city)
			if err != nil {
				return fmt.Errorf("delivery fee: %w", err)
			}
			split[sellerID] = fee
			deliveryFee += fee
		}
		price := domain.PriceOrder(subtotal, deliveryFee, domain.ChargesProcessingFee(payMethod))

		orderID, err := newOrderID()
		if err != nil {
			return err
		}

		o := &domain.Order{
			ID:             orderID,
			BuyerID:        buyerID,
			Items:          orderItems,
			Subtotal:       subtotal,
			DeliveryFee:    deliveryFee,
			PlatformFee:    price.PlatformFee,
			ProcessingFee:  price.ProcessingFee,
			Total:          price.Total,
			PaymentMethod:  payMethod,
			PaymentStatus:  "pending",
			ShippingStatus: "pending",
			Address:        address,
			City:           city,
			State:          state,
			Phone:          phone,
		}

		o.SetDeliveryBySeller(split)

		if payMethod == "wallet" {
			// Conditional UPDATE: debit only if balance is sufficient.
			// Avoids the read-then-write race of the old pattern.
			res := tx.Model(&domain.Wallet{}).
				Where("user_id = ? AND balance >= ?", buyerID, o.Total).
				Update("balance", gorm.Expr("balance - ?", o.Total))
			if res.Error != nil {
				return fmt.Errorf("failed to deduct wallet balance: %w", res.Error)
			}
			if res.RowsAffected == 0 {
				return fmt.Errorf("insufficient wallet balance")
			}
			o.PaymentStatus = "paid"
		}

		if err := tx.Create(o).Error; err != nil {
			return fmt.Errorf("failed to create order: %w", err)
		}

		// A wallet order is paid at checkout, so its money goes into escrow in the
		// same transaction. Other payment methods are held when the payment is
		// confirmed (ConfirmPayment).
		if o.PaymentStatus == "paid" {
			if _, err := escrow.HoldOrder(tx, o); err != nil {
				return fmt.Errorf("failed to hold order payment: %w", err)
			}
		}

		order = o
		return nil
	})
	if err != nil {
		return nil, err
	}
	s.logger.Info("Order created", slog.String("id", order.ID), slog.String("buyer", buyerID), slog.Int64("total", order.Total))
	return order, nil
}

// newOrderID returns LB- plus 8 random hex characters (2^32 possibilities;
// the old 5-digit IDs collided after a few hundred orders).
func newOrderID() (string, error) {
	b := make([]byte, 4)
	if _, err := crand.Read(b); err != nil {
		return "", fmt.Errorf("order id: %w", err)
	}
	return "LB-" + strings.ToUpper(hex.EncodeToString(b)), nil
}

func (s *orderService) GetOrderDetails(ctx context.Context, orderID string) (*domain.Order, error) {
	o, err := s.orderRepo.GetOrderByID(ctx, orderID)
	if err != nil || o == nil {
		return o, err
	}
	list := []domain.Order{*o}
	if err := s.attachHolds(ctx, list); err != nil {
		return nil, err
	}
	return &list[0], nil
}

func (s *orderService) ListMyOrders(ctx context.Context, buyerID string) ([]domain.Order, error) {
	orders, err := s.orderRepo.ListOrdersByBuyer(ctx, buyerID)
	if err != nil {
		return nil, err
	}
	if err := s.attachHolds(ctx, orders); err != nil {
		return nil, err
	}
	return orders, nil
}

// attachHolds loads the escrows holding each order's money, one per seller.
func (s *orderService) attachHolds(ctx context.Context, orders []domain.Order) error {
	if len(orders) == 0 {
		return nil
	}
	ids := make([]string, len(orders))
	index := make(map[string]int, len(orders))
	for i, o := range orders {
		ids[i] = o.ID
		index[o.ID] = i
	}
	var rows []struct {
		domain.Escrow
		SellerName string
	}
	if err := s.db.WithContext(ctx).Table("escrows").
		Select("escrows.*, users.name AS seller_name").
		Joins("LEFT JOIN users ON CAST(users.id AS TEXT) = CAST(escrows.payee_id AS TEXT)").
		Where("escrows.kind = ? AND escrows.reference IN ?", domain.EscrowKindOrder, ids).
		Order("escrows.created_at").
		Scan(&rows).Error; err != nil {
		return err
	}
	for _, r := range rows {
		_, net := r.Escrow.Fee()
		i := index[r.Reference]
		orders[i].Holds = append(orders[i].Holds, domain.OrderHold{
			ID: r.ID, State: r.State, Amount: r.Amount, Net: net,
			Seller: r.SellerName, ReleaseEligibleAt: r.ReleaseEligibleAt,
		})
	}
	return nil
}

// ConfirmPayment marks an order paid only when the provider reports success
// for exactly the order total in naira. A paid order is never moved back to
// failed (providers can send a stale failure after a retry succeeds), and
// each change is a conditional UPDATE so duplicate deliveries are no-ops.
func (s *orderService) ConfirmPayment(ctx context.Context, n domain.PaymentNotice) (domain.PaymentOutcome, error) {
	var order domain.Order
	err := s.db.WithContext(ctx).First(&order, "id = ?", n.Reference).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return domain.PaymentUnknownOrder, nil
	}
	if err != nil {
		return "", err
	}

	if !n.Succeeded {
		res := s.db.WithContext(ctx).Model(&domain.Order{}).
			Where("id = ? AND payment_status = ?", order.ID, "pending").
			Update("payment_status", "failed")
		if res.Error != nil {
			return "", res.Error
		}
		if res.RowsAffected == 0 {
			return domain.PaymentIgnored, nil
		}
		return domain.PaymentMarkedFailed, nil
	}

	if n.Amount != order.Total || !strings.EqualFold(n.Currency, "NGN") {
		s.logger.Warn("payment amount mismatch; order left unpaid",
			slog.String("order", order.ID), slog.String("provider", n.Provider),
			slog.Int64("expected", order.Total), slog.Int64("received", n.Amount), slog.String("currency", n.Currency))
		return domain.PaymentAmountInvalid, nil
	}

	// Marking the order paid and holding its money are one transaction: if the
	// hold fails the order stays unpaid and the provider's retry tries again.
	outcome := domain.PaymentIgnored
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		res := tx.Model(&domain.Order{}).
			Where("id = ? AND payment_status IN ?", order.ID, []string{"pending", "failed"}).
			Update("payment_status", "paid")
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return nil // already paid: duplicate notice
		}
		if err := s.retakeStock(tx, order.ID); err != nil {
			return err
		}
		if _, err := escrow.HoldOrder(tx, &order); err != nil {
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

// VerifyPayment queries the payment gateway directly as a fallback to confirm an order.
func (s *orderService) VerifyPayment(ctx context.Context, orderID string, reference string) (*domain.Order, error) {
	if reference == "" {
		reference = orderID
	}
	// Checkout always pays with the order's own id as the reference. Accepting any
	// other one would let a single payment settle a second order of the same price.
	if reference != orderID {
		return nil, errors.New("payment reference does not belong to this order")
	}
	order, err := s.GetOrderDetails(ctx, orderID)
	if err != nil || order == nil {
		return nil, fmt.Errorf("order not found: %s", orderID)
	}

	// Idempotent fast-path: if order is already marked paid, return immediately.
	if order.PaymentStatus == "paid" {
		return order, nil
	}

	secret := os.Getenv("PAYSTACK_SECRET_KEY")
	if secret == "" {
		return nil, errors.New("payment gateway not configured")
	}

	// PAYSTACK_API_URL points at a fake Paystack in end-to-end tests, as it does
	// for withdrawals; empty means the real one.
	base := strings.TrimRight(os.Getenv("PAYSTACK_API_URL"), "/")
	if base == "" {
		base = "https://api.paystack.co"
	}
	reqURL := base + "/transaction/verify/" + url.PathEscape(reference)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return nil, fmt.Errorf("paystack verify request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+secret)
	req.Header.Set("Accept", "application/json")

	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("paystack verify http call: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("paystack verification returned HTTP %d", resp.StatusCode)
	}

	var pResp struct {
		Status  bool   `json:"status"`
		Message string `json:"message"`
		Data    struct {
			Reference string `json:"reference"`
			Status    string `json:"status"`
			Amount    int64  `json:"amount"` // in kobo
			Currency  string `json:"currency"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&pResp); err != nil {
		return nil, fmt.Errorf("paystack verify response decode: %w", err)
	}

	if !pResp.Status || pResp.Data.Status != "success" {
		return nil, fmt.Errorf("payment not successful (status: %s)", pResp.Data.Status)
	}

	if pResp.Data.Reference != order.ID {
		return nil, errors.New("payment reference does not belong to this order")
	}

	if pResp.Data.Amount != order.Total {
		return nil, fmt.Errorf("payment amount mismatch: expected %d kobo, got %d kobo", order.Total, pResp.Data.Amount)
	}

	// Confirm payment in database transaction with escrow hold and ledger write
	outcome, err := s.ConfirmPayment(ctx, domain.PaymentNotice{
		Provider:  "paystack",
		Reference: order.ID,
		Succeeded: true,
		Amount:    pResp.Data.Amount,
		Currency:  pResp.Data.Currency,
	})
	if err != nil {
		return nil, fmt.Errorf("confirm payment: %w", err)
	}
	s.logger.Info("payment verified via Paystack API", slog.String("order", order.ID), slog.String("outcome", string(outcome)))

	return s.GetOrderDetails(ctx, orderID)
}
