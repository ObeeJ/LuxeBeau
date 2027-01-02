package middleware

import "testing"

func TestNetwork_OneIPv6LineCountsOnce(t *testing.T) {
	if a, b := network("2001:db8:1:2::1"), network("2001:db8:1:2:ffff::9"); a != b {
		t.Errorf("same line counted twice: %s, %s", a, b)
	}
	if network("2001:db8:1:2::1") == network("2001:db8:1:3::1") || network("41.58.0.1") == network("41.58.0.2") {
		t.Error("two different lines were joined")
	}
}
