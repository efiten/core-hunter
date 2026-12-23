package httpapi

import (
	"context"
	"encoding/json"
	"maps"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/efiten/core-hunter/server/internal/auth"
	"github.com/efiten/core-hunter/server/internal/meshpacket"
	"github.com/efiten/core-hunter/server/internal/store"
	"github.com/efiten/core-hunter/server/internal/version"
)

func TestParseBBox(t *testing.T) {
	a, b, c, d, ok := ParseBBox("51.0,4.0,52.0,5.0")
	if !ok || a != 51.0 || b != 4.0 || c != 52.0 || d != 5.0 {
		t.Fatalf("good bbox parsed wrong: %v %v %v %v %v", a, b, c, d, ok)
	}
	if _, _, _, _, ok := ParseBBox("nope"); ok {
		t.Fatal("bad bbox accepted")
	}
	if _, _, _, _, ok := ParseBBox("1,2,3"); ok {
		t.Fatal("short bbox accepted")
	}
}

func TestFilterFromHopsAndTypes(t *testing.T) {
	// hops + comma-separated types parsed into the store filter (#142)
	r := httptest.NewRequest(http.MethodGet, "/api/points?hops=0&types=Advert,GroupText", nil)
	f := filterFrom(r, nil)
	if f.Hops == nil || *f.Hops != 0 {
		t.Fatalf("hops not parsed: %+v", f.Hops)
	}
	if len(f.Types) != 2 || f.Types[0] != "Advert" || f.Types[1] != "GroupText" {
		t.Fatalf("types not parsed: %+v", f.Types)
	}
	// absent params → no hop filter, no type filter
	r = httptest.NewRequest(http.MethodGet, "/api/points", nil)
	f = filterFrom(r, nil)
	if f.Hops != nil || len(f.Types) != 0 {
		t.Fatalf("empty params must not filter: hops=%v types=%v", f.Hops, f.Types)
	}
	// junk hops → ignored, not a filter
	r = httptest.NewRequest(http.MethodGet, "/api/points?hops=abc", nil)
	f = filterFrom(r, nil)
	if f.Hops != nil {
		t.Fatalf("junk hops must be ignored: %v", *f.Hops)
	}
}

// TestFilterFromHunterCommaSeparated: ?hunter= accepts a comma-separated list
// (#196), trims whitespace, and an absent/empty param means no filter.
func TestFilterFromHunterCommaSeparated(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/api/points?hunter=aaaa,%20bbbb", nil)
	f := filterFrom(r, nil)
	if len(f.Hunter) != 2 || f.Hunter[0] != "aaaa" || f.Hunter[1] != "bbbb" {
		t.Fatalf("comma-separated hunter not parsed: %+v", f.Hunter)
	}
	r = httptest.NewRequest(http.MethodGet, "/api/points", nil)
	f = filterFrom(r, nil)
	if len(f.Hunter) != 0 {
		t.Fatalf("absent hunter must not filter: %+v", f.Hunter)
	}
}

// ?sender=a;b is the target-list picker's exact multi-id selection (#223);
// a single semicolon-less value keeps the existing leading-prefix behaviour.
// A trailing semicolon is what makes a ONE-id picker selection distinguishable
// from a typed prefix — the web viewer reuses one field for both.
// Uses semicolon instead of comma since sender_id can contain commas (#288 blocker 3).
// #223/#288: exact multi-id picks ride on a REPEATED ?senders= param, and
// ?sender= stays the free-text leading-prefix search. sender_id is operator
// text for channel_name senders (meshpacket.js -> reception.go), so it can
// contain any character — there is no delimiter that is safe to overload, and
// the previous comma and semicolon schemes both broke on real names. Repeating
// the param removes the delimiter entirely.
func TestFilterFromSendersRepeatedParam(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/api/points?senders=aaaa&senders=bbbb", nil)
	f := filterFrom(r, nil)
	if len(f.Senders) != 2 || f.Senders[0] != "aaaa" || f.Senders[1] != "bbbb" {
		t.Fatalf("repeated senders not parsed: %+v", f.Senders)
	}
	if f.Sender != "" {
		t.Fatalf("an exact selection must not also set the prefix Sender: %q", f.Sender)
	}

	// A single pick is still an EXACT set, with no trailing-delimiter trick.
	r = httptest.NewRequest(http.MethodGet, "/api/points?senders=aaaa", nil)
	f = filterFrom(r, nil)
	if len(f.Senders) != 1 || f.Senders[0] != "aaaa" {
		t.Fatalf("single senders value must be an exact set: %+v", f.Senders)
	}
	if f.Sender != "" {
		t.Fatalf("single senders value must not set the prefix Sender: %q", f.Sender)
	}

	// The whole point: an id carrying punctuation survives intact.
	r = httptest.NewRequest(http.MethodGet, "/api/points?senders=Bob%2C+K.&senders=Ann%3BB", nil)
	f = filterFrom(r, nil)
	if len(f.Senders) != 2 || f.Senders[0] != "Bob, K." || f.Senders[1] != "Ann;B" {
		t.Fatalf("punctuation in sender_id must survive: %+v", f.Senders)
	}

	// ?sender= is now unambiguously the prefix search, punctuation included.
	r = httptest.NewRequest(http.MethodGet, "/api/points?sender=Bob%2C+K.", nil)
	f = filterFrom(r, nil)
	if f.Sender != "Bob, K." {
		t.Fatalf("sender must stay a verbatim prefix: %q", f.Sender)
	}
	if len(f.Senders) != 0 {
		t.Fatalf("prefix search must not set Senders: %+v", f.Senders)
	}

	// Empty values are dropped rather than producing an empty-string id, which
	// would otherwise build `IN ('')` and silently match nothing.
	r = httptest.NewRequest(http.MethodGet, "/api/points?senders=&senders=+&senders=aaaa", nil)
	f = filterFrom(r, nil)
	if len(f.Senders) != 1 || f.Senders[0] != "aaaa" {
		t.Fatalf("blank senders values must be dropped: %+v", f.Senders)
	}

	// Absent -> no filter of either kind.
	r = httptest.NewRequest(http.MethodGet, "/api/points", nil)
	f = filterFrom(r, nil)
	if f.Sender != "" || len(f.Senders) != 0 {
		t.Fatalf("absent sender must not filter: %q %+v", f.Sender, f.Senders)
	}
}

func TestVersionEndpoint(t *testing.T) {
	mux := http.NewServeMux()
	RegisterRoutes(mux, nil, nil, nil, nil)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/version", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("bad json: %v", err)
	}
	if body["server"] != version.Version {
		t.Fatalf("server = %q, want %q", body["server"], version.Version)
	}
}

