package domain

import "gorm.io/gorm"

const (
	// MaxPageSize is the most rows one page may carry.
	MaxPageSize = 100
	// maxUnpaged is the most rows a list sends to a caller that asks for no page.
	maxUnpaged = 1000
)

// Page asks for one part of a long list. Find fills in Total, the number of rows
// in the whole list, so a screen can show a true count and offer the rest.
type Page struct {
	Number int // from 1
	Size   int
	Total  int64
}

// Find runs a list query for this page. order must end in a unique column, or
// rows with equal values could repeat on one page and be missing from the next.
// A nil page returns the first maxUnpaged rows.
func (p *Page) Find(q *gorm.DB, order string, dest any) error {
	if p == nil {
		return q.Order(order).Limit(maxUnpaged).Find(dest).Error
	}
	q = q.Session(&gorm.Session{})
	if err := q.Model(dest).Count(&p.Total).Error; err != nil {
		return err
	}
	return q.Order(order).Limit(p.Size).Offset((p.Number - 1) * p.Size).Find(dest).Error
}
