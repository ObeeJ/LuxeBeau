package booking

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	"luxebeau/internal/domain"
)

// An old request still waiting for an answer must be on the first page, however
// many newer bookings are already finished.
func TestListMyBookings_WhatNeedsAttentionIsOnTheFirstPage(t *testing.T) {
	db, _ := newTestService(t, "openfirst")
	svc := NewBookingService(NewGormBookingRepository(db), db, slog.New(slog.NewTextHandler(io.Discard, nil)))
	a := seedArtisan(t, db, "openfirst@luxe.com", domain.ServiceBoth, true)
	buyer := seedBuyer(db, "ada")
	now := time.Now()
	waiting := insertBooking(t, db, a, buyer, domain.BookingPending, now.Add(48*time.Hour), 24)
	db.Model(&domain.Booking{}).Where("id = ?", waiting.ID).Update("created_at", now.Add(-90*24*time.Hour))
	for range 5 {
		insertBooking(t, db, a, buyer, domain.BookingCompleted, now.Add(-48*time.Hour), 24)
	}
	for _, asClient := range []bool{false, true} {
		who := a.UserID
		if asClient {
			who = buyer
		}
		page := &domain.Page{Number: 1, Size: 2}
		list, err := svc.ListMyBookings(context.Background(), who, asClient, page)
		if err != nil {
			t.Fatal(err)
		}
		if len(list) != 2 || page.Total != 6 || list[0].ID != waiting.ID {
			t.Fatalf("asClient=%v: %d rows of %d, waiting request first = %v; want 2 of 6 with it first", asClient, len(list), page.Total, len(list) > 0 && list[0].ID == waiting.ID)
		}
	}
}