func seedPointsStore(t *testing.T) *store.Store {
	st, _ := store.Open(":memory:")
	recent := time.Now().Add(-1 * time.Hour).UTC().Format(time.RFC3339)
	old := time.Now().Add(-72 * time.Hour).UTC().Format(time.RFC3339)
	st.Insert(store.Reception{HunterPubkey: "aaaa", HunterName: "Alice", RxAt: recent, RSSI: -70, Raw: "00", IsDirect: true, Lat: 51.23456, Lon: 4.98765, SenderID: "s1", PacketType: "Response"})
	st.Insert(store.Reception{HunterPubkey: "bbbb", HunterName: "Bob", RxAt: recent, RSSI: -80, Raw: "00", IsDirect: true, Lat: 52.11111, Lon: 5.22222, SenderID: "s2", PacketType: "Response"})
	st.Insert(store.Reception{HunterPubkey: "bbbb", HunterName: "Bob", RxAt: old, RSSI: -80, Raw: "00", IsDirect: true, Lat: 52.0, Lon: 5.0, SenderID: "s3", PacketType: "Response"})
	return st
}

func doPoints(t *testing.T, st *store.Store, a Auth) map[string]any {
	return doPointsQ(t, st, a, "")
}

func doPointsQ(t *testing.T, st *store.Store, a Auth, query string) map[string]any {
	mux := http.NewServeMux()
	RegisterRoutes(mux, st, nil, nil, nil) // new 5-arg signature (Task 21); nil AuthAPI OK for read routes
	r := httptest.NewRequest("GET", "/api/points"+query, nil)
	r = r.WithContext(context.WithValue(r.Context(), authCtxKey, a))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	var out map[string]any
	json.Unmarshal(w.Body.Bytes(), &out)
	return out
}

func TestPointsGuestDegraded(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	out := doPoints(t, st, Guest())
	pts := out["points"].([]any)
	// old (>24h) row filtered out -> only 2 recent
	if len(pts) != 2 {
		t.Fatalf("guest window should drop the old row, got %d", len(pts))
	}
	first := pts[0].(map[string]any)
	// snapped + pseudonymised
	if first["hunter_name"].(string)[:6] != "Hunter" {
		t.Fatalf("guest hunter not pseudonymised: %v", first["hunter_name"])
	}
	if first["hunter_pubkey"].(string)[0] != 'h' {
		t.Fatalf("guest pubkey should be a pseudonym token: %v", first["hunter_pubkey"])
	}
}

func TestPointsMemberFull(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	out := doPoints(t, st, Auth{Role: "member", UserID: 1, Username: "m"})
	pts := out["points"].([]any)
	if len(pts) != 3 { // member sees old row too
		t.Fatalf("member should see all 3 rows, got %d", len(pts))
	}
}

func TestPointsHunterOwnExact(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	a := Auth{Role: "hunter", UserID: 1, Username: "alice", Companions: []string{"aaaa"}}
	out := doPoints(t, st, a)
	pts := out["points"].([]any)
	for _, p := range pts {
		m := p.(map[string]any)
		if m["hunter_pubkey"] == "aaaa" && m["hunter_name"] != "Alice" {
			t.Fatalf("own row must stay exact: %v", m)
		}
		if m["hunter_pubkey"] == "h2" && m["hunter_name"] != "Hunter 2" {
			t.Fatalf("other row must be pseudonymised: %v", m)
		}
	}
}

// TestPointsGuestRawPubkeyIgnored: a guest passing a real, raw pubkey via
// ?hunter= must NOT get results filtered to just that hunter's rows -- that
// would deanonymize/target them. The degraded response must match the
// unfiltered guest view (both pseudonyms present).
func TestPointsGuestRawPubkeyIgnored(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	baseline := doPoints(t, st, Guest())
	basePts := baseline["points"].([]any)
	out := doPointsQ(t, st, Guest(), "?hunter=bbbb")
	pts := out["points"].([]any)
	if len(pts) != len(basePts) {
		t.Fatalf("raw pubkey must not narrow the guest view: got %d, want %d (unfiltered)", len(pts), len(basePts))
	}
	seen := map[string]bool{}
	for _, p := range pts {
		seen[p.(map[string]any)["hunter_pubkey"].(string)] = true
	}
	if len(seen) < 2 {
		t.Fatalf("raw pubkey must not target a single hunter, got pseudonyms: %v", seen)
	}
}

// TestPointsHunterOwnPubkeyFilter: a hunter filtering by their OWN raw pubkey
// is honoured (it's just a self filter, not cross-hunter targeting).
func TestPointsHunterOwnPubkeyFilter(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	a := Auth{Role: "hunter", UserID: 1, Username: "alice", Companions: []string{"aaaa"}}
	out := doPointsQ(t, st, a, "?hunter=aaaa")
	pts := out["points"].([]any)
	if len(pts) != 1 {
		t.Fatalf("own-pubkey filter should return exactly the caller's own row, got %d", len(pts))
	}
	m := pts[0].(map[string]any)
	if m["hunter_pubkey"] != "aaaa" || m["hunter_name"] != "Alice" {
		t.Fatalf("own-pubkey filter must stay exact: %v", m)
	}
}

// TestPointsPseudonymTokenResolves: a guest filtering by a pseudonym token
// (h1) resolves to the ordinal-1 real hunter (aaaa) and the returned row is
// pseudonymised back to h1/"Hunter 1".
func TestPointsPseudonymTokenResolves(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	out := doPointsQ(t, st, Guest(), "?hunter=h1")
	pts := out["points"].([]any)
	if len(pts) != 1 {
		t.Fatalf("pseudonym filter should resolve to exactly one hunter's rows, got %d", len(pts))
	}
	m := pts[0].(map[string]any)
	if m["hunter_pubkey"] != "h1" || m["hunter_name"] != "Hunter 1" {
		t.Fatalf("pseudonym-filtered row must stay pseudonymised: %v", m)
	}
}

