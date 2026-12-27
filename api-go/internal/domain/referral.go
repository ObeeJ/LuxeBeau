package domain

import "context"

type referralKey struct{}

// WithReferral attaches the visitor's influencer-link token to a checkout, so
// the order remembers who sent the buyer.
func WithReferral(ctx context.Context, token string) context.Context {
	return context.WithValue(ctx, referralKey{}, token)
}

// ReferralFrom returns the token set by WithReferral, or "".
func ReferralFrom(ctx context.Context) string {
	t, _ := ctx.Value(referralKey{}).(string)
	return t
}
