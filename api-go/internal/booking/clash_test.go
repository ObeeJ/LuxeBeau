package booking

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"luxebeau/internal/domain"
	"luxebeau/internal/schedule"
)

func allWeek(start, end string) domain.WeeklyHours {
	h := everyDay()
	for i := range h {
		h[i].Start, h[i].End = start, end
	}
	return h
}

// Moving opening hours by half an hour must not let a second client be booked
// across an appointment that already exists.
func TestBookService_NeverOverlapsAnExistingAppointment(t *testing.T) {
	db, svc := newTestService(t, "overlap")
	ctx := context.Background()
	a := seedArtisan(t, db, "overlap@luxe.com", domain.ServiceStudio, true)
	if _, err := svc.BookService(ctx, seedBuyer(db, "first"), a.ID, "Trim", tomorrow(), "10:00", domain.ServiceStudio, ""); err != nil {
		t.Fatal(err)
	}
	if err := NewStudio(db, slog.New(slog.NewTextHandler(io.Discard, nil))).SetSchedule(ctx, a.UserID, ScheduleInput{WeeklyHours: allWeek("09:30", "17:30"), SlotMinutes: 60}); err != nil {
		t.Fatal(err)
	}
	second := seedBuyer(db, "second")
	for _, at := range []string{"09:30", "10:30"} { // 10:00-11:00 is taken
		if _, err := svc.BookService(ctx, second, a.ID, "Trim", tomorrow(), at, domain.ServiceStudio, ""); !errors.Is(err, ErrSlotTaken) {
			t.Errorf("%s: got %v, want the time refused", at, err)
		}
	}
	db.First(&a, a.ID)
	days, err := schedule.Availability(ctx, db, &a, 60, 2)
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range days {
		if d.Date == tomorrow().Format("2006-01-02") && (strings.Contains(strings.Join(d.Times, " "), "09:30") || strings.Contains(strings.Join(d.Times, " "), "10:30")) {
			t.Errorf("clashing times are still offered: %v", d.Times)
		}
	}
	if _, err := svc.BookService(ctx, second, a.ID, "Trim", tomorrow(), "11:30", domain.ServiceStudio, ""); err != nil {
		t.Errorf("11:30 is free: %v", err)
	}
}

// A cancelled appointment gives its time back only if the artisan still works then.
func TestCancel_ReopensATimeOnlyInsideCurrentHours(t *testing.T) {
	off := []string{tomorrow().Format("2006-01-02")}
	for name, c := range map[string]struct {
		in   ScheduleInput
		want int64
	}{
		"still open":  {ScheduleInput{WeeklyHours: everyDay(), SlotMinutes: 60}, 1},
		"now day off": {ScheduleInput{WeeklyHours: everyDay(), SlotMinutes: 60, DaysOff: off}, 0},
		"hours moved": {ScheduleInput{WeeklyHours: allWeek("13:00", "18:00"), SlotMinutes: 60}, 0},
	} {
		t.Run(name, func(t *testing.T) {
			db, svc := newTestService(t, "reopen_"+strings.ReplaceAll(name, " ", "_"))
			ctx := context.Background()
			a := seedArtisan(t, db, "reopen@luxe.com", domain.ServiceStudio, true)
			buyer := seedBuyer(db, "client")
			b, err := svc.BookService(ctx, buyer, a.ID, "Trim", tomorrow(), "10:00", domain.ServiceStudio, "")
			if err != nil {
				t.Fatal(err)
			}
			if err := NewStudio(db, slog.New(slog.NewTextHandler(io.Discard, nil))).SetSchedule(ctx, a.UserID, c.in); err != nil {
				t.Fatal(err)
			}
			if _, err := svc.CancelBooking(ctx, b.ID, buyer, false, ""); err != nil {
				t.Fatal(err)
			}
			var open int64
			db.Model(&domain.BookingSlot{}).Where("artisan_id = ? AND slot_date = ? AND slot_time = ? AND reserved = ?", a.ID, tomorrow(), "10:00", false).Count(&open)
			if open != c.want {
				t.Fatalf("open 10:00 slots = %d, want %d", open, c.want)
			}
		})
	}
}

// Booking yourself would raise your own "jobs completed" count.
func TestBookService_NotWithYourself(t *testing.T) {
	db, svc := newTestService(t, "ownself")
	a := seedArtisan(t, db, "self@luxe.com", domain.ServiceStudio, true)
	if _, err := svc.BookService(context.Background(), a.UserID, a.ID, "Trim", tomorrow(), "10:00", domain.ServiceStudio, ""); !errors.Is(err, ErrOwnService) {
		t.Fatalf("got %v, want ErrOwnService", err)
	}
}

// Each side of a booking sees the other's name, never their account details.
func TestBookingAnswers_HidePrivateDetails(t *testing.T) {
	db, svc := newTestService(t, "private")
	ctx := context.Background()
	a := seedArtisan(t, db, "secret-artisan@luxe.com", domain.ServiceStudio, true)
	buyer := seedBuyer(db, "secret-client")
	db.Model(&domain.User{}).Where("1 = 1").Updates(map[string]any{"phone": "08031234567", "cac_number": "RC999"})
	b, err := svc.BookService(ctx, buyer, a.ID, "Trim", tomorrow(), "10:00", domain.ServiceStudio, "")
	if err != nil {
		t.Fatal(err)
	}

	gin.SetMode(gin.TestMode)
	h := NewBookingHandler(svc, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	r := gin.New()
	r.POST("/b/:id", func(c *gin.Context) { c.Set("userID", buyer) }, h.CancelBooking)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/b/"+b.ID, nil))

	list, err := NewGormBookingRepository(db).ListBookingsByArtisan(ctx, a.ID, nil)
	if err != nil {
		t.Fatal(err)
	}
	listed, _ := json.Marshal(list)
	for what, body := range map[string]string{"cancel": w.Body.String(), "artisan's list": string(listed)} {
		if !strings.Contains(body, b.ID) || !strings.Contains(body, "secret-client") && !strings.Contains(body, "Artisan ") {
			t.Errorf("%s: answer is missing the booking or the name: %s", what, body)
		}
		for _, secret := range []string{`"email":"s`, "08031234567", "RC999"} {
			if strings.Contains(body, secret) {
				t.Errorf("%s: answer contains private detail %q", what, secret)
			}
		}
	}
}