// TestPointsHunterOwnFullHistory: a hunter's OWN companion rows must come back
// exact + full history (no 24h window, no 500 cap), while OTHER hunters' old
// rows still get dropped by the guest-style window (#Important-1, spec §4).
func TestPointsHunterOwnFullHistory(t *testing.T) {
	st, _ := store.Open(":memory:")
	defer st.Close()
	recent := time.Now().Add(-1 * time.Hour).UTC().Format(time.RFC3339)
	old := time.Now().Add(-72 * time.Hour).UTC().Format(time.RFC3339)
	st.Insert(store.Reception{HunterPubkey: "aaaa", HunterName: "Alice", RxAt: recent, RSSI: -70, Raw: "00", IsDirect: true, Lat: 51.23456, Lon: 4.98765, SenderID: "s1", PacketType: "Response"})
	st.Insert(store.Reception{HunterPubkey: "aaaa", HunterName: "Alice", RxAt: old, RSSI: -70, Raw: "00", IsDirect: true, Lat: 51.0, Lon: 4.0, SenderID: "s1old", PacketType: "Response"})
	st.Insert(store.Reception{HunterPubkey: "bbbb", HunterName: "Bob", RxAt: recent, RSSI: -80, Raw: "00", IsDirect: true, Lat: 52.11111, Lon: 5.22222, SenderID: "s2", PacketType: "Response"})
	st.Insert(store.Reception{HunterPubkey: "bbbb", HunterName: "Bob", RxAt: old, RSSI: -80, Raw: "00", IsDirect: true, Lat: 52.0, Lon: 5.0, SenderID: "s2old", PacketType: "Response"})
	a := Auth{Role: "hunter", UserID: 1, Username: "alice", Companions: []string{"aaaa"}}
	out := doPoints(t, st, a)
	pts := out["points"].([]any)
	var sawOldOwn, sawOldOther bool
	for _, p := range pts {
		m := p.(map[string]any)
		if m["sender_id"] == "s1old" {
			sawOldOwn = true
			if m["hunter_pubkey"] != "aaaa" || m["hunter_name"] != "Alice" {
				t.Fatalf("own old row must stay exact: %v", m)
			}
		}
		if m["sender_id"] == "s2old" {
			sawOldOther = true
		}
	}
	if !sawOldOwn {
		t.Fatalf("own old (>24h) row must be included with full history, got points: %v", pts)
	}
	if sawOldOther {
		t.Fatalf("other hunter's old (>24h) row must still be dropped by the 24h window, got points: %v", pts)
	}
}

// TestPointsMemberMultiHunterFilter: a member+ caller passing ?hunter=a,b
// (#196) gets rows from both hunters and nothing else.
func TestPointsMemberMultiHunterFilter(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	st.Insert(store.Reception{HunterPubkey: "cccc", HunterName: "Carol", RxAt: time.Now().Add(-1 * time.Hour).UTC().Format(time.RFC3339), RSSI: -90, Raw: "00", IsDirect: true, Lat: 53.0, Lon: 6.0, SenderID: "s4", PacketType: "Response"})
	out := doPointsQ(t, st, Auth{Role: "member", UserID: 1, Username: "m"}, "?hunter=aaaa,bbbb")
	pts := out["points"].([]any)
	if len(pts) != 3 {
		t.Fatalf("multi-hunter filter should return aaaa+bbbb's 3 rows, got %d", len(pts))
	}
	for _, p := range pts {
		hp := p.(map[string]any)["hunter_pubkey"]
		if hp == "cccc" {
			t.Fatalf("hunter outside the filtered set leaked: %v", hp)
		}
	}
}

// TestPointsGuestMultiHunterCollapsesToFirst: a guest/sub-member is limited to
// a single hunter filter (#196 decision: multi-select is member+ only); a
// multi-value ?hunter= collapses to just the first token.
func TestPointsGuestMultiHunterCollapsesToFirst(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	single := doPointsQ(t, st, Guest(), "?hunter=h1")
	multi := doPointsQ(t, st, Guest(), "?hunter=h1,h2")
	singlePts := single["points"].([]any)
	multiPts := multi["points"].([]any)
	if len(multiPts) != len(singlePts) {
		t.Fatalf("multi-hunter guest filter should collapse to the first token: got %d rows, want %d (== ?hunter=h1)", len(multiPts), len(singlePts))
	}
	for _, p := range multiPts {
		if p.(map[string]any)["hunter_pubkey"] != "h1" {
			t.Fatalf("collapsed filter should only return h1 rows: %v", p)
		}
	}
}

// TestHeatmapMemberMultiHunterFilter: member+ heatmap respects a
// comma-separated hunter list the same way /api/points does (#196).
func TestHeatmapMemberMultiHunterFilter(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	st.Insert(store.Reception{HunterPubkey: "cccc", HunterName: "Carol", RxAt: time.Now().Add(-1 * time.Hour).UTC().Format(time.RFC3339), RSSI: -90, Raw: "00", IsDirect: true, Lat: 53.0, Lon: 6.0, SenderID: "s4", PacketType: "Response"})
	out := doHeatmap(t, st, Auth{Role: "member", UserID: 1, Username: "m"}, "?z=5&hunter=aaaa,bbbb")
	if got := heatmapTotal(t, out); got != 3 {
		t.Fatalf("multi-hunter heatmap should count aaaa+bbbb's 3 rows, got %d", got)
	}
}

func doHeatmap(t *testing.T, st *store.Store, a Auth, query string) map[string]any {
	mux := http.NewServeMux()
	RegisterRoutes(mux, st, nil, nil, nil)
	r := httptest.NewRequest("GET", "/api/heatmap"+query, nil)
	r = r.WithContext(context.WithValue(r.Context(), authCtxKey, a))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	var out map[string]any
	json.Unmarshal(w.Body.Bytes(), &out)
	return out
}

func heatmapTotal(t *testing.T, g map[string]any) int {
	feats := g["features"].([]any)
	total := 0
	for _, f := range feats {
		total += int(f.(map[string]any)["properties"].(map[string]any)["count"].(float64))
	}
	return total
}

func TestHeatmapGuestResFloor(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	mux := http.NewServeMux()
	RegisterRoutes(mux, st, nil, nil, nil)
	// request a very high zoom as guest -> server must floor it
	r := httptest.NewRequest("GET", "/api/heatmap?z=18", nil)
	r = r.WithContext(context.WithValue(r.Context(), authCtxKey, Guest()))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	var g map[string]any
	json.Unmarshal(w.Body.Bytes(), &g)
	feats := g["features"].([]any)
	if len(feats) == 0 {
		t.Fatal("expected some hex features")
	}
	// cell id encodes "res:q:r"; res must be <= ResForZoom(12)
	first := feats[0].(map[string]any)["properties"].(map[string]any)["cell"].(string)
	res := first[:strings.Index(first, ":")]
	if res != "12" {
		t.Fatalf("guest heatmap res = %s, want capped to 12", res)
	}
	// Compare against member (full res) to prove guest is coarser or equal.
	rm := httptest.NewRequest("GET", "/api/heatmap?z=18", nil)
	rm = rm.WithContext(context.WithValue(rm.Context(), authCtxKey, Auth{Role: "member"}))
	wm := httptest.NewRecorder()
	mux.ServeHTTP(wm, rm)
	// (assert member response is 200 and non-empty; exact res comparison depends on geo.ResForZoom)
	if wm.Code != 200 {
		t.Fatalf("member heatmap failed: %d", wm.Code)
	}
	var gm map[string]any
	json.Unmarshal(wm.Body.Bytes(), &gm)
	mfeats := gm["features"].([]any)
	mfirst := mfeats[0].(map[string]any)["properties"].(map[string]any)["cell"].(string)
	mres := mfirst[:strings.Index(mfirst, ":")]
	if mres != "18" {
		t.Fatalf("member heatmap res = %s, want full 18", mres)
	}
}

