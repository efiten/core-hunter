package auth

import (
	"testing"
	"time"
)

func TestRateLimiter(t *testing.T) {
	rl := NewRateLimiter(5, time.Minute)
	base := time.Date(2026, 7, 3, 12, 0, 0, 0, time.UTC)
	for i := 0; i < 5; i++ {
		if !rl.Allow("1.2.3.4", base) {
			t.Fatalf("request %d should be allowed", i)
		}
	}
	if rl.Allow("1.2.3.4", base) {
		t.Fatal("6th request in the window should be blocked")
	}
	if !rl.Allow("9.9.9.9", base) {
		t.Fatal("different IP must have its own bucket")
	}
	if !rl.Allow("1.2.3.4", base.Add(61*time.Second)) {
		t.Fatal("next window should reset the bucket")
	}
}

func TestRateLimiterForgetsOldKeys(t *testing.T) {
	rl := NewRateLimiter(2, time.Minute)
	t0 := time.Unix(1000, 0)
	for i := 0; i < 1000; i++ {
		rl.Allow(string(rune('a'+i)), t0)
	}
	late := t0.Add(50 * time.Second)
	rl.Allow("live", late)
	rl.Allow("live", late)
	now := t0.Add(61 * time.Second)
	rl.Allow("sweeps", now)
	if n := len(rl.m); n != 2 {
		t.Errorf("%d keys kept, want 2", n)
	}
	if rl.Allow("live", now) {
		t.Error("a key inside its window lost its count")
	}
}
