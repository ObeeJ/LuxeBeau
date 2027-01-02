package booking

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"luxebeau/internal/domain"
	"luxebeau/internal/mail"
	"luxebeau/internal/media"
	"luxebeau/internal/response"
	"luxebeau/internal/schedule"
)

type BookingHandler struct {
	service domain.BookingService
	mailer  *mail.Mailer
	images  *media.Images
	logger  *slog.Logger
}

func NewBookingHandler(service domain.BookingService, mailer *mail.Mailer, images *media.Images, logger *slog.Logger) *BookingHandler {
	return &BookingHandler{service: service, mailer: mailer, images: images, logger: logger}
}

type CreateBookingRequest struct {
	ArtisanID   uint   `json:"artisan_id" binding:"required"`
	ServiceName string `json:"service_name" binding:"required,max=255"`
	Date        string `json:"date" binding:"required"`
	SlotTime    string `json:"slot_time" binding:"required,max=10"`
	ServiceType string `json:"service_type" binding:"required,oneof=home studio"`
	Address     string `json:"address" binding:"max=500"`
}

func naira(kobo int64) string {
	n := kobo / 100
	s := strconv.FormatInt(n, 10)
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "," + s[i:]
	}
	return "₦" + s
}

// policyText states the cancellation terms in words for emails and screens.
func policyText(b *domain.Booking) string {
	if b.PolicyHours <= 0 {
		return "Free to cancel any time before the appointment"
	}
	start, err := schedule.StartAt(b.BookingDate, b.BookingTime)
	if err != nil {
		return ""
	}
	until := start.Add(-time.Duration(b.PolicyHours) * time.Hour)
	return fmt.Sprintf("Free to cancel until %s. After that it counts as a late cancellation", until.Format("Mon 2 Jan, 3:04 PM"))
}

func bookingEmail(b *domain.Booking, artisan *domain.Artisan, clientName string) mail.BookingEmail {
	where := artisan.Studio
	if artisan.Area != "" {
		where += ", " + artisan.Area
	}
	if b.ServiceType == domain.ServiceHome {
		where = "Home visit: " + b.Address
	}
	return mail.BookingEmail{
		BookingID: b.ID,
		Service:   b.ServiceName,
		Artisan:   artisan.User.Name,
		Client:    clientName,
		When:      fmt.Sprintf("%s at %s", b.BookingDate.Format("Mon 2 Jan 2006"), b.BookingTime),
		Where:     where,
		Price:     "from " + naira(b.Amount),
		Policy:    policyText(b),
	}
}

func (h *BookingHandler) CreateBooking(c *gin.Context) {
	var req CreateBookingRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Choose a service, a day, a time and where you'd like the appointment.")
		return
	}
	date, err := time.Parse("2006-01-02", req.Date)
	if err != nil {
		response.BadRequest(c, "Invalid date format. Use YYYY-MM-DD")
		return
	}

	user, _ := c.Get("user")
	buyer, _ := user.(*domain.User)
	if buyer == nil {
		response.Unauthorized(c, "Please sign in.")
		return
	}

	b, err := h.service.BookService(c.Request.Context(), buyer.ID, req.ArtisanID, req.ServiceName, date, req.SlotTime, req.ServiceType, req.Address)
	switch {
	case errors.Is(err, ErrSlotTaken):
		response.Conflict(c, "That time was just taken. Please pick another slot.")
		return
	case errors.Is(err, ErrOwnService):
		response.BadRequest(c, "You can't book your own services.")
		return
	case errors.Is(err, ErrVisitUnavailable):
		response.BadRequest(c, "This artisan doesn't offer that type of appointment.")
		return
	case errors.Is(err, ErrAddressRequired):
		response.BadRequest(c, "Enter the address for your home appointment.")
		return
	case errors.Is(err, ErrArtisanNotFound):
		response.NotFound(c, "Artisan not found")
		return
	case errors.Is(err, ErrServiceNotFound):
		response.BadRequest(c, "Choose one of this artisan's services.")
		return
	case errors.Is(err, ErrDateInPast):
		response.BadRequest(c, "Choose a date from today onwards.")
		return
	case err != nil:
		response.InternalError(c, "We couldn't reserve that slot. Please try again.")
		return
	}

	if h.mailer != nil {
		artisan, aerr := h.service.GetArtisanProfile(c.Request.Context(), req.ArtisanID)
		account, uerr := h.service.ArtisanUser(c.Request.Context(), req.ArtisanID)
		if aerr == nil && uerr == nil {
			artisan.User = *account
			info := bookingEmail(b, artisan, buyer.Name)
			to, name := buyer.Email, buyer.Name
			h.mailer.Go("booking_requested", func(ctx context.Context) error { return h.mailer.BookingRequested(ctx, to, name, info) })
			if artisan.User.Email != "" {
				aTo, aName := artisan.User.Email, artisan.User.Name
				h.mailer.Go("booking_new", func(ctx context.Context) error { return h.mailer.NewBookingForArtisan(ctx, aTo, aName, info) })
			}
		}
	}

	response.Created(c, gin.H{"booking": b})
}

