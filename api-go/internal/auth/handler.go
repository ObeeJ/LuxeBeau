package auth

import (
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"luxebeau/internal/domain"
	"luxebeau/internal/response"
)

const (
	AccessCookie  = "lb_at"
	RefreshCookie = "lb_rt"
	refreshPath   = "/api/v1/auth"
)

// CookieConfig controls session cookie attributes per environment.
type CookieConfig struct {
	Domain string // empty = host-only
	Secure bool
}

type AuthHandler struct {
	service *Service
	cookies CookieConfig
	logger  *slog.Logger
}

func NewAuthHandler(service *Service, cookies CookieConfig, logger *slog.Logger) *AuthHandler {
	return &AuthHandler{service: service, cookies: cookies, logger: logger}
}

// setCookie writes an HttpOnly, SameSite=Strict cookie. Tokens never appear
// in response bodies or JavaScript-readable storage.
func (h *AuthHandler) setCookie(c *gin.Context, name, value, path string, maxAge time.Duration) {
	http.SetCookie(c.Writer, &http.Cookie{
		Name:     name,
		Value:    value,
		Path:     path,
		Domain:   h.cookies.Domain,
		MaxAge:   int(maxAge.Seconds()),
		HttpOnly: true,
		Secure:   h.cookies.Secure,
		SameSite: http.SameSiteStrictMode,
	})
}

func (h *AuthHandler) writeSession(c *gin.Context, s Session) {
	h.setCookie(c, AccessCookie, s.AccessToken, "/", AccessTTL)
	h.setCookie(c, RefreshCookie, s.RefreshToken, refreshPath, RefreshTTL)
}

func (h *AuthHandler) clearSession(c *gin.Context) {
	h.setCookie(c, AccessCookie, "", "/", -time.Second)
	h.setCookie(c, RefreshCookie, "", refreshPath, -time.Second)
}

func (h *AuthHandler) signedIn(c *gin.Context, status int, user *domain.User) {
	session, err := h.service.StartSession(c.Request.Context(), user)
	if err != nil {
		h.logger.Error("start session failed", slog.Any("error", err))
		response.InternalError(c, "We couldn't sign you in. Please try again.")
		return
	}
	h.writeSession(c, session)
	response.Success(c, status, gin.H{"user": user})
}

// secondFactor tells the client to collect the emailed admin sign-in code.
// The email is returned so the Google path knows which account to verify.
func (h *AuthHandler) secondFactor(c *gin.Context, user *domain.User) {
	c.JSON(http.StatusForbidden, response.APIResponse{
		Success: false,
		Error: &response.APIError{
			Code:    "SECOND_FACTOR_REQUIRED",
			Message: "We've emailed you a sign-in code. Enter it to continue.",
			Details: gin.H{"email": user.Email},
		},
	})
}

// VerifyLogin: POST /auth/verify-login {email, code}, the admin second step.
func (h *AuthHandler) VerifyLogin(c *gin.Context) {
	var req verifyRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Enter the 6-digit code from your email.")
		return
	}
	user, err := h.service.VerifyLogin(c.Request.Context(), req.Email, req.Code)
	switch {
	case errors.Is(err, ErrAccountSuspended):
		response.Fail(c, http.StatusForbidden, "ACCOUNT_SUSPENDED", "This account has been suspended.")
		return
	case err != nil:
		response.Fail(c, http.StatusBadRequest, "INVALID_CODE", "That code is incorrect or has expired. Sign in again for a new one.")
		return
	}
	h.signedIn(c, http.StatusOK, user)
}

type registerRequest struct {
	Name     string `json:"name" binding:"required,max=100"`
	Email    string `json:"email" binding:"required,email,max=255"`
	Password string `json:"password" binding:"required,min=8,max=72"`
	Phone    string `json:"phone" binding:"max=20"`
}

func (h *AuthHandler) Register(c *gin.Context) {
	var req registerRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Enter your name, a valid email and a password of at least 8 characters.")
		return
	}
	user, err := h.service.Register(c.Request.Context(), req.Name, req.Email, req.Password, req.Phone)
	switch {
	case errors.Is(err, ErrEmailTaken):
		response.Conflict(c, "An account with this email already exists. Sign in instead.")
		return
	case errors.Is(err, ErrInvalidInput):
		response.BadRequest(c, "Enter your name, a valid email and a password of at least 8 characters.")
		return
	case err != nil:
		h.logger.Error("register failed", slog.Any("error", err))
		response.InternalError(c, "We couldn't create your account. Please try again.")
		return
	}
	response.Created(c, gin.H{"verification_required": true, "email": user.Email})
}

type verifyRequest struct {
	Email string `json:"email" binding:"required,email"`
	Code  string `json:"code" binding:"required,len=6,numeric"`
}

