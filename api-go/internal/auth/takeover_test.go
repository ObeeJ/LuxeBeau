package auth

import (
	"context"
	"errors"
	"strings"
	"testing"
)

// Someone may register a stranger's email with their own password and wait. Once
// the real owner arrives through Google, that password must stop working.
func TestGoogleSignIn_DropsAPasswordNobodyProved(t *testing.T) {
	svc, _, _ := newTestService(t)
	g := newFakeGoogle(t)
	svc.google = NewGoogleVerifier("client-123")
	svc.google.certsURL = g.srv.URL
	ctx := context.Background()
	if _, err := svc.Register(ctx, "Not Hadiza", "hadiza@example.com", "attacker-pass-1", ""); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.GoogleSignIn(ctx, g.token(t, googleClaims(nil))); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Login(ctx, "hadiza@example.com", "attacker-pass-1"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("the unproved password still works: %v", err)
	}
}

func TestGoogleSignIn_KeepsAVerifiedPassword(t *testing.T) {
	svc, _, db := newTestService(t)
	g := newFakeGoogle(t)
	svc.google = NewGoogleVerifier("client-123")
	svc.google.certsURL = g.srv.URL
	ctx := context.Background()
	verifiedUser(t, svc, db, "hadiza@example.com")
	if _, err := svc.GoogleSignIn(ctx, g.token(t, googleClaims(nil))); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Login(ctx, "hadiza@example.com", "password-123"); err != nil {
		t.Fatalf("a verified owner lost their password: %v", err)
	}
}

func TestResetPassword_EndsEveryOldSession(t *testing.T) {
	svc, sender, db := newTestService(t)
	ctx := context.Background()
	u := verifiedUser(t, svc, db, "reset@example.com")
	old, err := svc.tokens.Issue(ctx, u, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.ForgotPassword(ctx, u.Email); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ResetPassword(ctx, u.Email, strings.TrimPrefix(sender.last(u.Email), "reset:"), "NewPassword-456"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := svc.RefreshSession(ctx, old.RefreshToken); !errors.Is(err, ErrInvalidSession) {
		t.Fatalf("an old session survived the reset: %v", err)
	}
}
