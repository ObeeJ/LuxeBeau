package escrow

import (
	"gorm.io/gorm"

	"luxebeau/internal/domain"
)

// restockUnshipped puts goods back on sale when a seller's part of an order is
// refunded before it was sent. Goods already on their way are left to the
// seller, who knows whether and in what condition they came back.
func restockUnshipped(tx *gorm.DB, e *domain.Escrow) error {
	if e.Reference == "" {
		return nil
	}
	var items []domain.OrderItem
	if err := tx.Model(&domain.OrderItem{}).Select("order_items.*").
		Joins("JOIN products ON products.id = order_items.product_id").
		Where("order_items.order_id = ? AND products.seller_id = ? AND order_items.fulfillment_status IN ?",
			e.Reference, e.PayeeID, []string{"pending", "processing"}).
		Order("order_items.product_id").Find(&items).Error; err != nil {
		return err
	}
	for _, it := range items {
		if err := tx.Model(&domain.Product{}).Where("id = ?", it.ProductID).
			Update("stock", gorm.Expr("stock + ?", it.Qty-it.StockShort)).Error; err != nil {
			return err
		}
	}
	return nil
}