func (h *BookingHandler) ListMyBookings(c *gin.Context) {
	userID, _ := c.Get("userID")
	page := response.PageFrom(c)
	bookings, err := h.service.ListMyBookings(c.Request.Context(), userID.(string), c.Query("as") == "client", page)
	if err != nil {
		response.InternalError(c, "Failed to fetch bookings")
		return
	}
	response.List(c, "bookings", bookings, page)
}

func (h *BookingHandler) ListArtisans(c *gin.Context) {
	specialty := c.Query("specialty")
	location := c.Query("location")

	artisans, err := h.service.ListArtisans(c.Request.Context(), specialty, location)
	if err != nil {
		response.InternalError(c, "Failed to fetch artisans")
		return
	}

	c.Header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600")
	response.OK(c, gin.H{"artisans": artisans})
}

func (h *BookingHandler) GetArtisanProfile(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 32)
	if err != nil {
		response.BadRequest(c, "Invalid artisan ID")
		return
	}

	artisan, err := h.service.GetArtisanProfile(c.Request.Context(), uint(id))
	if err != nil {
		response.NotFound(c, "Artisan not found")
		return
	}

	c.Header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600")
	response.OK(c, gin.H{"artisan": artisan})
}

// Availability: GET /artisans/:id/availability?service=&days=
func (h *BookingHandler) Availability(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 32)
	if err != nil {
		response.BadRequest(c, "Invalid artisan ID")
		return
	}
	service := c.Query("service")
	if service == "" || len(service) > 80 {
		response.BadRequest(c, "Choose a service.")
		return
	}
	days, _ := strconv.Atoi(c.DefaultQuery("days", "14"))
	if days < 1 || days > 42 {
		days = 14
	}
	out, err := h.service.Availability(c.Request.Context(), uint(id), service, days)
	switch {
	case errors.Is(err, ErrArtisanNotFound):
		response.NotFound(c, "Artisan not found")
		return
	case errors.Is(err, ErrServiceNotFound):
		response.NotFound(c, "Service not found")
		return
	case err != nil:
		h.logger.Error("availability failed", slog.Any("error", err))
		response.InternalError(c, "We couldn't load availability. Please try again.")
		return
	}
	response.OK(c, gin.H{"days": out})
}

// ConfirmBooking: only the booked artisan (or an admin) may confirm.
func (h *BookingHandler) ConfirmBooking(c *gin.Context) {
	actorID := c.GetString("userID")
	isAdmin := c.GetString("userRole") == "admin"
	b, err := h.service.ConfirmBooking(c.Request.Context(), c.Param("id"), actorID, isAdmin)
	switch {
	case errors.Is(err, ErrBookingNotFound), errors.Is(err, ErrNotYourBooking):
		response.NotFound(c, "Booking not found")
		return
	case errors.Is(err, ErrNotPending):
		response.Conflict(c, "This request was already answered, cancelled or has expired.")
		return
	case err != nil:
		h.logger.Error("confirm booking failed", slog.Any("error", err))
		response.InternalError(c, "Failed to confirm booking")
		return
	}
	if h.mailer != nil && b.Buyer.Email != "" {
		info := bookingEmail(b, &b.Artisan, b.Buyer.Name)
		to, name := b.Buyer.Email, b.Buyer.Name
		h.mailer.Go("booking_confirmed", func(ctx context.Context) error { return h.mailer.BookingConfirmed(ctx, to, name, info) })
	}
	response.OK(c, gin.H{"message": "Booking confirmed"})
}

