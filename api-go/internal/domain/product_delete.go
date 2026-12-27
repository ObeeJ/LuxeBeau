package domain

import (
	"context"
	"errors"

	"gorm.io/gorm"
)

// ErrProductHasOrders means a product cannot be deleted because orders, their
// refunds and the seller's payout all still refer to it.
var ErrProductHasOrders = errors.New("product has orders")

// DeleteProduct removes a product nobody has ordered.
func DeleteProduct(ctx context.Context, db *gorm.DB, id uint) error {
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var n int64
		if err := tx.Model(&OrderItem{}).Where("product_id = ?", id).Count(&n).Error; err != nil {
			return err
		}
		if n > 0 {
			return ErrProductHasOrders
		}
		return tx.Delete(&Product{}, id).Error
	})
}
