package httpapi

import (
	"bytes"
	"log"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/efiten/core-hunter/server/internal/auth"
)

func TestRealIP(t *testing.T) {
	proxies := []netip.Prefix{netip.MustParsePrefix("192.0.2.1/32")}
	for _, c := range []struct{ name, peer, xff, want string }{
		{"direct caller, forged header", "203.0.113.9:1", "10.0.0.1", "203.0.113.9"},
		{"through the proxy", "192.0.2.1:1", "203.0.113.9", "203.0.113.9"},
		{"through the proxy, forged first element", "192.0.2.1:1", "10.0.0.1, 203.0.113.9", "203.0.113.9"},
		{"v4-mapped peer", "[::ffff:192.0.2.1]:1", "10.0.0.1, 203.0.113.9", "203.0.113.9"},
		{"proxy without the header", "192.0.2.1:1", "", "192.0.2.1"},
		{"through two trusted proxies", "192.0.2.1:1", "10.0.0.1, 203.0.113.9, 192.0.2.1", "203.0.113.9"},
		{"address with a zone", "192.0.2.1:1", "fe80::1%eth0", "fe80::1"},
		{"proxy with an unreadable element", "192.0.2.1:1", "203.0.113.9, nonsense", "192.0.2.1"},
	} {
		var got string
		h := RealIP(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { got = clientIP(r) }), proxies)
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = c.peer
		if c.xff != "" {
			r.Header.Set("X-Forwarded-For", c.xff)
		}
		h.ServeHTTP(httptest.NewRecorder(), r)
		if got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
}

// One IPv6 customer has a whole /64, so its addresses share one budget.
func TestLimitKeyGroupsAnIPv6Network(t *testing.T) {
	key := func(addr string) string {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = addr
		return limitKey(r)
	}
	if key("[2001:db8:1:2::1]:1") != key("[2001:db8:1:2:ffff::9]:1") {
		t.Error("two addresses in one /64 must share a key")
	}
	if key("[2001:db8:1:2::1]:1") == key("[2001:db8:1:3::1]:1") {
		t.Error("two /64 networks must not share a key")
	}
	if key("203.0.113.9:1") == key("203.0.113.8:1") {
		t.Error("two IPv4 addresses must not share a key")
	}
}

// A new X-Forwarded-For per request must not buy a new login budget.
func TestLoginLimitIgnoresAForgedHeader(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	h.Limiter = auth.NewRateLimiter(5, time.Minute)
	srv := RealIP(http.HandlerFunc(h.Login), []netip.Prefix{netip.MustParsePrefix("192.0.2.1/32")})
	last := 0
	for i := 0; i < 6; i++ {
		r := postJSON("/api/auth/login", `{"username":"nobody","password":"x"}`)
		r.RemoteAddr = "192.0.2.1:1"
		r.Header.Set("X-Forwarded-For", "10.0.0."+itoa(int64(i))+", 203.0.113.9")
		w := httptest.NewRecorder()
		srv.ServeHTTP(w, r)
		last = w.Code
	}
	if last != 429 {
		t.Fatalf("sixth login: got %d, want 429", last)
	}
}

// A proxy may append its own header line instead of extending the client's.
func TestRealIPReadsEveryHeaderLine(t *testing.T) {
	var got string
	h := RealIP(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { got = clientIP(r) }),
		[]netip.Prefix{netip.MustParsePrefix("192.0.2.1/32")})
	r := httptest.NewRequest("GET", "/", nil)
	r.RemoteAddr = "192.0.2.1:1"
	r.Header.Add("X-Forwarded-For", "10.0.0.1")
	r.Header.Add("X-Forwarded-For", "203.0.113.9")
	h.ServeHTTP(httptest.NewRecorder(), r)
	if got != "203.0.113.9" {
		t.Fatalf("got %q", got)
	}
}

// Without the proxy in the list everyone shares one login limit, which nobody
// would see otherwise.
func TestRealIPWarnsOnceAboutAnUnlistedProxy(t *testing.T) {
	var buf bytes.Buffer
	log.SetOutput(&buf)
	defer log.SetOutput(os.Stderr)
	h := RealIP(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}), nil)
	for i := 0; i < 3; i++ {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = "192.0.2.7:1"
		r.Header.Set("X-Forwarded-For", "203.0.113.9")
		h.ServeHTTP(httptest.NewRecorder(), r)
	}
	if n := strings.Count(buf.String(), "192.0.2.7"); n != 1 || !strings.Contains(buf.String(), "trustedProxies") {
		t.Fatalf("want one warning naming the peer, got %q", buf.String())
	}
}

func TestLoginLimitCountsAnIPv6NetworkAsOne(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	h.Limiter = auth.NewRateLimiter(5, time.Minute)
	for _, route := range []http.HandlerFunc{h.Login, h.Register, h.ResetRequest} {
		last := 0
		for i := 0; i < 6; i++ {
			r := postJSON("/", `{"username":"nobody","password":"x"}`)
			r.RemoteAddr = "[2001:db8:1:2::" + itoa(int64(i+1)) + "]:1"
			w := httptest.NewRecorder()
			route(w, r)
			last = w.Code
		}
		if last != 429 {
			t.Errorf("sixth request: got %d, want 429", last)
		}
		h.Limiter = auth.NewRateLimiter(5, time.Minute)
	}
}
