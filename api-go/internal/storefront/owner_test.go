package storefront

import (
	"context"
	"errors"
	"testing"

	"luxebeau/internal/domain"
)

// Someone who changes trade keeps one shop page, showing what they do now.
func TestStorefront_FollowsTheOwnersCurrentTrade(t *testing.T) {
	s, _, db := newTestStorefrontDB(t)
	ctx := context.Background()
	u := &domain.User{ID: "00000000-0000-0000-0000-00000000f001", Name: "Ada", Email: "ada@test.ng", Role: "seller", Status: "active", Verified: true}
	db.Create(u)
	db.Create(&domain.Product{SellerID: u.ID, Name: "Balm", Slug: "balm-f", Brand: "B", Price: 1000})
	req := SaveStorefrontRequest{Handle: "ada-glow", TemplateID: "editorial", BaseHex: "#C5A880", Live: true}
	if _, err := s.SaveStorefront(ctx, u, req); err != nil {
		t.Fatal(err)
	}
	db.Model(u).Update("role", "artisan")
	db.Create(&domain.Artisan{UserID: u.ID, Specialty: "Nails", Location: "Lagos", PriceFrom: 1, Services: domain.ServiceList{{Name: "Gel", DurationMins: 60, Price: 100}}})
	got, err := s.GetPublicStorefront(ctx, "ada-glow", "")
	if err != nil {
		t.Fatal(err)
	}
	if got.Artisan == nil || len(got.Products) != 0 || got.Storefront.OwnerType != "artisan" {
		t.Fatalf("type %s, artisan %v, %d products; want the artisan's services", got.Storefront.OwnerType, got.Artisan != nil, len(got.Products))
	}
}

func TestStorefront_PhotosMustBeOurs(t *testing.T) {
	s, _, db := newTestStorefrontDB(t)
	s.WithImageValidator(func(u string) bool { return u == "" || u == "https://ours/i/1.jpg" })
	u := &domain.User{ID: "00000000-0000-0000-0000-00000000f002", Name: "Ada", Email: "ada2@test.ng", Role: "seller", Status: "active", Verified: true}
	db.Create(u)
	ours, theirs := "https://ours/i/1.jpg", "https://tracker.example/x.gif"
	for _, c := range []struct {
		logo, banner *string
		want         error
	}{{&ours, nil, nil}, {&theirs, nil, ErrPhotoNotOurs}, {nil, &theirs, ErrPhotoNotOurs}} {
		_, err := s.SaveStorefront(context.Background(), u, SaveStorefrontRequest{Handle: "ada-two", TemplateID: "editorial", BaseHex: "#C5A880", LogoURL: c.logo, BannerURL: c.banner})
		if !errors.Is(err, c.want) {
			t.Errorf("got %v, want %v", err, c.want)
		}
	}
}