// TestHeatmapGuestSeesAllCoverage: the guest heatmap is NOT windowed (#440).
// It used to clamp to 24h, which meant a first-time visitor landed on a blank
// map in any area nobody had driven that day -- everything the project had
// mapped hidden from exactly the person deciding whether to join. Safe because
// the heat is aggregated after degradePoints: no coordinate, no identity.
// A flood with no sender is unfilterable without these two: ?message= is its
// only handle, and ?origin=1 is the only thing a forged path leaves intact.
// Frames are real, from the Amsterdam hunt of 2026-08-24.
func TestPointsAcceptTheMessageAndOriginParams(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	now := time.Now().UTC().Format(time.RFC3339)
	copies := []struct {
		raw  string
		hops int
	}{
		{"0822480000040426a364fc64fd478be84632b802c7498e0db5334d2910e2", 4},
		{"0822480000050426a36431fc64fd478be84632b802c7498e0db5334d2910e2", 5},
		{"0822480000060426a3641c57fc64fd478be84632b802c7498e0db5334d2910e2", 6},
		{"0886c0000008150c287e99644c9a5107765f7144c2bbc36cc7e8f19af9b8", 8}, // heard once
	}
	for _, r := range copies {
		st.Insert(store.Reception{HunterPubkey: "aaaa", RxAt: now, Raw: r.raw, Hops: r.hops,
			RSSI: -90, PacketType: "TextMessage", Lat: 52.36, Lon: 4.83})
	}
	member := Auth{Role: "member", UserID: 1, Username: "m"}
	count := func(q string) int {
		out := doPointsQ(t, st, member, q)
		pts, _ := out["points"].([]any)
		return len(pts)
	}
	if n := count(""); n != 4 {
		t.Fatalf("unfiltered: got %d, want 4", n)
	}
	// origin=1 keeps the shortest-path copy and drops the singleton entirely.
	if n := count("?origin=1"); n != 1 {
		t.Fatalf("origin=1: got %d, want 1", n)
	}
	id, ok := meshpacket.MessageID(copies[0].raw)
	if !ok {
		t.Fatal("the fixture must decode")
	}
	if n := count("?message=" + id); n != 3 {
		t.Fatalf("message=%s: got %d, want 3", id, n)
	}
	// An id nobody sent matches nothing rather than everything: a filter that
	// silently falls back to "all" is worse than one that returns empty.
	if n := count("?message=deadbeefdeadbeef"); n != 0 {
		t.Fatalf("unknown message id: got %d, want 0", n)
	}
}

func TestHeatmapGuestSeesAllCoverage(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	out := doHeatmap(t, st, Guest(), "?z=5")
	if got := heatmapTotal(t, out); got != 3 {
		t.Fatalf("guest heatmap should include the 72h-old row, got total count %d, want 3", got)
	}
}

// TestHeatmapCoversFromOnlyWhenTruncated: a truncated heatmap has to say how far
// back it actually reaches. QueryPoints orders rx_at DESC, so a capped answer is
// the most RECENT n -- which makes a date the honest report, where "(capped)"
// under a range button reading "All time" was a contradiction the reader could
// not resolve. Absent when nothing was left out: an untruncated answer covers
// the range that was asked for and has nothing extra to say.
func TestHeatmapCoversFromOnlyWhenTruncated(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()

	full := doHeatmap(t, st, Auth{Role: "member", UserID: 1, Username: "m"}, "?z=5")
	if v, ok := full["covers_from"]; ok {
		t.Fatalf("an untruncated heatmap must not claim a coverage start, got %v", v)
	}
	if v, ok := full["truncated"]; ok {
		t.Fatalf("this fixture must not truncate, got truncated=%v", v)
	}
}

// oldestRxAt is what fills that field, and it must not depend on the query
// happening to arrive sorted -- a wrong answer here is a wrong date on screen.
func TestOldestRxAtScansRatherThanTrustingOrder(t *testing.T) {
	pts := []store.Point{
		{RxAt: "2026-08-20T10:00:00Z"},
		{RxAt: "2026-08-12T09:14:00Z"},
		{RxAt: "2026-08-24T19:00:00Z"},
	}
	if got := oldestRxAt(pts); got != "2026-08-12T09:14:00Z" {
		t.Fatalf("oldest in an unsorted set: got %q", got)
	}
	// A row with no timestamp is skipped rather than answered with.
	if got := oldestRxAt([]store.Point{{RxAt: ""}, {RxAt: "2026-08-20T10:00:00Z"}}); got != "2026-08-20T10:00:00Z" {
		t.Fatalf("empty rx_at must not win: got %q", got)
	}
	if got := oldestRxAt(nil); got != "" {
		t.Fatalf("no points, no date: got %q", got)
	}
}

// TestHeatmapGuestCarriesNoHunters: with the window gone, a STABLE pseudonym
// would hand a guest one hunter's entire historical territory (#280). So the
// degraded response carries no hunter identities at all -- count and best RSSI
// only. This is what makes the window length stop being a privacy question.
func TestHeatmapGuestCarriesNoHunters(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	out := doHeatmap(t, st, Guest(), "?z=5")
	feats := out["features"].([]any)
	if len(feats) == 0 {
		t.Fatal("expected some hex features")
	}
	for _, f := range feats {
		props := f.(map[string]any)["properties"].(map[string]any)
		if h, ok := props["hunters"]; ok {
			t.Fatalf("guest cell must carry no hunters key, got %v", h)
		}
		// The measurement half must survive: dropping identities must not
		// quietly drop what the cell exists to show.
		if props["count"].(float64) < 1 {
			t.Fatalf("guest cell lost its count: %v", props)
		}
	}
}

// TestHeatmapMemberKeepsHunters: the change is scoped to degraded callers.
func TestHeatmapMemberKeepsHunters(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	out := doHeatmap(t, st, Auth{Role: "member", UserID: 1, Username: "m"}, "?z=5")
	named := 0
	for _, f := range out["features"].([]any) {
		props := f.(map[string]any)["properties"].(map[string]any)
		if hs, ok := props["hunters"].([]any); ok {
			named += len(hs)
		}
	}
	if named == 0 {
		t.Fatal("member heatmap lost its hunter names")
	}
}