type OnboardArtisanRequest struct {
	Specialty   string `json:"specialty" binding:"required,max=100"`
	Craft       string `json:"craft" binding:"required,max=100"`
	Studio      string `json:"studio" binding:"required,max=150"`
	PriceFrom   int64  `json:"price_from" binding:"required,gt=0,lt=100000000"`
	Location    string `json:"location" binding:"required,max=150"`
	City        string `json:"city" binding:"required,max=80"`
	Area        string `json:"area" binding:"required,max=120"`
	Bio         string `json:"bio" binding:"max=2000"`
	ServiceMode string `json:"service_mode" binding:"required,oneof=studio home both"`
	ImageURL    string `json:"image_url" binding:"max=500"`
}

type OnboardSellerRequest struct {
	CACNumber string `json:"cac_number" binding:"required,max=30"`
}

func (h *BookingHandler) OnboardArtisan(c *gin.Context) {
	var req OnboardArtisanRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Please complete every required field.")
		return
	}
	if !h.images.ValidURL(req.ImageURL) {
		response.BadRequest(c, "Upload your photo through LuxeBeau.")
		return
	}

	userID, _ := c.Get("userID")

	artisan := domain.Artisan{
		Specialty:   req.Specialty,
		Craft:       req.Craft,
		Studio:      req.Studio,
		PriceFrom:   req.PriceFrom * 100, // Convert to Kobo
		Location:    req.Location,
		City:        req.City,
		Area:        req.Area,
		Bio:         req.Bio,
		ServiceMode: req.ServiceMode,
		ImageURL:    req.ImageURL,
	}

	profile, err := h.service.OnboardArtisan(c.Request.Context(), userID.(string), &artisan)
	if errors.Is(err, ErrRoleChangeNotAllowed) {
		response.Forbidden(c, "Admin accounts can't become partners.")
		return
	}
	if errors.Is(err, ErrOpenWork) {
		response.Conflict(c, "Finish your open orders and bookings first, then switch.")
		return
	}
	if err != nil {
		h.logger.Error("onboard artisan failed", slog.Any("error", err))
		response.InternalError(c, "We couldn't save your profile. Please try again.")
		return
	}

	response.OK(c, gin.H{
		"message": "Artisan onboarded successfully",
		"profile": profile,
	})
}

func (h *BookingHandler) OnboardSeller(c *gin.Context) {
	var req OnboardSellerRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Enter your CAC registration number.")
		return
	}

	userID, _ := c.Get("userID")

	err := h.service.OnboardSeller(c.Request.Context(), userID.(string), req.CACNumber)
	if errors.Is(err, ErrRoleChangeNotAllowed) {
		response.Forbidden(c, "Admin accounts can't become partners.")
		return
	}
	if errors.Is(err, ErrOpenWork) {
		response.Conflict(c, "Finish your open orders and bookings first, then switch.")
		return
	}
	if err != nil {
		h.logger.Error("onboard seller failed", slog.Any("error", err))
		response.InternalError(c, "We couldn't save your registration. Please try again.")
		return
	}

	response.OK(c, gin.H{
		"message": "Seller onboarded successfully",
	})
}

func (h *BookingHandler) GetMyArtisanProfile(c *gin.Context) {
	userID, _ := c.Get("userID")
	artisan, err := h.service.GetArtisanByUserID(c.Request.Context(), userID.(string))
	if err != nil {
		response.InternalError(c, "Failed to fetch artisan profile")
		return
	}
	if artisan == nil {
		response.NotFound(c, "Artisan profile not found")
		return
	}
	response.OK(c, gin.H{"artisan": artisan})
}

type cancelRequest struct {
	Reason string `json:"reason" binding:"max=300"`
}

