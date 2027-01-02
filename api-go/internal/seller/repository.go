// Package seller is the seller-facing surface: a seller manages only their own
// products and sees only orders that contain their products. Routes are gated by
// auth.RequireRole("seller", "admin"). It uses its own gorm repository so the
// shared domain.ProductRepository interface (and its test mocks) stays frozen.
package seller

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"luxebeau/internal/domain"
)

type Repository interface {
	ListProducts(ctx context.Context, sellerID string) ([]domain.Product, error)
	GetProduct(ctx context.Context, id uint) (*domain.Product, error)
	CreateProduct(ctx context.Context, p *domain.Product) error
	UpdateProduct(ctx context.Context, p *domain.Product, stockWas *int) error
	DeleteProduct(ctx context.Context, id uint) error
	SlugTaken(ctx context.Context, slug string) (bool, error)
	ListSales(ctx context.Context, sellerID string, page *domain.Page) ([]domain.Order, error)
	Fulfil(ctx context.Context, sellerID, orderID, stage, note string, at time.Time) (*Fulfilment, error)
	ListDeliveryZones(ctx context.Context, sellerID string) ([]domain.DeliveryZone, error)
	UpsertDeliveryZones(ctx context.Context, sellerID string, zones []domain.DeliveryZone) error
}

type gormRepository struct {
	db *gorm.DB
}

func NewGormRepository(db *gorm.DB) Repository {
	return &gormRepository{db: db}
}

func (r *gormRepository) ListProducts(ctx context.Context, sellerID string) ([]domain.Product, error) {
	var products []domain.Product
	if err := r.db.WithContext(ctx).Where("seller_id = ?", sellerID).Order("created_at DESC").Find(&products).Error; err != nil {
		return nil, err
	}
	return products, nil
}

func (r *gormRepository) GetProduct(ctx context.Context, id uint) (*domain.Product, error) {
	var p domain.Product
	if err := r.db.WithContext(ctx).First(&p, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &p, nil
}

func (r *gormRepository) CreateProduct(ctx context.Context, p *domain.Product) error {
	return r.db.WithContext(ctx).Create(p).Error
}

// UpdateProduct saves a seller's edit. Stock moves by how much the seller changed
// it, so units sold while the form was open don't come back on sale.
func (r *gormRepository) UpdateProduct(ctx context.Context, p *domain.Product, stockWas *int) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		stock := gorm.Expr("?", p.Stock)
		if stockWas != nil {
			change := p.Stock - *stockWas
			stock = gorm.Expr("CASE WHEN stock + ? < 0 THEN 0 ELSE stock + ? END", change, change)
		}
		if err := tx.Model(&domain.Product{}).Where("id = ?", p.ID).Update("stock", stock).Error; err != nil {
			return err
		}
		// Sales and reviews change these on their own.
		return tx.Omit("Stock", "Rating", "ReviewsCount").Save(p).Error
	})
}

func (r *gormRepository) DeleteProduct(ctx context.Context, id uint) error {
	return domain.DeleteProduct(ctx, r.db, id)
}

func (r *gormRepository) SlugTaken(ctx context.Context, slug string) (bool, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.Product{}).Where("slug = ?", slug).Count(&n).Error
	return n > 0, err
}

// ListSales returns orders that include at least one of the seller's
// products, newest first. Each order carries only this seller's items, the
// buyer's name, and (once paid) the delivery details needed to ship.
func (r *gormRepository) ListSales(ctx context.Context, sellerID string, page *domain.Page) ([]domain.Order, error) {
	ownItems := func(db *gorm.DB) *gorm.DB {
		return db.Select("order_items.*").Joins("JOIN products ON products.id = order_items.product_id").
			Where("products.seller_id = ?", sellerID)
	}
	withOwnItems := r.db.Model(&domain.OrderItem{}).Select("order_items.order_id").
		Joins("JOIN products ON products.id = order_items.product_id").
		Where("products.seller_id = ?", sellerID)
	orders := []domain.Order{}
	if err := page.Find(r.db.WithContext(ctx).
		Preload("Items", ownItems).Preload("Items.Product").
		Preload("Buyer", func(db *gorm.DB) *gorm.DB { return db.Select("id", "name") }).
		Where("id IN (?)", withOwnItems), "created_at DESC, id DESC", &orders); err != nil {
		return nil, err
	}
	if len(orders) == 0 {
		return orders, nil
	}
	ids := make([]string, len(orders))
	for i := range orders {
		ids[i] = orders[i].ID
	}
	var holds []domain.Escrow
	if err := r.db.WithContext(ctx).
		Where("kind = ? AND payee_id = ? AND reference IN ?", domain.EscrowKindOrder, sellerID, ids).
		Find(&holds).Error; err != nil {
		return nil, err
	}
	holdsByOrder := make(map[string][]domain.OrderHold, len(holds))
	for _, h := range holds {
		_, net := h.Fee()
		holdsByOrder[h.Reference] = append(holdsByOrder[h.Reference], domain.OrderHold{
			ID: h.ID, State: h.State, Amount: h.Amount, Net: net, ReleaseEligibleAt: h.ReleaseEligibleAt,
		})
	}
	for i := range orders {
		o := &orders[i]
		o.Holds = holdsByOrder[o.ID]
		// Other sellers' share of the order is not this seller's business.
		var sub int64
		for _, it := range o.Items {
			sub += it.Price * int64(it.Qty)
		}
		o.Subtotal, o.Total, o.DeliveryFee = sub, sub, 0
		if o.PaymentStatus != "paid" {
			o.Address, o.Phone = "", ""
		}
	}
	return orders, nil
}

