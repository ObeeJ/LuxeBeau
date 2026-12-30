package escrow

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/gin-gonic/gin"

	"luxebeau/internal/domain"
	"luxebeau/internal/mail"
	"luxebeau/internal/response"
)

type Handler struct {
	service *Service
	mailer  *mail.Mailer
	logger  *slog.Logger
}

// WithMailer lets buyers be told when their confirmation window starts.
func (h *Handler) WithMailer(m *mail.Mailer) *Handler {
	h.mailer = m
	return h
}

// forViewer hides what the seller typed about the buyer (phone, name, private
// note) from everyone but the seller and admins: whoever opens a trust link may
// not be the person the seller meant.
func forViewer(c *gin.Context, e *domain.Escrow) *domain.Escrow {
	uid, role := actor(c)
	if e == nil || e.PayeeID == uid || role == "admin" {
		return e
	}
	v := *e
	v.BuyerPhone, v.BuyerName, v.Note = "", "", ""
	return &v
}

func NewHandler(service *Service, logger *slog.Logger) *Handler {
	return &Handler{service: service, logger: logger}
}

func actor(c *gin.Context) (id, role string) {
	v, _ := c.Get("userID")
	id, _ = v.(string)
	r, _ := c.Get("userRole")
	role, _ = r.(string)
	return id, role
}

type createRequest struct {
	Title        string `json:"title" binding:"required,max=200"`
	Amount       int64  `json:"amount" binding:"required,min=1,max=10000000000"` // kobo
	BuyerPhone   string `json:"buyer_phone" binding:"required,max=20"`
	BuyerName    string `json:"buyer_name" binding:"max=120"`
	DeliveryCity string `json:"delivery_city" binding:"max=80"`
	Note         string `json:"note" binding:"max=2000"`
}

// Create makes an escrow link: the signed-in seller/artisan is the payee, the
// buyer is off-platform (reachable by phone / WhatsApp). This is the B2B2C flow.
func (h *Handler) Create(c *gin.Context) {
	var req createRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Enter what you are selling, the amount and the buyer's phone number.")
		return
	}
	uid, _ := actor(c)
	e, err := h.service.CreateLink(c.Request.Context(), CreateInput{
		BuyerPhone:   req.BuyerPhone,
		BuyerName:    req.BuyerName,
		PayeeID:      uid,
		Title:        req.Title,
		Amount:       req.Amount,
		DeliveryCity: req.DeliveryCity,
		Note:         req.Note,
	})
	if errors.Is(err, ErrSellerInactive) {
		response.Forbidden(c, "You can create payment links once your account is approved.")
		return
	}
	if err != nil {
		h.logger.Error("create trust link failed", slog.Any("error", err))
		response.InternalError(c, "We couldn't create this link. Please try again.")
		return
	}
	response.Created(c, gin.H{"escrow": e})
}

// linkError answers with a trust link problem the buyer can act on; anything
// else is logged and reported generically.
func (h *Handler) linkError(c *gin.Context, what string, err error) {
	switch {
	case errors.Is(err, ErrLinkNotFound):
		response.NotFound(c, err.Error())
	case errors.Is(err, ErrLinkClosed), errors.Is(err, ErrLinkTaken), errors.Is(err, ErrLinkOwn),
		errors.Is(err, ErrSellerInactive), errors.Is(err, ErrNotDeliverable):
		response.Conflict(c, err.Error())
	default:
		h.logger.Error(what+" failed", slog.Any("error", err))
		response.InternalError(c, "Something went wrong. Please try again.")
	}
}

// PublicLink: GET /trust-links/:id. What the buyer sees before signing in.
func (h *Handler) PublicLink(c *gin.Context) {
	l, err := h.service.PublicLink(c.Request.Context(), c.Param("id"))
	if err != nil {
		h.linkError(c, "read trust link", err)
		return
	}
	response.OK(c, gin.H{"link": l})
}

// ClaimLink: POST /escrows/:id/claim. Ties the link to the buyer about to pay.
func (h *Handler) ClaimLink(c *gin.Context) {
	uid, _ := actor(c)
	e, err := h.service.ClaimLink(c.Request.Context(), c.Param("id"), uid)
	if err != nil {
		h.linkError(c, "claim trust link", err)
		return
	}
	response.OK(c, gin.H{"escrow": forViewer(c, e)})
}