// CancelBooking: the client, the booked artisan or an admin cancels a pending
// or confirmed booking before it starts. The other side is emailed.
func (h *BookingHandler) CancelBooking(c *gin.Context) {
	var req cancelRequest
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&req); err != nil {
			response.BadRequest(c, "Keep the reason under 300 characters.")
			return
		}
	}
	actorID := c.GetString("userID")
	b, err := h.service.CancelBooking(c.Request.Context(), c.Param("id"), actorID, c.GetString("userRole") == "admin", req.Reason)
	switch {
	case errors.Is(err, ErrBookingNotFound):
		response.NotFound(c, "Booking not found")
		return
	case errors.Is(err, ErrAlreadyStarted):
		response.Conflict(c, "This appointment has already started, so it can't be cancelled.")
		return
	case errors.Is(err, ErrNotCancellable):
		response.Conflict(c, "This booking was already cancelled or finished.")
		return
	case err != nil:
		h.logger.Error("cancel booking failed", slog.Any("error", err))
		response.InternalError(c, "We couldn't cancel this booking. Please try again.")
		return
	}
	h.notifyCancelled(b, mail.CancelEmail{By: b.CancelledBy, Reason: b.CancelReason, Late: b.LateCancel})
	response.OK(c, gin.H{"booking": withoutAccounts(b)})
}

// withoutAccounts trims both people on a booking to what each may see of the
// other. Use it after the emails are queued: they need the full accounts.
func withoutAccounts(b *domain.Booking) *domain.Booking {
	out := *b
	trim := func(u domain.User) domain.User { return domain.User{ID: u.ID, Name: u.Name, Verified: u.Verified} }
	out.Buyer, out.Artisan.User = trim(b.Buyer), trim(b.Artisan.User)
	return &out
}

// notifyCancelled emails whoever didn't cancel, plus a receipt to the client
// when they were the one who did.
func (h *BookingHandler) notifyCancelled(b *domain.Booking, c mail.CancelEmail) {
	if h.mailer == nil {
		return
	}
	info := bookingEmail(b, &b.Artisan, b.Buyer.Name)
	if b.Buyer.Email != "" {
		to, name := b.Buyer.Email, b.Buyer.Name
		h.mailer.Go("booking_cancelled_client", func(ctx context.Context) error {
			return h.mailer.BookingCancelledForClient(ctx, to, name, info, c)
		})
	}
	if c.By != "artisan" && b.Artisan.User.Email != "" {
		to, name := b.Artisan.User.Email, b.Artisan.User.Name
		h.mailer.Go("booking_cancelled_artisan", func(ctx context.Context) error {
			return h.mailer.BookingCancelledForArtisan(ctx, to, name, info, c)
		})
	}
}

func (h *BookingHandler) closeBooking(c *gin.Context, finish func(ctx context.Context, id, actor string, admin bool) (*domain.Booking, error), done string) {
	b, err := finish(c.Request.Context(), c.Param("id"), c.GetString("userID"), c.GetString("userRole") == "admin")
	switch {
	case errors.Is(err, ErrBookingNotFound):
		response.NotFound(c, "Booking not found")
		return
	case errors.Is(err, ErrNotConfirmed):
		response.Conflict(c, "Only a confirmed booking can be marked "+done+".")
		return
	case errors.Is(err, ErrNotStartedYet):
		response.Conflict(c, "You can do this once the appointment time has passed.")
		return
	case err != nil:
		h.logger.Error("close booking failed", slog.Any("error", err))
		response.InternalError(c, "We couldn't update this booking. Please try again.")
		return
	}
	response.OK(c, gin.H{"booking": withoutAccounts(b)})
}

// CompleteBooking: the artisan marks a finished appointment as completed.
func (h *BookingHandler) CompleteBooking(c *gin.Context) {
	h.closeBooking(c, h.service.CompleteBooking, "completed")
}

// MarkNoShow: the artisan records that the client didn't turn up. It counts
// against the client's record for 90 days.
func (h *BookingHandler) MarkNoShow(c *gin.Context) {
	h.closeBooking(c, h.service.MarkNoShow, "a no-show")
}