// TestPointsGuestStillWindowed: #440 relaxes the window on the heatmap ONLY.
// /api/points has its own clamp (applyGuestWindowCap) and keeps it. Pinned so
// relaxing one handler cannot quietly relax the other.
func TestPointsGuestStillWindowed(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	out := doPoints(t, st, Guest())
	pts := out["points"].([]any)
	if len(pts) != 2 {
		t.Fatalf("guest points should still drop the >24h row, got %d, want 2", len(pts))
	}
}

// TestHeatmapMemberFullNoWindow: member/admin heatmap is unchanged -- full
// resolution, no window, all rows counted (including the old one).
func TestHeatmapMemberFullNoWindow(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	out := doHeatmap(t, st, Auth{Role: "member", UserID: 1, Username: "m"}, "?z=5")
	if got := heatmapTotal(t, out); got != 3 {
		t.Fatalf("member heatmap should see all 3 rows, got total count %d", got)
	}
}

// TestHeatmapHunterOwnFilterFullRes: a hunter filtering on their OWN companion
// pubkey gets full resolution (their own data, no degradation).
func TestHeatmapHunterOwnFilterFullRes(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	a := Auth{Role: "hunter", UserID: 1, Username: "alice", Companions: []string{"aaaa"}}
	out := doHeatmap(t, st, a, "?z=18&hunter=aaaa")
	feats := out["features"].([]any)
	if len(feats) == 0 {
		t.Fatal("expected some hex features")
	}
	first := feats[0].(map[string]any)["properties"].(map[string]any)["cell"].(string)
	res := first[:strings.Index(first, ":")]
	if res != "18" {
		t.Fatalf("hunter own-filter heatmap res = %s, want full 18", res)
	}
}

// TestHeatmapGuestRawPubkeyNotTargeted: a guest passing a real, raw pubkey via
// ?hunter= must NOT get a heatmap scoped to just that hunter's rows -- that
// would deanonymize/target them. The response must match the unfiltered guest
// heatmap (same total count, more than one hunter still visible).
func TestHeatmapGuestRawPubkeyNotTargeted(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	baseline := doHeatmap(t, st, Guest(), "")
	out := doHeatmap(t, st, Guest(), "?hunter=bbbb")
	if got, want := heatmapTotal(t, out), heatmapTotal(t, baseline); got != want {
		t.Fatalf("raw pubkey must not narrow the guest heatmap: got total %d, want %d (unfiltered)", got, want)
	}
	// The hunter list is withheld from a guest since #440, so "more than one
	// hunter still visible" is no longer observable. The cell set is, and it is
	// a stronger check: targeting one hunter would drop bbbb-only cells, which
	// an equal total alone could hide if another cell grew to compensate.
	cells := func(g map[string]any) map[string]int {
		m := map[string]int{}
		for _, feat := range g["features"].([]any) {
			props := feat.(map[string]any)["properties"].(map[string]any)
			m[props["cell"].(string)] = int(props["count"].(float64))
		}
		return m
	}
	got, want := cells(out), cells(baseline)
	if len(got) != len(want) {
		t.Fatalf("raw pubkey changed the cell set: got %v, want %v", got, want)
	}
	for id, n := range want {
		if got[id] != n {
			t.Fatalf("raw pubkey changed cell %s: got %d, want %d", id, got[id], n)
		}
	}
}

// TestHeatmapGuestNamesPseudonymised: a guest's heatmap must never expose real
// hunter names in per-cell Props.Hunters -- only "Hunter N" pseudonyms.
func TestHeatmapGuestNamesPseudonymised(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	out := doHeatmap(t, st, Guest(), "")
	for _, feat := range out["features"].([]any) {
		props := feat.(map[string]any)["properties"].(map[string]any)
		hs, ok := props["hunters"].([]any)
		if !ok {
			continue
		}
		for _, h := range hs {
			name := h.(string)
			if name == "Alice" || name == "Bob" {
				t.Fatalf("guest heatmap leaked a real hunter name: %v", name)
			}
			if len(name) < 6 || name[:6] != "Hunter" {
				t.Fatalf("guest heatmap hunter name not pseudonymised: %v", name)
			}
		}
	}
}

// TestHeatmapHunterOwnPubkeyFullRes: a hunter filtering by their OWN companion
// pubkey gets full resolution (not capped) and their own real name is left
// intact in the per-cell hunter list.
func TestHeatmapHunterOwnPubkeyFullRes(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	a := Auth{Role: "hunter", UserID: 1, Username: "alice", Companions: []string{"aaaa"}}
	out := doHeatmap(t, st, a, "?z=18&hunter=aaaa")
	feats := out["features"].([]any)
	if len(feats) == 0 {
		t.Fatal("expected some hex features")
	}
	first := feats[0].(map[string]any)["properties"].(map[string]any)["cell"].(string)
	res := first[:strings.Index(first, ":")]
	if res != "18" {
		t.Fatalf("own-pubkey heatmap res = %s, want full 18 (not capped)", res)
	}
	sawAlice := false
	for _, feat := range feats {
		props := feat.(map[string]any)["properties"].(map[string]any)
		hs, ok := props["hunters"].([]any)
		if !ok {
			continue
		}
		for _, h := range hs {
			if h.(string) == "Alice" {
				sawAlice = true
			}
		}
	}
	if !sawAlice {
		t.Fatal("own-companion heatmap must show the real hunter name in the cell list")
	}
}

// TestHeatmapPseudonymTokenResolves: a guest filtering by a pseudonym token
// (h1) must resolve to the ordinal-1 real hunter's rows (non-empty heatmap),
// not silently return empty because the token was never resolved.
func TestHeatmapPseudonymTokenResolves(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	out := doHeatmap(t, st, Guest(), "?hunter=h1")
	if got := heatmapTotal(t, out); got == 0 {
		t.Fatal("pseudonym-token hunter filter returned an empty heatmap, want resolved to the ordinal-1 hunter's rows")
	}
}

func TestHuntersGuestPseudonymised(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	mux := http.NewServeMux()
	RegisterRoutes(mux, st, nil, nil, nil)
	r := httptest.NewRequest("GET", "/api/hunters", nil)
	r = r.WithContext(context.WithValue(r.Context(), authCtxKey, Guest()))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	var out map[string]any
	json.Unmarshal(w.Body.Bytes(), &out)
	for _, h := range out["hunters"].([]any) {
		m := h.(map[string]any)
		if m["hunter_pubkey"].(string)[0] != 'h' {
			t.Fatalf("guest hunter pubkey should be pseudonym: %v", m)
		}
	}
}