// Fulfilment is what changed, for the buyer notification.
type Fulfilment struct {
	Order     domain.Order
	Items     []string
	Stage     string
	ReleaseBy *time.Time // when this seller's payment releases if the buyer does nothing (delivered only)
	Advanced  bool       // at least one item moved to Stage
	Notify    bool       // Stage is shipped or delivered and something advanced
	BuyerName string
	BuyerMail string
}

var (
	ErrSaleNotFound = errors.New("sale not found")
	ErrNotPaid      = errors.New("order not paid")
	ErrBackwards    = errors.New("fulfilment can only move forward")
	ErrInvalidStage = errors.New("invalid fulfilment stage")
	ErrOrderClosed  = errors.New("order is cancelled")
)

// Fulfil moves this seller's items in an order to a later stage and
// recomputes the order's overall shipping status as its slowest item.
func (r *gormRepository) Fulfil(ctx context.Context, sellerID, orderID, stage, note string, at time.Time) (*Fulfilment, error) {
	rank := domain.FulfillmentRank(stage)
	if rank <= 0 { // "pending" is the starting point, not a target
		return nil, ErrInvalidStage
	}
	out := &Fulfilment{Stage: stage}
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var order domain.Order
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&order, "id = ?", orderID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrSaleNotFound
			}
			return err
		}
		var mine []domain.OrderItem
		if err := tx.Preload("Product").Select("order_items.*").
			Joins("JOIN products ON products.id = order_items.product_id").
			Where("order_items.order_id = ? AND products.seller_id = ?", orderID, sellerID).
			Find(&mine).Error; err != nil {
			return err
		}
		if len(mine) == 0 {
			return ErrSaleNotFound
		}
		if order.ShippingStatus == "cancelled" {
			return ErrOrderClosed
		}
		if order.PaymentStatus != "paid" {
			return ErrNotPaid
		}
		// The buyer already has this seller's part of the money back.
		var refunded int64
		if err := tx.Model(&domain.Escrow{}).
			Where("kind = ? AND reference = ? AND payee_id = ? AND state = ?", domain.EscrowKindOrder, orderID, sellerID, domain.EscrowRefunded).
			Count(&refunded).Error; err != nil {
			return err
		}
		if refunded > 0 {
			return ErrOrderClosed
		}
		for _, it := range mine {
			if domain.FulfillmentRank(it.FulfillmentStatus) > rank {
				return ErrBackwards
			}
		}
		for _, it := range mine {
			updates := map[string]any{}
			if note != "" { // an empty note keeps the one already given
				updates["tracking_note"] = note
			}
			if domain.FulfillmentRank(it.FulfillmentStatus) < rank {
				out.Advanced = true
				updates["fulfillment_status"] = stage
				if rank >= domain.FulfillmentRank("shipped") && it.ShippedAt == nil {
					updates["shipped_at"] = at
				}
				if stage == "delivered" {
					updates["delivered_at"] = at
				}
			}
			if len(updates) > 0 {
				if err := tx.Model(&domain.OrderItem{}).Where("id = ?", it.ID).Updates(updates).Error; err != nil {
					return err
				}
			}
			out.Items = append(out.Items, it.Product.Name)
		}

		// Delivered starts the buyer's confirmation window on this seller's
		// escrow. Marking delivered again never extends it.
		if stage == "delivered" {
			releaseBy := at.Add(domain.OrderReleaseWindow)
			res := tx.Model(&domain.Escrow{}).
				Where("kind = ? AND reference = ? AND payee_id = ? AND state = ? AND release_eligible_at IS NULL",
					domain.EscrowKindOrder, orderID, sellerID, domain.EscrowFunded).
				Update("release_eligible_at", releaseBy)
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected > 0 {
				out.ReleaseBy = &releaseBy
			}
		}

		// The order as a whole is only as far along as its slowest item.
		var stages []string
		if err := tx.Model(&domain.OrderItem{}).Where("order_id = ?", orderID).Pluck("fulfillment_status", &stages).Error; err != nil {
			return err
		}
		slowest := len(domain.FulfillmentStages) - 1
		for _, st := range stages {
			if rk := domain.FulfillmentRank(st); rk >= 0 && rk < slowest {
				slowest = rk
			}
		}
		overall := domain.FulfillmentStages[slowest]
		if err := tx.Model(&domain.Order{}).Where("id = ?", orderID).Update("shipping_status", overall).Error; err != nil {
			return err
		}
		order.ShippingStatus = overall

		var buyer domain.User
		if err := tx.Select("id", "name", "email").First(&buyer, "id = ?", order.BuyerID).Error; err == nil {
			out.BuyerName, out.BuyerMail = buyer.Name, buyer.Email
		}
		out.Order = order
		return nil
	})
	if err != nil {
		return nil, err
	}
	out.Notify = out.Advanced && (stage == "shipped" || stage == "delivered")
	return out, nil
}

func (r *gormRepository) ListDeliveryZones(ctx context.Context, sellerID string) ([]domain.DeliveryZone, error) {
	return ListDeliveryZones(ctx, r.db, sellerID)
}

func (r *gormRepository) UpsertDeliveryZones(ctx context.Context, sellerID string, zones []domain.DeliveryZone) error {
	return UpsertDeliveryZones(ctx, r.db, sellerID, zones)
}
