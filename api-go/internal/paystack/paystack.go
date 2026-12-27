// Package paystack asks Paystack whether a card payment really went through.
package paystack

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

// ErrNotConfigured means there is no Paystack key, so nothing can be checked.
var ErrNotConfigured = errors.New("payment gateway not configured")

// Transaction is what Paystack says about one payment.
type Transaction struct {
	Reference string `json:"reference"`
	Status    string `json:"status"`
	Amount    int64  `json:"amount"` // kobo, what the customer was charged
	Requested int64  `json:"requested_amount"`
	Currency  string `json:"currency"`
}

// AmountForUs is what counts towards the bill. When the Paystack account is set
// to charge customers its own fee, the charge is higher than what we asked for
// and the difference is Paystack's. A charge below what we asked for is returned
// as it is, so it fails the amount check.
func AmountForUs(charged, requested int64) int64 {
	if requested > 0 && charged > requested {
		return requested
	}
	return charged
}

// Verify looks a payment up by its reference. It returns an error unless
// Paystack says that exact payment succeeded. The caller must still check the
// amount and currency.
func Verify(ctx context.Context, reference string) (*Transaction, error) {
	secret := os.Getenv("PAYSTACK_SECRET_KEY")
	if secret == "" {
		return nil, ErrNotConfigured
	}
	// PAYSTACK_API_URL points at a fake Paystack in end-to-end tests, as it does
	// for withdrawals; empty means the real one.
	base := strings.TrimRight(os.Getenv("PAYSTACK_API_URL"), "/")
	if base == "" {
		base = "https://api.paystack.co"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/transaction/verify/"+url.PathEscape(reference), nil)
	if err != nil {
		return nil, fmt.Errorf("paystack verify request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+secret)
	req.Header.Set("Accept", "application/json")

	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("paystack verify http call: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("paystack verification returned HTTP %d", resp.StatusCode)
	}
	var body struct {
		Status bool        `json:"status"`
		Data   Transaction `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return nil, fmt.Errorf("paystack verify response decode: %w", err)
	}
	if !body.Status || body.Data.Status != "success" {
		return nil, fmt.Errorf("payment not successful (status: %s)", body.Data.Status)
	}
	if body.Data.Reference != reference {
		return nil, errors.New("payment reference does not match")
	}
	body.Data.Amount = AmountForUs(body.Data.Amount, body.Data.Requested)
	return &body.Data, nil
}
