// Package media checks, turns upright and compresses photos, then stores them in
// LuxeBeau's own photo store (workers/media, Cloudflare R2). Re-encoding also
// drops hidden data such as the place a phone photo was taken.
package media

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
)

var ErrNotConfigured = errors.New("image uploads are not configured")

type Config struct {
	BaseURL string // address of the photo store, e.g. https://media.example.com
	Secret  string // shared secret that lets the API save photos
}

type Images struct {
	cfg    Config
	client *http.Client
}

func New(cfg Config) *Images {
	cfg.BaseURL = strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	return &Images{cfg: cfg, client: &http.Client{Timeout: 20 * time.Second}}
}

func (i *Images) Enabled() bool { return i.cfg.BaseURL != "" && i.cfg.Secret != "" }

var photoPath = regexp.MustCompile(`^/i/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$`)

// ValidURL accepts an empty value (no image) or a photo from our own store, so
// sellers cannot point product images at arbitrary hosts.
func (i *Images) ValidURL(u string) bool {
	if u == "" {
		return true
	}
	path, ok := strings.CutPrefix(u, i.cfg.BaseURL)
	return ok && i.cfg.BaseURL != "" && photoPath.MatchString(path)
}

// Store saves an already-compressed JPEG and returns its public address.
func (i *Images) Store(ctx context.Context, data []byte) (string, error) {
	if !i.Enabled() {
		return "", ErrNotConfigured
	}
	photo := i.cfg.BaseURL + "/i/" + uuid.NewString() + ".jpg"
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, photo, bytes.NewReader(data))
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+i.cfg.Secret)
	req.Header.Set("Content-Type", "image/jpeg")
	resp, err := i.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("photo store: %w", err)
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<16))
	if resp.StatusCode != http.StatusCreated {
		return "", fmt.Errorf("photo store refused the photo (status %d)", resp.StatusCode)
	}
	return photo, nil
}