func (h *AuthHandler) VerifyEmail(c *gin.Context) {
	var req verifyRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Enter the 6-digit code from your email.")
		return
	}
	user, err := h.service.VerifyEmail(c.Request.Context(), req.Email, req.Code)
	switch {
	case errors.Is(err, ErrAccountSuspended):
		response.Fail(c, http.StatusForbidden, "ACCOUNT_SUSPENDED", "This account has been suspended.")
		return
	case err != nil:
		response.Fail(c, http.StatusBadRequest, "INVALID_CODE", "That code is incorrect or has expired. Request a new one.")
		return
	}
	h.signedIn(c, http.StatusOK, user)
}

type emailRequest struct {
	Email string `json:"email" binding:"required,email"`
}

func (h *AuthHandler) ResendCode(c *gin.Context) {
	var req emailRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Enter a valid email address.")
		return
	}
	err := h.service.ResendVerification(c.Request.Context(), req.Email)
	// "Too many codes" only happens for real accounts, so saying it would reveal
	// who has one. The answer is always the same.
	if err != nil && !errors.Is(err, ErrInvalidInput) && !errors.Is(err, ErrTooManyCodes) {
		h.logger.Warn("resend code failed", slog.Any("error", err))
	}
	response.Success(c, http.StatusAccepted, gin.H{"message": "If that email needs verifying, a new code is on its way."})
}

type forgotPasswordRequest struct {
	Email string `json:"email" binding:"required,email"`
}

type resetPasswordRequest struct {
	Email    string `json:"email" binding:"required,email"`
	Code     string `json:"code" binding:"required,len=6,numeric"`
	Password string `json:"password" binding:"required,min=8,max=72"`
}

func (h *AuthHandler) ForgotPassword(c *gin.Context) {
	var req forgotPasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Enter a valid email address.")
		return
	}
	err := h.service.ForgotPassword(c.Request.Context(), req.Email)
	// "Too many codes" only happens for real accounts, so saying it would reveal
	// who has one. The answer is always the same.
	if err != nil && !errors.Is(err, ErrInvalidInput) && !errors.Is(err, ErrTooManyCodes) {
		h.logger.Warn("forgot password failed", slog.Any("error", err))
	}
	response.Success(c, http.StatusOK, gin.H{"message": "If that email has an account, a password recovery code is on its way."})
}

func (h *AuthHandler) ResetPassword(c *gin.Context) {
	var req resetPasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Enter your email, the 6-digit code, and a new password with at least 8 characters.")
		return
	}
	user, err := h.service.ResetPassword(c.Request.Context(), req.Email, req.Code, req.Password)
	switch {
	case errors.Is(err, ErrAccountSuspended):
		response.Fail(c, http.StatusForbidden, "ACCOUNT_SUSPENDED", "This account has been suspended.")
		return
	case errors.Is(err, ErrInvalidInput):
		response.BadRequest(c, "Password must be at least 8 characters.")
		return
	case err != nil:
		response.Fail(c, http.StatusBadRequest, "INVALID_CODE", "That recovery code is incorrect or has expired.")
		return
	}
	h.signedIn(c, http.StatusOK, user)
}

type loginRequest struct {
	Email    string `json:"email" binding:"required,email"`
	Password string `json:"password" binding:"required,max=72"`
}

func (h *AuthHandler) Login(c *gin.Context) {
	var req loginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.Unauthorized(c, "Invalid email or password.")
		return
	}
	user, err := h.service.Login(c.Request.Context(), req.Email, req.Password)
	switch {
	case errors.Is(err, ErrSecondFactorRequired):
		h.secondFactor(c, user)
		return
	case errors.Is(err, ErrEmailNotVerified):
		response.Fail(c, http.StatusForbidden, "EMAIL_NOT_VERIFIED", "Verify your email to continue. We've sent you a code.")
		return
	case errors.Is(err, ErrAccountLocked):
		response.Fail(c, http.StatusTooManyRequests, "ACCOUNT_LOCKED", "Too many attempts. Try again in 15 minutes.")
		return
	case errors.Is(err, ErrAccountSuspended):
		response.Fail(c, http.StatusForbidden, "ACCOUNT_SUSPENDED", "This account has been suspended.")
		return
	case errors.Is(err, ErrInvalidCredentials):
		response.Unauthorized(c, "Invalid email or password.")
		return
	case err != nil:
		h.logger.Error("login failed", slog.Any("error", err))
		response.InternalError(c, "We couldn't sign you in. Please try again.")
		return
	}
	h.signedIn(c, http.StatusOK, user)
}

type googleRequest struct {
	Credential string `json:"credential" binding:"required,max=4096"`
}

func (h *AuthHandler) Google(c *gin.Context) {
	var req googleRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Google sign-in failed. Please try again.")
		return
	}
	user, err := h.service.GoogleSignIn(c.Request.Context(), req.Credential)
	switch {
	case errors.Is(err, ErrSecondFactorRequired):
		h.secondFactor(c, user)
		return
	case errors.Is(err, ErrGoogleNotConfigured):
		response.Fail(c, http.StatusBadRequest, "SIGN_IN_UNAVAILABLE", "That sign-in method is not available right now.")
		return
	case errors.Is(err, ErrAccountSuspended):
		response.Fail(c, http.StatusForbidden, "ACCOUNT_SUSPENDED", "This account has been suspended.")
		return
	case errors.Is(err, ErrInvalidGoogleToken):
		response.Unauthorized(c, "Google sign-in failed. Please try again.")
		return
	case err != nil:
		h.logger.Error("google sign-in failed", slog.Any("error", err))
		response.InternalError(c, "Google sign-in failed. Please try again.")
		return
	}
	h.signedIn(c, http.StatusOK, user)
}