// TestHuntersHunterOwnReal: a hunter caller sees their own companion's entry
// real (pubkey+name) while every other hunter's entry stays pseudonymised.
func TestHuntersHunterOwnReal(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	mux := http.NewServeMux()
	RegisterRoutes(mux, st, nil, nil, nil)
	a := Auth{Role: "hunter", UserID: 1, Username: "alice", Companions: []string{"aaaa"}}
	r := httptest.NewRequest("GET", "/api/hunters", nil)
	r = r.WithContext(context.WithValue(r.Context(), authCtxKey, a))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	var out map[string]any
	json.Unmarshal(w.Body.Bytes(), &out)
	sawOwnReal, sawOtherPseudonym := false, false
	for _, h := range out["hunters"].([]any) {
		m := h.(map[string]any)
		if m["hunter_pubkey"] == "aaaa" {
			if m["hunter_name"] != "Alice" {
				t.Fatalf("own hunter entry must stay real: %v", m)
			}
			sawOwnReal = true
		} else {
			if m["hunter_pubkey"].(string)[0] != 'h' {
				t.Fatalf("other hunter entry must be pseudonymised: %v", m)
			}
			sawOtherPseudonym = true
		}
	}
	if !sawOwnReal || !sawOtherPseudonym {
		t.Fatalf("expected both an own-real and an other-pseudonymised entry, got out=%v", out)
	}
}

// TestHuntersHunterMultipleCompanionsReal: a hunter with 2 companions must see
// BOTH real on /api/hunters, and a third hunter still pseudonymised
// (#Important-2, spec §5.1/§5.3).
func TestHuntersHunterMultipleCompanionsReal(t *testing.T) {
	st, _ := store.Open(":memory:")
	defer st.Close()
	recent := time.Now().Add(-1 * time.Hour).UTC().Format(time.RFC3339)
	st.Insert(store.Reception{HunterPubkey: "aaaa", HunterName: "Alice", RxAt: recent, RSSI: -70, Raw: "00", IsDirect: true, Lat: 51.0, Lon: 4.0, SenderID: "s1", PacketType: "Response"})
	st.Insert(store.Reception{HunterPubkey: "bbbb", HunterName: "Bob", RxAt: recent, RSSI: -80, Raw: "00", IsDirect: true, Lat: 52.0, Lon: 5.0, SenderID: "s2", PacketType: "Response"})
	st.Insert(store.Reception{HunterPubkey: "cccc", HunterName: "Carol", RxAt: recent, RSSI: -75, Raw: "00", IsDirect: true, Lat: 53.0, Lon: 6.0, SenderID: "s3", PacketType: "Response"})
	mux := http.NewServeMux()
	RegisterRoutes(mux, st, nil, nil, nil)
	a := Auth{Role: "hunter", UserID: 1, Username: "alice", Companions: []string{"aaaa", "bbbb"}}
	r := httptest.NewRequest("GET", "/api/hunters", nil)
	r = r.WithContext(context.WithValue(r.Context(), authCtxKey, a))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	var out map[string]any
	json.Unmarshal(w.Body.Bytes(), &out)
	sawAliceReal, sawBobReal, sawCarolPseudonym := false, false, false
	for _, h := range out["hunters"].([]any) {
		m := h.(map[string]any)
		switch m["hunter_pubkey"] {
		case "aaaa":
			if m["hunter_name"] != "Alice" {
				t.Fatalf("companion aaaa must stay real: %v", m)
			}
			sawAliceReal = true
		case "bbbb":
			if m["hunter_name"] != "Bob" {
				t.Fatalf("companion bbbb must stay real: %v", m)
			}
			sawBobReal = true
		default:
			if m["hunter_pubkey"].(string)[0] != 'h' {
				t.Fatalf("third hunter must be pseudonymised: %v", m)
			}
			sawCarolPseudonym = true
		}
	}
	if !sawAliceReal || !sawBobReal || !sawCarolPseudonym {
		t.Fatalf("expected both own companions real and the third pseudonymised, got out=%v", out)
	}
}

// TestHuntersMemberReal: member/admin callers get the unchanged, fully real list.
func TestHuntersMemberReal(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	mux := http.NewServeMux()
	RegisterRoutes(mux, st, nil, nil, nil)
	r := httptest.NewRequest("GET", "/api/hunters", nil)
	r = r.WithContext(context.WithValue(r.Context(), authCtxKey, Auth{Role: "member", UserID: 1, Username: "m"}))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	var out map[string]any
	json.Unmarshal(w.Body.Bytes(), &out)
	seen := map[string]bool{}
	for _, h := range out["hunters"].([]any) {
		m := h.(map[string]any)
		seen[m["hunter_pubkey"].(string)] = true
	}
	if !seen["aaaa"] || !seen["bbbb"] {
		t.Fatalf("member must see real hunter pubkeys, got %v", seen)
	}
}

func TestObserverPointsBlockedForGuest(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	mux := http.NewServeMux()
	RegisterRoutes(mux, st, nil, nil, nil)
	r := httptest.NewRequest("GET", "/api/observer-points?src=advert", nil)
	r = r.WithContext(context.WithValue(r.Context(), authCtxKey, Guest()))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatalf("observer-points must be 403 for guest, got %d", w.Code)
	}
}

// TestObserverPointsBlockedForHunter: a hunter (sub-member) caller must also
// be blocked, not just guest.
func TestObserverPointsBlockedForHunter(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	mux := http.NewServeMux()
	RegisterRoutes(mux, st, nil, nil, nil)
	a := Auth{Role: "hunter", UserID: 1, Username: "alice", Companions: []string{"aaaa"}}
	r := httptest.NewRequest("GET", "/api/observer-points?src=advert", nil)
	r = r.WithContext(context.WithValue(r.Context(), authCtxKey, a))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatalf("observer-points must be 403 for hunter, got %d", w.Code)
	}
}

// TestObserverPointsMemberOK: member/admin behavior is unchanged -- 200 with
// the (feature-disabled, cs==nil in this test) empty points body.
func TestObserverPointsMemberOK(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	mux := http.NewServeMux()
	RegisterRoutes(mux, st, nil, nil, nil)
	r := httptest.NewRequest("GET", "/api/observer-points?src=advert", nil)
	r = r.WithContext(context.WithValue(r.Context(), authCtxKey, Auth{Role: "member", UserID: 1, Username: "m"}))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	if w.Code != 200 {
		t.Fatalf("observer-points must be 200 for member, got %d", w.Code)
	}
}

// TestDegradeFilterCapClampsNegative: a negative (or zero, or over-cap) limit
// must always clamp to guestPointCap for a sub-member caller -- store.QueryPoints
// treats any <=0 limit as "use its own 5000 default", which would otherwise
// bypass the 500 guest cap entirely.
func TestDegradeFilterCapClampsNegative(t *testing.T) {
	now := time.Now()
	ps := auth.Pseudonyms{}
	for _, limit := range []int{-1, 0, 1000} {
		f := degradeFilter(store.Filter{Limit: limit}, Guest(), ps, now)
		if f.Limit != guestPointCap {
			t.Fatalf("Limit=%d: degradeFilter gave %d, want %d", limit, f.Limit, guestPointCap)
		}
	}
}

