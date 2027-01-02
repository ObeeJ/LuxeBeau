package admin

import (
	"context"
	"fmt"
	"log/slog"

	"luxebeau/internal/domain"
)

type Service struct {
	repo   Repository
	logger *slog.Logger
}

func NewService(repo Repository, logger *slog.Logger) *Service {
	return &Service{repo: repo, logger: logger}
}

func (s *Service) ListUsers(ctx context.Context, f UserFilter, page *domain.Page) ([]domain.User, error) {
	return s.repo.ListUsers(ctx, f, page)
}

func (s *Service) GetUser(ctx context.Context, id string) (*domain.User, error) {
	return s.repo.GetUser(ctx, id)
}

// UpdateUser applies an admin patch. Guards protect the platform: another admin
// cannot be demoted or suspended through this surface, and a user can never be
// promoted to admin here (admins are provisioned out-of-band).
func (s *Service) UpdateUser(ctx context.Context, actorID, id string, u UserUpdate) (*domain.User, error) {
	target, err := s.repo.GetUser(ctx, id)
	if err != nil {
		return nil, err
	}
	if target == nil {
		return nil, fmt.Errorf("user not found")
	}
	if u.Role != nil && *u.Role == "admin" {
		return nil, fmt.Errorf("cannot grant admin role through this surface")
	}
	// An admin who demotes or suspends themselves could leave nobody in charge.
	if target.Role == "admin" && id == actorID && (u.Role != nil || u.Status != nil) {
		return nil, fmt.Errorf("you cannot change your own role or status")
	}
	if target.Role == "admin" && id != actorID {
		return nil, fmt.Errorf("cannot modify another administrator")
	}

	// Withdrawals follow the identity status, so it must move with the approval.
	if u.Verified != nil && u.KYCStatus == nil && (target.Role == "seller" || target.Role == "artisan") {
		status := "pending"
		if *u.Verified {
			status = "verified"
		}
		u.KYCStatus = &status
	}

	updated, err := s.repo.UpdateUser(ctx, id, u)
	if err != nil {
		return nil, err
	}

	// Keep the artisan profile's verified badge in sync with the user record.
	if u.Verified != nil && updated != nil && updated.Role == "artisan" {
		if err := s.repo.SetArtisanVerified(ctx, id, *u.Verified); err != nil {
			s.logger.Warn("failed to sync artisan verified flag", slog.String("user", id), slog.Any("error", err))
		}
	}
	return updated, nil
}

func (s *Service) ListApplications(ctx context.Context) ([]Application, error) {
	return s.repo.ListApplications(ctx)
}

// VerifyUser approves a seller/artisan: records the CAC number, sets the
// verified badge and marks KYC verified.
func (s *Service) VerifyUser(ctx context.Context, id, cacNumber string) (*domain.User, error) {
	target, err := s.repo.GetUser(ctx, id)
	if err != nil {
		return nil, err
	}
	if target == nil {
		return nil, fmt.Errorf("user not found")
	}
	if target.Role != "seller" && target.Role != "artisan" {
		return nil, fmt.Errorf("only sellers and artisans can be approved")
	}
	verified := true
	kyc := "verified"
	patch := UserUpdate{Verified: &verified, KYCStatus: &kyc}
	if cacNumber != "" {
		patch.CACNumber = &cacNumber
	}
	updated, err := s.repo.UpdateUser(ctx, id, patch)
	if err != nil {
		return nil, err
	}
	if updated != nil && updated.Role == "artisan" {
		if err := s.repo.SetArtisanVerified(ctx, id, true); err != nil {
			s.logger.Warn("failed to sync artisan verified flag", slog.String("user", id), slog.Any("error", err))
		}
	}
	return updated, nil
}

func (s *Service) DeleteUser(ctx context.Context, actorID, id string) error {
	if id == actorID {
		return ErrNotAllowed
	}
	target, err := s.repo.GetUser(ctx, id)
	if err != nil {
		return err
	}
	if target == nil {
		return ErrUserNotFound
	}
	if target.Role == "admin" {
		return ErrNotAllowed
	}
	return s.repo.DeleteUser(ctx, id)
}

func (s *Service) ListProducts(ctx context.Context, jurisdiction string, page *domain.Page) ([]domain.Product, error) {
	return s.repo.ListProducts(ctx, jurisdiction, page)
}

func (s *Service) DeleteProduct(ctx context.Context, id uint) error {
	return s.repo.DeleteProduct(ctx, id)
}

func (s *Service) ListOrders(ctx context.Context, page *domain.Page) ([]domain.Order, error) {
	return s.repo.ListOrders(ctx, page)
}

func (s *Service) ListBookings(ctx context.Context, page *domain.Page) ([]domain.Booking, error) {
	return s.repo.ListBookings(ctx, page)
}
