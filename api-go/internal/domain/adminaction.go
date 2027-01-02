package domain

import "time"

// AdminAction records who changed what from the admin area, so a suspended
// account, a removed product or a refund can always be traced to a person.
// Rows are only ever added.
type AdminAction struct {
	ID        uint      `gorm:"primaryKey"`
	AdminID   string    `gorm:"type:uuid;not null;index"`
	Method    string    `gorm:"type:varchar(10);not null"`
	Path      string    `gorm:"type:varchar(255);not null;index"` // the real address, so it names the record
	Details   string    `gorm:"type:text"`                        // what was sent to /admin, e.g. {"status":"suspended"}
	RequestID string    `gorm:"type:varchar(64)"`
	CreatedAt time.Time `gorm:"index"`
}