// TestFilterFromIgnoresRepeatedParam: ?ignores= is the repeated, verbatim
// ignore param, sitting beside the comma-separated ?ignore= the operator
// config has always used. Same split as ?senders= vs ?sender= (#288), for the
// same reason: ignore matches on sender_id, which for a channel sender is the
// decrypted display name, i.e. arbitrary operator text. Comma-joined, a node
// called "Bob, K." becomes two ids, "Bob" and "K.", either of which can match
// a different node while the one the viewer meant stays on the map (#494).
func TestFilterFromIgnoresRepeatedParam(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/api/points?ignores=Bob%2C+K.&ignores=aa11", nil)
	f := filterFrom(r, nil)
	if len(f.Ignore) != 2 || f.Ignore[0] != "Bob, K." || f.Ignore[1] != "aa11" {
		t.Fatalf("repeated ignores not parsed verbatim: %q", f.Ignore)
	}

	// The comma form still works, for configs and links that carry it.
	r = httptest.NewRequest(http.MethodGet, "/api/points?ignore=aa,bb", nil)
	f = filterFrom(r, nil)
	if len(f.Ignore) != 2 || f.Ignore[0] != "aa" || f.Ignore[1] != "bb" {
		t.Fatalf("comma ignore not parsed: %q", f.Ignore)
	}

	// Both at once: neither replaces the other.
	r = httptest.NewRequest(http.MethodGet, "/api/points?ignore=aa&ignores=b%2Cb", nil)
	f = filterFrom(r, nil)
	if len(f.Ignore) != 2 || f.Ignore[0] != "aa" || f.Ignore[1] != "b,b" {
		t.Fatalf("ignore and ignores must merge: %q", f.Ignore)
	}

	// The operator's configured list is always enforced, and a per-request one
	// adds to it rather than replacing it.
	r = httptest.NewRequest(http.MethodGet, "/api/points?ignores=bb", nil)
	f = filterFrom(r, []string{"aa"})
	if len(f.Ignore) != 2 || f.Ignore[0] != "aa" || f.Ignore[1] != "bb" {
		t.Fatalf("config list must survive a per-request one: %q", f.Ignore)
	}

	// Empty values are dropped rather than sent to SQL as an empty id.
	r = httptest.NewRequest(http.MethodGet, "/api/points?ignores=&ignores=+&ignores=aa", nil)
	f = filterFrom(r, nil)
	if len(f.Ignore) != 1 || f.Ignore[0] != "aa" {
		t.Fatalf("empty ignores values must be dropped: %q", f.Ignore)
	}
}

// ?unnamed=1 was the coarse handle for a flood with no sender before the
// sender-id classes (#475) gave the same rows a chip. It is not a parameter
// any more (#535): a shared link still carrying it narrows nothing.
func TestPointsIgnoreTheOldUnnamedParam(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	now := time.Now().UTC().Format(time.RFC3339)
	// Two different frames: the store is idempotent on the raw bytes, so one
	// frame inserted twice would be one row.
	rows := []struct{ raw, id string }{
		{"0886c0000008150c287e99644c9a5107765f7144c2bbc36cc7e8f19af9b8", ""},
		{"0822480000040426a364fc64fd478be84632b802c7498e0db5334d2910e2", "aabb"},
	}
	for _, r := range rows {
		st.Insert(store.Reception{HunterPubkey: "aaaa", RxAt: now, Raw: r.raw, Hops: 1,
			SenderID: r.id, SenderKind: "relay", RSSI: -90, PacketType: "TextMessage", Lat: 52.36, Lon: 4.83})
	}
	member := Auth{Role: "member", UserID: 1, Username: "m"}
	out := doPointsQ(t, st, member, "?unnamed=1")
	pts, _ := out["points"].([]any)
	if len(pts) != 2 {
		t.Fatalf("unnamed=1 must be ignored: got %d rows, want 2", len(pts))
	}
}

// heatmapLayersOf reads the two-size answer of /api/heatmap?z=a,b (#742):
// one FeatureCollection per cell size, each tagged with the size it holds.
func heatmapLayersOf(t *testing.T, out map[string]any) []map[string]any {
	t.Helper()
	raw, ok := out["layers"].([]any)
	if !ok {
		t.Fatalf("a two-size ask must answer with layers, got %v", out)
	}
	ls := make([]map[string]any, len(raw))
	for i, l := range raw {
		ls[i] = l.(map[string]any)
	}
	return ls
}

func cellResOf(t *testing.T, fc map[string]any) string {
	t.Helper()
	feats := fc["features"].([]any)
	if len(feats) == 0 {
		t.Fatal("expected some hex features")
	}
	cell := feats[0].(map[string]any)["properties"].(map[string]any)["cell"].(string)
	return cell[:strings.Index(cell, ":")]
}

// TestHeatmapTwoSizesInOneAnswer: the website draws two cell sizes at a time
// (#634) and used to ask once per size, running the point query twice on
// every refresh (#742). z=a,b answers both sizes from the same rows.
func TestHeatmapTwoSizesInOneAnswer(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	ls := heatmapLayersOf(t, doHeatmap(t, st, Auth{Role: "member", UserID: 1, Username: "m"}, "?z=5,6"))
	if len(ls) != 2 {
		t.Fatalf("two sizes asked, got %d layers", len(ls))
	}
	for i, want := range []string{"5", "6"} {
		if got := ls[i]["res"]; got != float64(5+i) {
			t.Fatalf("layer %d res = %v, want %s", i, got, want)
		}
		if got := cellResOf(t, ls[i]); got != want {
			t.Fatalf("layer %d holds res-%s cells, want %s", i, got, want)
		}
		if got := heatmapTotal(t, ls[i]); got != 3 {
			t.Fatalf("layer %d counts %d rows, want all 3", i, got)
		}
	}
}

