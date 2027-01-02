package order

import (
	"context"
	"log/slog"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"luxebeau/internal/domain"
)

// UnpaidStockHold is how long an unpaid order keeps goods off the shelf. It is
// longer than a gateway payment page or bank transfer window stays open.
const UnpaidStockHold = 2 * time.Hour

// StockKeeper puts the goods of abandoned, unpaid orders back on sale.
type StockKeeper struct {
	db     *gorm.DB
	logger *slog.Logger
}

func NewStockKeeper(db *gorm.DB, logger *slog.Logger) *StockKeeper {
	return &StockKeeper{db: db, logger: logger}
}

// ReturnUnpaid returns stock for orders still unpaid after UnpaidStockHold. The
// order itself stays payable: a late payment takes the stock again.
func (k *StockKeeper) ReturnUnpaid(ctx context.Context) (int, error) {
	unpaid := []string{"pending", "failed"}
	var ids []string
	if err := k.db.WithContext(ctx).Model(&domain.Order{}).
		Where("payment_status IN ? AND stock_returned_at IS NULL AND created_at < ?", unpaid, time.Now().Add(-UnpaidStockHold)).
		Order("created_at").Limit(200).Pluck("id", &ids).Error; err != nil {
		return 0, err
	}
	n := 0
	for _, id := range ids {
		err := k.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			// Conditional claim: a payment landing at the same moment, or a second
			// copy of this job, can never return the same goods twice.
			res := tx.Model(&domain.Order{}).
				Where("id = ? AND payment_status IN ? AND stock_returned_at IS NULL", id, unpaid).
				Update("stock_returned_at", time.Now())
			if res.Error != nil || res.RowsAffected == 0 {
				return res.Error
			}
			var items []domain.OrderItem
			if err := tx.Where("order_id = ?", id).Order("product_id").Find(&items).Error; err != nil {
				return err
			}
			for _, it := range items {
				if err := tx.Model(&domain.Product{}).Where("id = ?", it.ProductID).
					Update("stock", gorm.Expr("stock + ?", it.Qty)).Error; err != nil {
					return err
				}
			}
			n++
			return nil
		})
		if err != nil {
			k.logger.Error("return unpaid stock failed", slog.String("order", id), slog.Any("error", err))
		}
	}
	return n, nil
}

// retakeStock runs when a payment arrives after the goods went back on sale.
// The buyer has paid, so the order stands; if someone else bought the last one
// meanwhile, stock stops at zero and the shortfall is logged for follow-up.
func (s *orderService) retakeStock(tx *gorm.DB, orderID string) error {
	res := tx.Model(&domain.Order{}).Where("id = ? AND stock_returned_at IS NOT NULL", orderID).
		Update("stock_returned_at", nil)
	if res.Error != nil || res.RowsAffected == 0 {
		return res.Error
	}
	var items []domain.OrderItem
	if err := tx.Where("order_id = ?", orderID).Order("product_id").Find(&items).Error; err != nil {
		return err
	}
	for _, it := range items {
		var p domain.Product
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&p, it.ProductID).Error; err != nil {
			return err
		}
		left, short := p.Stock-it.Qty, 0
		if left < 0 {
			short = -left
			s.logger.Error("late payment for goods that have since sold out; contact the buyer",
				slog.String("order", orderID), slog.Uint64("product", uint64(p.ID)), slog.Int("short", short))
			left = 0
		}
		if err := tx.Model(&domain.OrderItem{}).Where("id = ?", it.ID).Update("stock_short", short).Error; err != nil {
			return err
		}
		if err := tx.Model(&domain.Product{}).Where("id = ?", p.ID).Update("stock", left).Error; err != nil {
			return err
		}
	}
	return nil
}
