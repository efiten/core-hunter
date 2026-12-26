package main

import (
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"

	"github.com/efiten/core-hunter/server/internal/config"
	"github.com/efiten/core-hunter/server/internal/store"
)

func TestSeedAdmin(t *testing.T) {
	for _, c := range []struct {
		name               string
		otherAdmin         bool
		role, status       string
		wantRole, wantStat string
	}{
		{"first start, account active", false, "hunter", "active", "admin", "active"},
		{"an admin exists: a revoked account stays revoked", true, "hunter", "disabled", "hunter", "disabled"},
		{"an admin exists: a demoted account stays demoted", true, "hunter", "active", "hunter", "active"},
		{"no admin, account disabled", false, "admin", "disabled", "admin", "disabled"},
	} {
		t.Run(c.name, func(t *testing.T) {
			st, err := store.Open(":memory:")
			if err != nil {
				t.Fatal(err)
			}
			defer st.Close()
			if c.otherAdmin {
				st.CreateUser("other", "", "h", "admin", "active")
			}
			id, _ := st.CreateUser("ops", "", "h", c.role, c.status)
			seedAdmin(st, "ops")
			seedAdmin(st, "not registered")
			u, _ := st.UserByID(id)
			if u.Role != c.wantRole || u.Status != c.wantStat {
				t.Fatalf("got %s/%s, want %s/%s", u.Role, u.Status, c.wantRole, c.wantStat)
			}
		})
	}
}

// The handler main serves must read the client address through the proxy list.
func TestHandlerUsesTrustedProxies(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	mux := http.NewServeMux()
	got := ""
	mux.HandleFunc("/", func(_ http.ResponseWriter, r *http.Request) { got = r.RemoteAddr })
	r := httptest.NewRequest("GET", "/", nil)
	r.RemoteAddr = "192.0.2.1:1"
	r.Header.Set("X-Forwarded-For", "203.0.113.9")
	newHandler(mux, st, config.Config{TrustedProxies: []netip.Prefix{netip.MustParsePrefix("192.0.2.1/32")}}).
		ServeHTTP(httptest.NewRecorder(), r)
	if got != "203.0.113.9" {
		t.Fatalf("got %q", got)
	}
}

// Both clients must present the configured id, and keep a persistent session:
// that is what lets the broker queue receptions while the ingestor is down.
func TestClientOptionsUseTheConfiguredID(t *testing.T) {
	site := siteOptions(config.Config{MQTTURL: "tcp://x:1883", MQTTClientID: "site-secret"})
	extra := extraOptions(config.Broker{ID: "dmc", URL: "tcp://y:1883", ClientID: "dmc-secret"})
	if site.ClientID != "site-secret" || extra.ClientID != "dmc-secret" {
		t.Fatalf("got %q and %q", site.ClientID, extra.ClientID)
	}
	if site.CleanSession || extra.CleanSession {
		t.Fatal("the session must be persistent")
	}
}