// TestHeatmapTwoSizesFoldUnderTheGuestCeiling: above zoom 12 a guest gets res
// 12 for either size, so the server answers that size once, not twice.
func TestHeatmapTwoSizesFoldUnderTheGuestCeiling(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	ls := heatmapLayersOf(t, doHeatmap(t, st, Guest(), "?z=13,14"))
	if len(ls) != 1 {
		t.Fatalf("both sizes fold to res 12 for a guest, got %d layers", len(ls))
	}
	if got := cellResOf(t, ls[0]); got != "12" {
		t.Fatalf("guest layer res = %s, want capped to 12", got)
	}
	if ls[0]["res"] != float64(12) {
		t.Fatalf("guest layer is tagged res %v, want 12", ls[0]["res"])
	}
	props := ls[0]["features"].([]any)[0].(map[string]any)["properties"].(map[string]any)
	if _, ok := props["hunters"]; ok {
		t.Fatal("a guest's layer must stay anonymous")
	}
	// A member at the same zoom keeps both sizes.
	if n := len(heatmapLayersOf(t, doHeatmap(t, st, Auth{Role: "member", UserID: 1, Username: "m"}, "?z=13,14"))); n != 2 {
		t.Fatalf("member asked 13,14, got %d layers", n)
	}
}

// TestHeatmapRefusesMoreThanTwoSizes: every size bins up to heatmapCap rows,
// so the list is bounded to the two the website draws.
func TestHeatmapRefusesMoreThanTwoSizes(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	mux := http.NewServeMux()
	RegisterRoutes(mux, st, nil, nil, nil)
	r := httptest.NewRequest("GET", "/api/heatmap?z=5,6,7", nil)
	r = r.WithContext(context.WithValue(r.Context(), authCtxKey, Auth{Role: "member"}))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("three sizes: got %d, want 400", w.Code)
	}
}

func TestWriteJSONReportsWhatItCannotEncode(t *testing.T) {
	w := httptest.NewRecorder()
	writeJSON(w, map[string]any{"lat": math.Inf(1)})
	if w.Code != 500 || strings.Contains(w.Body.String(), "Inf") {
		t.Fatalf("got %d %q, want 500 without the Go error", w.Code, w.Body)
	}
}

// A row stored before positions were checked must not cost everyone the answer.
func TestPointsGuestSkipsAStoredRowOffTheGlobe(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	st.Insert(store.Reception{HunterPubkey: "cccc", RxAt: time.Now().UTC().Format(time.RFC3339), Raw: "00", Lat: 1e307, Lon: 4})
	if n := pointsIn(t, st, Guest(), ""); n != 2 {
		t.Fatalf("got %d rows, want the 2 real ones", n)
	}
}

// One other hunter is no anonymous aggregate: named by token, their cells keep
// the 24 h window that /api/points has, whatever from/to asks for.
func TestHeatmapOfOneOtherHunterIsWindowed(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	old := time.Now().Add(-72 * time.Hour)
	slice := "&from=" + old.Add(-time.Hour).UTC().Format(time.RFC3339) + "&to=" + old.Add(time.Hour).UTC().Format(time.RFC3339)
	// h1 is Bob: one recent row and one of 72 h old.
	if n := heatmapTotal(t, doHeatmap(t, st, Guest(), "?z=12&hunter=h1")); n != 1 {
		t.Errorf("h1: count %d, want only the recent row", n)
	}
	if n := heatmapTotal(t, doHeatmap(t, st, Guest(), "?z=12&hunter=h1"+slice)); n != 0 {
		t.Errorf("h1, old slice: count %d, want 0", n)
	}
	bob := Auth{Role: "hunter", UserID: 3, Companions: []string{"bbbb"}}
	if n := heatmapTotal(t, doHeatmap(t, st, bob, "?z=12&hunter=bbbb")); n != 2 {
		t.Errorf("own companion: count %d, want the full history", n)
	}
}

// The hunter list would otherwise tell who was out in any past hour, and the
// unfiltered heatmap for that hour shows where.
func TestHunterListIsWindowedBelowMember(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	st.Insert(store.Reception{HunterPubkey: "cccc", HunterName: "Carol", RxAt: "2026-01-01T10:00:00Z", Raw: "00", Lat: 51, Lon: 4})
	st.Insert(store.Reception{HunterPubkey: "aaaa", HunterName: "Alice", RxAt: "2026-01-02T10:00:00Z", Raw: "00", Lat: 51, Lon: 4})
	count := func(a Auth, q string) map[string]int {
		mux := http.NewServeMux()
		RegisterRoutes(mux, st, nil, nil, nil)
		r := httptest.NewRequest("GET", "/api/hunters"+q, nil)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), authCtxKey, a)))
		var out struct{ Hunters []store.Hunter }
		json.Unmarshal(w.Body.Bytes(), &out)
		m := map[string]int{}
		for _, h := range out.Hunters {
			m[h.Name] = h.Count
		}
		return m
	}
	eq := func(what string, got, want map[string]int) {
		if !maps.Equal(got, want) {
			t.Errorf("%s: got %v, want %v", what, got, want)
		}
	}
	// By first appearance: Carol 1, Alice 2, Bob 3.
	eq("guest", count(Guest(), ""), map[string]int{"Hunter 2": 1, "Hunter 3": 1})
	eq("guest, old slice", count(Guest(), "?from=2026-01-01T00:00:00Z&to=2026-01-01T23:00:00Z"), map[string]int{})
	eq("hunter", count(aliceHunter, ""), map[string]int{"Alice": 2, "Hunter 3": 1})
	eq("member", count(Auth{Role: "member"}, ""), map[string]int{"Alice": 2, "Bob": 2, "Carol": 1})
}

// The box is widened once: a second time would take in the next cell.
func TestHeatmapOfOneHunterKeepsTheBox(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	st.Insert(store.Reception{HunterPubkey: "bbbb", HunterName: "Bob", RxAt: time.Now().UTC().Format(time.RFC3339), RSSI: -70, Raw: "01", Lat: 51.31, Lon: 4.45})
	for _, q := range []string{"", "&hunter=h1"} {
		if n := heatmapTotal(t, doHeatmap(t, st, Guest(), "?z=12&bbox=51.29,4.4,51.3,4.5"+q)); n != 0 {
			t.Errorf("%q: %d rows from outside the box", q, n)
		}
	}
}

// A hunter account gets the guest window for everyone but themselves.
func TestHunterAccountSeesAnotherHunterWindowed(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	a := Auth{Role: "hunter", UserID: 1, Companions: []string{"aaaa"}}
	if n := heatmapTotal(t, doHeatmap(t, st, a, "?z=12&hunter=h1")); n != 1 {
		t.Errorf("h1: count %d, want only the recent row", n)
	}
}

// Rows with a time still to come sort first, so without an upper bound they
// take the places of the real ones under the row cap.
func TestPointsGuestSeesNoFutureRow(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	st.Insert(store.Reception{HunterPubkey: "cccc", RxAt: "9999-01-01T00:00:00Z", Raw: "00", Lat: 51, Lon: 4})
	for _, q := range []string{"", "?to=9999-12-31T00:00:00Z"} {
		if n := pointsIn(t, st, Guest(), q); n != 2 {
			t.Errorf("%q: got %d rows, want the 2 recent ones", q, n)
		}
	}
}
