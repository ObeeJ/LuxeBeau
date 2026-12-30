package admin

import (
	"context"
	"errors"
	"log/slog"
	"strconv"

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

func NewHandler(service *Service, mailer *mail.Mailer, logger *slog.Logger) *Handler {
	return &Handler{service: service, mailer: mailer, logger: logger}
}

// ListApplications: GET /admin/applications, partners awaiting approval.
func (h *Handler) ListApplications(c *gin.Context) {
	apps, err := h.service.ListApplications(c.Request.Context())
	if err != nil {
		h.logger.Error("list applications failed", slog.Any("error", err))
		response.InternalError(c, "Failed to fetch applications")
		return
	}
	response.OK(c, gin.H{"applications": apps})
}

func (h *Handler) ListUsers(c *gin.Context) {
	f := UserFilter{
		Role:         c.Query("role"),
		Jurisdiction: c.Query("jurisdiction"),
		Status:       c.Query("status"),
		Search:       c.Query("search"),
	}
	if v := c.Query("verified"); v != "" {
		b := v == "true"
		f.Verified = &b
	}
	page := response.PageFrom(c)
	users, err := h.service.ListUsers(c.Request.Context(), f, page)
	if err != nil {
		response.InternalError(c, "Failed to fetch users")
		return
	}
	response.List(c, "users", users, page)
}

func (h *Handler) GetUser(c *gin.Context) {
	user, err := h.service.GetUser(c.Request.Context(), c.Param("id"))
	if err != nil {
		response.InternalError(c, "Failed to fetch user")
		return
	}
	if user == nil {
		response.NotFound(c, "User not found")
		return
	}
	response.OK(c, gin.H{"user": user})
}

type updateUserRequest struct {
	Role         *string `json:"role" binding:"omitempty,oneof=buyer seller artisan"`
	Status       *string `json:"status" binding:"omitempty,oneof=active suspended"`
	Jurisdiction *string `json:"jurisdiction"`
	Verified     *bool   `json:"verified"`
	CACNumber    *string `json:"cac_number"`
	KYCStatus    *string `json:"kyc_status" binding:"omitempty,oneof=unverified pending verified failed"`
}

func (h *Handler) UpdateUser(c *gin.Context) {
	var req updateUserRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Invalid request: "+err.Error())
		return
	}
	if req.Role != nil && *req.Role != "buyer" && *req.Role != "seller" && *req.Role != "artisan" {
		response.BadRequest(c, "Role must be buyer, seller or artisan")
		return
	}
	actorID, _ := c.Get("userID")
	updated, err := h.service.UpdateUser(c.Request.Context(), actorID.(string), c.Param("id"), UserUpdate(req))
	if err != nil {
		response.Conflict(c, err.Error())
		return
	}
	response.OK(c, gin.H{"user": updated})
}

type verifyRequest struct {
	CACNumber string `json:"cac_number"`
}

func (h *Handler) VerifyUser(c *gin.Context) {
	var req verifyRequest
	_ = c.ShouldBindJSON(&req)
	before, _ := h.service.GetUser(c.Request.Context(), c.Param("id"))
	updated, err := h.service.VerifyUser(c.Request.Context(), c.Param("id"), req.CACNumber)
	if err != nil {
		response.Conflict(c, err.Error())
		return
	}
	// Tell a partner the first time they're approved.
	newlyApproved := before != nil && !before.Verified
	if h.mailer != nil && newlyApproved && (updated.Role == "seller" || updated.Role == "artisan") {
		to, name, role := updated.Email, updated.Name, updated.Role
		h.mailer.Go("partner_approved", func(ctx context.Context) error { return h.mailer.PartnerApproved(ctx, to, name, role) })
	}
	response.OK(c, gin.H{"user": updated})
}

func (h *Handler) DeleteUser(c *gin.Context) {
	actorID, _ := c.Get("userID")
	err := h.service.DeleteUser(c.Request.Context(), actorID.(string), c.Param("id"))
	switch {
	case errors.Is(err, ErrUserHasHistory):
		response.Conflict(c, "This account has money, orders or bookings, so it can't be deleted. Suspend it instead.")
		return
	case errors.Is(err, ErrNotAllowed):
		response.Conflict(c, "Administrator accounts can't be deleted here.")
		return
	case errors.Is(err, ErrUserNotFound):
		response.NotFound(c, "User not found")
		return
	case err != nil:
		h.logger.Error("delete user failed", slog.Any("error", err))
		response.InternalError(c, "We couldn't delete this account. Please try again.")
		return
	}
	response.OK(c, gin.H{"message": "User removed"})
}

func (h *Handler) ListProducts(c *gin.Context) {
	page := response.PageFrom(c)
	products, err := h.service.ListProducts(c.Request.Context(), c.Query("jurisdiction"), page)
	if err != nil {
		response.InternalError(c, "Failed to fetch products")
		return
	}
	response.List(c, "products", products, page)
}

func (h *Handler) ListOrders(c *gin.Context) {
	page := response.PageFrom(c)
	orders, err := h.service.ListOrders(c.Request.Context(), page)
	if err != nil {
		response.InternalError(c, "Failed to fetch orders")
		return
	}
	response.List(c, "orders", orders, page)
}

func (h *Handler) ListBookings(c *gin.Context) {
	page := response.PageFrom(c)
	bookings, err := h.service.ListBookings(c.Request.Context(), page)
	if err != nil {
		response.InternalError(c, "Failed to fetch bookings")
		return
	}
	response.List(c, "bookings", bookings, page)
}

func (h *Handler) DeleteProduct(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 32)
	if err != nil {
		response.BadRequest(c, "Invalid product ID")
		return
	}
	err = h.service.DeleteProduct(c.Request.Context(), uint(id))
	if errors.Is(err, domain.ErrProductHasOrders) {
		response.Conflict(c, "Customers have ordered this product, so it can't be deleted. Suspend the seller to take it off sale.")
		return
	}
	if err != nil {
		response.InternalError(c, "Failed to delete product")
		return
	}
	response.OK(c, gin.H{"message": "Product removed"})
}
