package seller

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"strconv"
	"strings"
	"time"

	"luxebeau/internal/domain"
)

type Service struct {
	repo   Repository
	logger *slog.Logger
}

func NewService(repo Repository, logger *slog.Logger) *Service {
	return &Service{repo: repo, logger: logger}
}

var slugNonWord = regexp.MustCompile(`[^a-z0-9]+`)

func slugify(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	s = slugNonWord.ReplaceAllString(s, "-")
	return strings.Trim(s, "-")
}

func (s *Service) ListProducts(ctx context.Context, sellerID string) ([]domain.Product, error) {
	return s.repo.ListProducts(ctx, sellerID)
}

// ErrProductNotFound also covers another seller's product.
var ErrProductNotFound = errors.New("product not found")

// freeSlug gives each product its own web address. Two products with the same
// name would otherwise share one, and shoppers could only ever open the first.
func (s *Service) freeSlug(ctx context.Context, name string) (string, error) {
	base := slugify(name)
	// An all-number address would be read as a product number (a perfume called
	// "212" would open product 212).
	if _, err := strconv.ParseUint(base, 10, 64); err == nil {
		base = "item-" + base
	}
	if base != "" {
		taken, err := s.repo.SlugTaken(ctx, base)
		if err != nil || !taken {
			return base, err
		}
		base += "-"
	}
	b := make([]byte, 4)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base + hex.EncodeToString(b), nil
}

// CreateProduct stamps the owning seller and a slug, then persists the product.
func (s *Service) CreateProduct(ctx context.Context, sellerID string, p *domain.Product) (*domain.Product, error) {
	if p.Name == "" || p.Brand == "" || p.Price <= 0 {
		return nil, fmt.Errorf("name, brand and a positive price are required")
	}
	p.ID = 0
	p.SellerID = sellerID
	slug, err := s.freeSlug(ctx, p.Name)
	if err != nil {
		return nil, err
	}
	p.Slug = slug
	if err := s.repo.CreateProduct(ctx, p); err != nil {
		return nil, err
	}
	return p, nil
}

// UpdateProduct applies seller-editable fields after confirming ownership.
// stockWas is the stock the seller saw while editing; nil stores in.Stock as given.
func (s *Service) UpdateProduct(ctx context.Context, sellerID string, id uint, in *domain.Product, stockWas *int) (*domain.Product, error) {
	existing, err := s.repo.GetProduct(ctx, id)
	if err != nil {
		return nil, err
	}
	if existing == nil || existing.SellerID != sellerID {
		return nil, ErrProductNotFound
	}
	existing.Name = in.Name
	existing.Brand = in.Brand
	existing.Price = in.Price
	existing.OriginalPrice = in.OriginalPrice
	existing.Category = in.Category
	existing.Stock = in.Stock
	existing.Badge = in.Badge
	existing.Blurb = in.Blurb
	existing.Details = in.Details
	existing.ImageURL = in.ImageURL
	if in.BgColor != "" {
		existing.BgColor = in.BgColor
	}
	if in.FgColor != "" {
		existing.FgColor = in.FgColor
	}
	if err := s.repo.UpdateProduct(ctx, existing, stockWas); err != nil {
		return nil, err
	}
	return s.repo.GetProduct(ctx, id)
}

func (s *Service) DeleteProduct(ctx context.Context, sellerID string, id uint) error {
	existing, err := s.repo.GetProduct(ctx, id)
	if err != nil {
		return err
	}
	if existing == nil || existing.SellerID != sellerID {
		return ErrProductNotFound
	}
	return s.repo.DeleteProduct(ctx, id)
}

func (s *Service) ListSales(ctx context.Context, sellerID string, page *domain.Page) ([]domain.Order, error) {
	return s.repo.ListSales(ctx, sellerID, page)
}

// Fulfil records the seller's progress on their items in an order.
func (s *Service) Fulfil(ctx context.Context, sellerID, orderID, stage, note string) (*Fulfilment, error) {
	return s.repo.Fulfil(ctx, sellerID, orderID, stage, strings.TrimSpace(note), time.Now().UTC())
}

func (s *Service) ListDeliveryZones(ctx context.Context, sellerID string) ([]domain.DeliveryZone, error) {
	return s.repo.ListDeliveryZones(ctx, sellerID)
}

func (s *Service) UpsertDeliveryZones(ctx context.Context, sellerID string, zones []domain.DeliveryZone) error {
	return s.repo.UpsertDeliveryZones(ctx, sellerID, zones)
}
