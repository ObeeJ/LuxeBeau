package paystack

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestVerify(t *testing.T) {
	var body string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, body) }))
	defer srv.Close()
	t.Setenv("PAYSTACK_SECRET_KEY", "made-up")
	t.Setenv("PAYSTACK_API_URL", srv.URL)
	tx := func(status, ref string, amount, requested int) string {
		return fmt.Sprintf(`{"status":true,"data":{"status":%q,"reference":%q,"amount":%d,"requested_amount":%d,"currency":"NGN"}}`, status, ref, amount, requested)
	}
	for name, tc := range map[string]struct {
		body string
		want int64 // 0 = refused
	}{
		"exact":                        {tx("success", "R", 520000, 520000), 520000},
		"customer also paid their fee": {tx("success", "R", 538072, 520000), 520000},
		"charged less than asked":      {tx("success", "R", 100, 520000), 100},
		"older answer without the ask": {tx("success", "R", 520000, 0), 520000},
		"failed":                       {tx("failed", "R", 520000, 520000), 0},
		"someone else's payment":       {tx("success", "OTHER", 520000, 520000), 0},
	} {
		body = tc.body
		got, err := Verify(context.Background(), "R")
		if (err != nil) != (tc.want == 0) || (err == nil && got.Amount != tc.want) {
			t.Errorf("%s: got %+v, %v; want %d", name, got, err, tc.want)
		}
	}
}
