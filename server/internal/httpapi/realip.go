package httpapi

import (
	"log"
	"net/http"
	"net/netip"
	"strings"
	"sync"
)

// RealIP sets RemoteAddr to the address of the client behind a trusted proxy.
// X-Forwarded-For is read only when the TCP peer is such a proxy, and from the
// right: each proxy appends the address it saw, everything left of that is
// whatever the client sent.
func RealIP(next http.Handler, trusted []netip.Prefix) http.Handler {
	isTrusted := func(a netip.Addr) bool {
		for _, p := range trusted {
			if p.Contains(a) {
				return true
			}
		}
		return false
	}
	var warn sync.Once
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		peer, err := netip.ParseAddrPort(r.RemoteAddr)
		if err != nil {
			next.ServeHTTP(w, r)
			return
		}
		client := peer.Addr().Unmap()
		if len(r.Header.Values("X-Forwarded-For")) > 0 && !isTrusted(client) {
			warn.Do(func() {
				log.Printf("http: X-Forwarded-For from %s ignored; if that is your reverse proxy, add it to trustedProxies, or all visitors share one login limit", client)
			})
		}
		hops := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
		for i := len(hops) - 1; i >= 0 && isTrusted(client); i-- {
			a, err := netip.ParseAddr(strings.TrimSpace(hops[i]))
			if err != nil {
				break
			}
			client = a.Unmap().WithZone("")
		}
		r = r.WithContext(r.Context())
		r.RemoteAddr = client.String()
		next.ServeHTTP(w, r)
	})
}

// limitKey is the rate limit bucket of the caller. An IPv6 customer has a /64
// to pick addresses from, so the network is the key there.
func limitKey(r *http.Request) string {
	ip := clientIP(r)
	if a, err := netip.ParseAddr(ip); err == nil && a.Is6() {
		if p, err := a.Prefix(64); err == nil {
			return p.String()
		}
	}
	return ip
}