func (h *AuthHandler) Refresh(c *gin.Context) {
	token, _ := c.Cookie(RefreshCookie)
	user, session, err := h.service.RefreshSession(c.Request.Context(), token)
	if errors.Is(err, ErrInvalidSession) || errors.Is(err, ErrAccountSuspended) {
		// Cookies are left alone: on a slow network this answer can arrive after
		// the visitor has signed in, and clearing would wipe the new session.
		response.Unauthorized(c, "Your session has ended. Please sign in again.")
		return
	}
	if err != nil {
		h.logger.Error("session refresh failed", slog.Any("error", err))
		response.InternalError(c, "Something went wrong on our side. Please try again in a moment.")
		return
	}
	h.writeSession(c, session)
	response.OK(c, gin.H{"user": user})
}

func (h *AuthHandler) Logout(c *gin.Context) {
	token, _ := c.Cookie(RefreshCookie)
	h.service.EndSession(c.Request.Context(), token)
	h.clearSession(c)
	response.OK(c, gin.H{"message": "Signed out"})
}

func (h *AuthHandler) Me(c *gin.Context) {
	user, _ := c.Get("user")
	response.OK(c, gin.H{"user": user})
}

type updateProfileRequest struct {
	Name         string `json:"name" binding:"omitempty,max=100"`
	Phone        string `json:"phone" binding:"omitempty,max=20"`
	Jurisdiction string `json:"jurisdiction" binding:"omitempty,max=80"`
}

// UpdateProfile: PATCH /me/profile — lets any signed-in user update their
// own name, phone and state (jurisdiction). Role and status are immutable here.
func (h *AuthHandler) UpdateProfile(c *gin.Context) {
	var req updateProfileRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Invalid profile data.")
		return
	}
	userID := c.GetString("userID")
	user, err := h.service.UpdateProfile(c.Request.Context(), userID, req.Name, req.Phone, req.Jurisdiction)
	switch {
	case errors.Is(err, ErrInvalidInput):
		response.BadRequest(c, "No fields to update.")
		return
	case err != nil:
		h.logger.Error("update profile failed", slog.Any("error", err))
		response.InternalError(c, "We couldn't save your profile. Please try again.")
		return
	}
	response.OK(c, gin.H{"user": user})
}

// AuthMiddleware authenticates the access-token cookie (or a Bearer header
// for non-browser clients) and loads the current user.
func AuthMiddleware(service *Service) gin.HandlerFunc {
	return func(c *gin.Context) {
		token, _ := c.Cookie(AccessCookie)
		if token == "" {
			if parts := strings.SplitN(c.GetHeader("Authorization"), " ", 2); len(parts) == 2 && strings.EqualFold(parts[0], "bearer") {
				token = parts[1]
			}
		}
		if token == "" {
			response.Unauthorized(c, "Please sign in.")
			c.Abort()
			return
		}
		user, err := service.Authenticate(c.Request.Context(), token)
		if err != nil && !errors.Is(err, ErrInvalidSession) {
			// The database didn't answer; that is no reason to sign anyone out.
			response.InternalError(c, "Something went wrong on our side. Please try again in a moment.")
			c.Abort()
			return
		}
		if err != nil {
			response.Unauthorized(c, "Your session has expired. Please sign in again.")
			c.Abort()
			return
		}
		if user.Status == "suspended" {
			response.Fail(c, http.StatusForbidden, "ACCOUNT_SUSPENDED", "Your account has been suspended.")
			c.Abort()
			return
		}
		c.Set("user", user)
		c.Set("userID", user.ID)
		c.Set("userRole", user.Role)
		c.Next()
	}
}

// RequireRole gates a route to one or more roles. It must run after
// AuthMiddleware (which injects "userRole").
func RequireRole(roles ...string) gin.HandlerFunc {
	allowed := make(map[string]bool, len(roles))
	for _, r := range roles {
		allowed[r] = true
	}
	return func(c *gin.Context) {
		role, _ := c.Get("userRole")
		roleStr, _ := role.(string)
		if !allowed[roleStr] {
			response.Fail(c, http.StatusForbidden, "FORBIDDEN", "You do not have access to this resource.")
			c.Abort()
			return
		}
		c.Next()
	}
}

func (h *AuthHandler) GetWallet(c *gin.Context) {
	userID := c.GetString("userID")
	wallet, err := h.service.GetWallet(c.Request.Context(), userID)
	if err != nil {
		h.logger.Error("Failed to fetch wallet", slog.Any("error", err))
		response.InternalError(c, "Failed to fetch wallet")
		return
	}
	response.OK(c, gin.H{"wallet": wallet})
}