// VerifyLink: POST /escrows/:id/verify. Checks a card payment with Paystack.
func (h *Handler) VerifyLink(c *gin.Context) {
	var req struct {
		Reference string `json:"reference" binding:"required,max=60"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "We need the payment reference to check it.")
		return
	}
	uid, _ := actor(c)
	e, err := h.service.VerifyLinkPayment(c.Request.Context(), c.Param("id"), uid, req.Reference)
	if errors.Is(err, ErrLinkNotFound) {
		h.linkError(c, "verify trust link", err)
		return
	}
	if err != nil {
		h.logger.Warn("trust link payment not confirmed", slog.String("escrow", c.Param("id")), slog.Any("error", err))
		response.BadRequest(c, "We couldn't confirm this payment yet. If you were charged, this page will update by itself within a few minutes.")
		return
	}
	response.OK(c, gin.H{"escrow": forViewer(c, e)})
}

// MarkDelivered: POST /escrows/:id/delivered. The seller says the goods arrived.
func (h *Handler) MarkDelivered(c *gin.Context) {
	uid, _ := actor(c)
	e, err := h.service.MarkDelivered(c.Request.Context(), c.Param("id"), uid)
	if err != nil {
		h.linkError(c, "mark trust link delivered", err)
		return
	}
	if h.mailer != nil && e.ReleaseEligibleAt != nil {
		var buyer domain.User
		if err := h.service.repo.DB().WithContext(c.Request.Context()).Select("id", "name", "email").First(&buyer, "id = ?", e.BuyerID).Error; err != nil {
			h.logger.Error("could not tell the buyer their link was delivered", slog.String("escrow", e.ID), slog.Any("error", err))
		} else {
			by := e.ReleaseEligibleAt.In(time.FixedZone("WAT", 3600)).Format("Monday 2 January, 3:04 PM")
			title := e.Title
			h.mailer.Go("link_delivered", func(ctx context.Context) error {
				return h.mailer.LinkDelivered(ctx, buyer.Email, buyer.Name, title, by)
			})
		}
	}
	response.OK(c, gin.H{"escrow": forViewer(c, e)})
}

// List returns the signed-in user's escrows (as buyer and as payee).
func (h *Handler) List(c *gin.Context) {
	uid, _ := actor(c)
	asBuyer, err := h.service.List(c.Request.Context(), Filter{BuyerID: uid})
	if err != nil {
		response.InternalError(c, "Failed to fetch escrows")
		return
	}
	asPayee, err := h.service.List(c.Request.Context(), Filter{PayeeID: uid})
	if err != nil {
		response.InternalError(c, "Failed to fetch escrows")
		return
	}
	for i := range asBuyer {
		asBuyer[i] = *forViewer(c, &asBuyer[i])
	}
	response.OK(c, gin.H{"buying": asBuyer, "selling": asPayee})
}

func (h *Handler) Get(c *gin.Context) {
	e, err := h.service.Get(c.Request.Context(), c.Param("id"))
	if err != nil || e == nil {
		response.NotFound(c, "Escrow not found")
		return
	}
	// Only the buyer, the payee, or an admin may view an escrow. Return 404
	// (not 403) so the endpoint can't be used as an existence oracle.
	uid, role := actor(c)
	if role != "admin" && e.BuyerID != uid && e.PayeeID != uid {
		response.NotFound(c, "Escrow not found")
		return
	}
	response.OK(c, gin.H{"escrow": forViewer(c, e)})
}

func (h *Handler) Fund(c *gin.Context) {
	uid, _ := actor(c)
	e, err := h.service.Get(c.Request.Context(), c.Param("id"))
	if err != nil || e == nil {
		response.NotFound(c, "Escrow not found")
		return
	}
	// Funding spends the buyer's wallet, so not even an admin may do it for them.
	if e.BuyerID != uid {
		response.Fail(c, 403, "FORBIDDEN", "Only the buyer can fund this escrow.")
		return
	}
	funded, err := h.service.Fund(c.Request.Context(), e.ID)
	if err != nil {
		response.Conflict(c, err.Error())
		return
	}
	response.OK(c, gin.H{"escrow": forViewer(c, funded)})
}

// Release: the buyer confirms delivery/completion and frees the funds.
func (h *Handler) Release(c *gin.Context) {
	uid, role := actor(c)
	released, err := h.service.Release(c.Request.Context(), c.Param("id"), uid, role == "admin")
	if err != nil {
		response.Conflict(c, err.Error())
		return
	}
	response.OK(c, gin.H{"escrow": forViewer(c, released)})
}

func (h *Handler) Refund(c *gin.Context) {
	uid, role := actor(c)
	refunded, err := h.service.Refund(c.Request.Context(), c.Param("id"), uid, role == "admin")
	if err != nil {
		response.Conflict(c, err.Error())
		return
	}
	response.OK(c, gin.H{"escrow": forViewer(c, refunded)})
}

type disputeRequest struct {
	Reason string `json:"reason" binding:"required,max=1000"`
}

func (h *Handler) Dispute(c *gin.Context) {
	var req disputeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "A reason is required to open a dispute.")
		return
	}
	uid, _ := actor(c)
	e, err := h.service.Dispute(c.Request.Context(), c.Param("id"), uid, req.Reason)
	if err != nil {
		response.Conflict(c, err.Error())
		return
	}
	response.OK(c, gin.H{"escrow": forViewer(c, e)})
}

// ── Admin oversight ──

func (h *Handler) AdminList(c *gin.Context) {
	page := response.PageFrom(c)
	list, err := h.service.List(c.Request.Context(), Filter{State: c.Query("state"), Kind: c.Query("kind"), Page: page})
	if err != nil {
		response.InternalError(c, "Failed to fetch escrows")
		return
	}
	response.List(c, "escrows", list, page)
}

type resolveRequest struct {
	Decision string `json:"decision" binding:"required,oneof=release refund"`
}

func (h *Handler) AdminResolve(c *gin.Context) {
	var req resolveRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Decision must be 'release' or 'refund'.")
		return
	}
	uid, _ := actor(c)
	e, err := h.service.Resolve(c.Request.Context(), c.Param("id"), uid, req.Decision)
	if err != nil {
		response.Conflict(c, err.Error())
		return
	}
	response.OK(c, gin.H{"escrow": forViewer(c, e)})
}
