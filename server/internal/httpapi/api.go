package httpapi

import (
	"bytes"
	"encoding/json"
	"log"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/efiten/core-hunter/server/internal/auth"
	"github.com/efiten/core-hunter/server/internal/geo"
	"github.com/efiten/core-hunter/server/internal/query"
	"github.com/efiten/core-hunter/server/internal/store"
	"github.com/efiten/core-hunter/server/internal/version"
)

func ParseBBox(s string) (minLat, minLon, maxLat, maxLon float64, ok bool) {
	parts := strings.Split(s, ",")
	if len(parts) != 4 { return }
	v := make([]float64, 4)
	for i, p := range parts {
		f, err := strconv.ParseFloat(strings.TrimSpace(p), 64)
		if err != nil { return 0, 0, 0, 0, false }
		v[i] = f
	}
	return v[0], v[1], v[2], v[3], true
}

func filterFrom(r *http.Request, baseIgnore []string) store.Filter {
	q := r.URL.Query()
	f := store.Filter{From: q.Get("from"), To: q.Get("to")}
	// ?message= narrows to one transmission and every relayed copy of it, and
	// ?origin=1 keeps only the copies that reached us with the fewest path
	// hashes. Together they are the handle a flood has when it has no sender:
	// a spammer using 1-byte path hashes leaves nothing to type into the
	// sender box, which is how 2,707 receptions became unfilterable on a real
	// hunt (2026-08-24).
	f.Message = strings.TrimSpace(q.Get("message"))
	f.OriginOnly = q.Get("origin") == "1"
	// ?unnamed=1 used to be the coarse version of the same handle; it is
	// ?idclass=unnamed now (#535), and an old link carrying it narrows nothing.
	// Two distinct sender filters on two distinct params (#223):
	//   ?senders=  repeated, the target-list picker's exact multi-id selection (SQL IN)
	//   ?sender=   the free-text leading-prefix search
	// They are separate params rather than one overloaded value because
	// sender_id is not an opaque token: for channel_name senders it is the
	// decrypted display name (meshpacket.js -> reception.go), i.e. arbitrary
	// operator text. No delimiter is safe to overload — a name containing it
	// splits into fragments and the exact match silently returns nothing, and
	// it also stole punctuation from the prefix search. Repeating the param
	// removes the delimiter, so an id can hold any character (#288).
	for _, id := range q["senders"] {
		if id = strings.TrimSpace(id); id != "" {
			f.Senders = append(f.Senders, id)
		}
	}
	if len(f.Senders) == 0 {
		f.Sender = q.Get("sender")
	}
	// ?hunter=a,b,c filters to any of a comma-separated set of hunter_pubkeys /
	// pseudonym tokens (#196); a single value keeps today's exact-match behaviour.
	if hs := strings.TrimSpace(q.Get("hunter")); hs != "" {
		for _, h := range strings.Split(hs, ",") {
			if h = strings.TrimSpace(h); h != "" { f.Hunter = append(f.Hunter, h) }
		}
	}
	if minLat, minLon, maxLat, maxLon, ok := ParseBBox(q.Get("bbox")); ok {
		f.HasBBox, f.MinLat, f.MinLon, f.MaxLat, f.MaxLon = true, minLat, minLon, maxLat, maxLon
	}
	// Server-configured ignore list is always enforced, merged with whatever the
	// request carries. Two params, mirroring ?senders= / ?sender= (#288):
	//   ?ignore=   comma-separated, the operator config's shape, kept for links
	//   ?ignores=  repeated, one id per value, taken verbatim
	// The repeated form exists because ignore matches on sender_id, which for a
	// channel sender is the decrypted display name, i.e. arbitrary operator
	// text. Comma-joined, a node called "Bob, K." splits into "Bob" and "K.",
	// which can match other nodes while the one the viewer ignored stays on the
	// map. The map's ignore-list sends this form (#494).
	f.Ignore = append([]string(nil), baseIgnore...)
	if ig := strings.TrimSpace(q.Get("ignore")); ig != "" {
		for _, s := range strings.Split(ig, ",") {
			if s = strings.TrimSpace(s); s != "" { f.Ignore = append(f.Ignore, s) }
		}
	}
	for _, id := range q["ignores"] {
		if id = strings.TrimSpace(id); id != "" { f.Ignore = append(f.Ignore, id) }
	}
	// ?idclass=a,b filters on sender-id class (#475), same "none means all"
	// semantics as ?types=. Unknown values are dropped rather than rejected: a
	// stale bookmark should lose a chip, not the whole request.
	if cs := strings.TrimSpace(q.Get("idclass")); cs != "" {
		for _, c := range strings.Split(cs, ",") {
			switch c = strings.TrimSpace(c); c {
			case "unnamed", "1b", "2b", "3b", "pubkey", "channel":
				f.SenderClasses = append(f.SenderClasses, c)
			}
		}
	}
	if n, err := strconv.Atoi(q.Get("limit")); err == nil { f.Limit = n }
	if n, err := strconv.Atoi(q.Get("offset")); err == nil { f.Offset = n }
	// ?hops=<n> filters on exact hop count (direct-only = hops=0, #142);
	// ?types=a,b,c filters on packet_type (same values as the app's filter).
	if n, err := strconv.Atoi(q.Get("hops")); err == nil { f.Hops = &n }
	if ts := strings.TrimSpace(q.Get("types")); ts != "" {
		for _, t := range strings.Split(ts, ",") {
			if t = strings.TrimSpace(t); t != "" { f.Types = append(f.Types, t) }
		}
	}
	return f
}

// resolveHunterFilter maps a pseudonym token to the real pubkey and blanks a raw
// pubkey that isn't the sub-member caller's own companion (prevents cross-hunter
// targeting). Multi-hunter select is member+ only (#196) -- guests/sub-members
// (the only callers of this function) collapse to just the first token.
func resolveHunterFilter(f store.Filter, a Auth, ps auth.Pseudonyms) store.Filter {
	if len(f.Hunter) == 0 { return f }
	h := f.Hunter[0]
	if n, ok := auth.ParsePseudonym(h); ok {
		h = pubkeyForOrdinal(ps, n) // "" if none -> query returns nothing
	} else if !a.ownsCompanion(strings.ToLower(h)) {
		h = ""
	}
	if h == "" { f.Hunter = nil } else { f.Hunter = []string{h} }
	return f
}

// degradeFilter applies the guest window+cap and resolves a pseudonym hunter
// token to a real pubkey for sub-member callers. Returns the adjusted filter.
func degradeFilter(f store.Filter, a Auth, ps auth.Pseudonyms, now time.Time) store.Filter {
	if a.AtLeast("member") { return f }
	return resolveHunterFilter(applyGuestWindowCap(f, now), a, ps)
}

// applyGuestWindowCap forces the 24h window (which ends as far ahead as
// ingest accepts, so rows from the future stay out) + 500-row cap onto f and
// widens its box to whole snap cells (used for any view of a sub-member caller
// that isn't their own full-history data).
func applyGuestWindowCap(f store.Filter, now time.Time) store.Filter {
	if f.From == "" || f.From < windowFrom(now) { f.From = windowFrom(now) }
	if to := now.Add(store.MaxRxAtAhead).UTC().Format(time.RFC3339); f.To == "" || f.To > to { f.To = to }
	if f.Limit <= 0 || f.Limit > guestPointCap { f.Limit = guestPointCap }
	return snapBBox(f)
}

func pubkeyForOrdinal(ps auth.Pseudonyms, n int) string {
	for pk, ord := range ps {
		if ord == n { return pk }
	}
	return ""
}

func writeJSON(w http.ResponseWriter, v any) {
	var buf bytes.Buffer
	if err := json.NewEncoder(&buf).Encode(v); err != nil {
		log.Printf("http: answer not encoded: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(buf.Bytes())
}

// oldestRxAt is the earliest reception in a result set. QueryPoints orders
// rx_at DESC, so that is the last row -- but this scans rather than indexing
// the end, because "the query happens to be sorted" is not a property this
// function should depend on and a wrong answer here is a wrong date on screen.
func oldestRxAt(pts []store.Point) string {
	oldest := ""
	for _, p := range pts {
		if p.RxAt != "" && (oldest == "" || p.RxAt < oldest) { oldest = p.RxAt }
	}
	return oldest
}

const heatmapCap = 50000

// heatmapLayer is one cell size of a two-size /api/heatmap answer (#742).
type heatmapLayer struct {
	Res int `json:"res"`
	query.FeatureCollection
}

// heatmapZooms reads ?z= as a comma list, ascending. A value that does not
// parse reads as 0, as the single z always has.
func heatmapZooms(raw string) []int {
	parts := strings.Split(raw, ",")
	zs := make([]int, len(parts))
	for i, p := range parts { zs[i], _ = strconv.Atoi(strings.TrimSpace(p)) }
	sort.Ints(zs)
	return zs
}

type Deps struct {
	Auth    *AuthAPI
	Admin   *AdminAPI
	Resolve *ResolveAPI
	Nodes   *NodesAPI
}

func RegisterRoutes(mux *http.ServeMux, s *store.Store, ignore []string, cs *store.CSReader, deps *Deps) {
	mux.HandleFunc("/api/points", func(w http.ResponseWriter, r *http.Request) {
		a := AuthOf(r)
		f := filterFrom(r, ignore)
		if a.AtLeast("member") {
			pts, trunc, err := s.QueryPoints(f)
			if err != nil { http.Error(w, err.Error(), 500); return }
			writeJSON(w, map[string]any{"points": pts, "truncated": trunc})
			return
		}
		ord, _ := s.HunterOrdinals()
		ps := auth.Pseudonyms(ord)
		f = resolveHunterFilter(f, a, ps)
		own := map[string]bool{}
		for _, c := range a.Companions { own[strings.ToLower(c)] = true }
		var pts []store.Point
		var trunc bool
		switch {
		case len(f.Hunter) == 1 && a.ownsCompanion(strings.ToLower(f.Hunter[0])):
			// filtered to one of the caller's own companions: exact, full history
			p, t, err := s.QueryPoints(f)
			if err != nil { http.Error(w, err.Error(), 500); return }
			pts, trunc = p, t
		case len(f.Hunter) == 1:
			// filtered to a specific OTHER hunter: windowed+capped, pseudonymised
			p, t, err := s.QueryPoints(applyGuestWindowCap(f, time.Now()))
			if err != nil { http.Error(w, err.Error(), 500); return }
			pts, trunc = degradePoints(p, ps, nil), t
		default:
			// unfiltered sub-member view: own companions exact+full history,
			// everyone else windowed+capped+pseudonymised (#Important-1, spec §4)
			others, ot, err := s.QueryPoints(applyGuestWindowCap(f, time.Now()))
			if err != nil { http.Error(w, err.Error(), 500); return }
			var rest []store.Point
			for _, p := range others {
				if !own[strings.ToLower(p.HunterPubkey)] { rest = append(rest, p) }
			}
			pseudo := degradePoints(rest, ps, nil)
			var ownRows []store.Point
			ownTrunc := false
			for c := range own {
				of := f
				of.Hunter, of.From, of.Limit = []string{c}, "", 0
				rows, t, err := s.QueryPoints(of)
				if err != nil { http.Error(w, err.Error(), 500); return }
				ownRows = append(ownRows, rows...)
				if t { ownTrunc = true }
			}
			pts, trunc = append(ownRows, pseudo...), ot || ownTrunc
		}
		writeJSON(w, map[string]any{"points": pts, "truncated": trunc})
	})
	mux.HandleFunc("/api/heatmap", func(w http.ResponseWriter, r *http.Request) {
		a := AuthOf(r)
		// z is one zoom, or two as "a,b" (#742): the website draws two cell
		// sizes at a time and asks for both at once, so the rows are queried
		// once and binned into each size. One zoom keeps the old answer shape.
		zs := heatmapZooms(r.URL.Query().Get("z"))
		if len(zs) > 2 { http.Error(w, "at most two zooms", http.StatusBadRequest); return }
		f := filterFrom(r, ignore)
		var ps auth.Pseudonyms
		sub := !a.AtLeast("member")
		// Whether the per-cell hunter list is withheld (#440). Not simply
		// `sub`: a hunter filtered to their own companion is exact by contract,
		// real name included.
		anon := false
		asked := f
		if sub {
			ord, _ := s.HunterOrdinals()
			ps = auth.Pseudonyms(ord)
			f = resolveHunterFilter(f, a, ps)
			ownFull := len(f.Hunter) == 1 && a.ownsCompanion(strings.ToLower(f.Hunter[0]))
			anon = !ownFull
			if !ownFull {
				for i := range zs {
					if zs[i] > guestHeatmapMaxZ { zs[i] = guestHeatmapMaxZ }
				}
				// Deliberately NOT windowed (#440) unless narrowed to one hunter. The 24h clamp that used to
				// sit here made a first-time visitor land on a blank map in any
				// area nobody had driven that day, hiding everything the project
				// has mapped from exactly the person deciding whether to join.
				// Safe because this response is an aggregate: coordinates are
				// snapped and identities dropped before any of it reaches a
				// cell. /api/points keeps its own clamp (applyGuestWindowCap) --
				// an all-time points scatter is both less legible and more
				// identifying than the hex.
				if len(f.Hunter) > 0 {
					// Narrowed to one other hunter it is no aggregate any more.
					f = applyGuestWindowCap(f, time.Now())
				} else {
					f = snapBBox(f)
				}
			}
		}
		f.Limit = heatmapCap
		pts, trunc, err := s.QueryPoints(f)
		if err != nil { http.Error(w, err.Error(), 500); return }
		if sub {
			own := map[string]bool{}
			for _, c := range a.Companions { own[c] = true }
			// The caller's own rows are served exactly, so they keep the box
			// as it was asked for.
			kept := pts[:0]
			for _, p := range pts {
				if !own[p.HunterPubkey] || inBBox(asked, p) { kept = append(kept, p) }
			}
			pts = degradePoints(kept, ps, own)
		}
		coversFrom := ""
		if trunc { coversFrom = oldestRxAt(pts) }
		// One aggregation per size, not two: this used to build the full
		// heatmap and then throw it away for the anonymous one on every guest
		// request, which is the traffic the unwindowed view exists to serve.
		bin := func(res int) query.FeatureCollection {
			fc := query.Heatmap(pts, res)
			if anon { fc = query.HeatmapAnon(pts, res) }
			fc.Truncated = trunc
			fc.CoversFrom = coversFrom
			return fc
		}
		if len(zs) == 1 {
			writeJSON(w, bin(geo.ResForZoom(zs[0])))
			return
		}
		// Sizes the caller's ceiling folds into one are answered once.
		layers := []heatmapLayer{}
		for _, z := range zs {
			res := geo.ResForZoom(z)
			if len(layers) > 0 && layers[len(layers)-1].Res == res { continue }
			layers = append(layers, heatmapLayer{Res: res, FeatureCollection: bin(res)})
		}
		writeJSON(w, map[string]any{"layers": layers})
	})
	mux.HandleFunc("/api/hunters", func(w http.ResponseWriter, r *http.Request) {
		a := AuthOf(r)
		f := filterFrom(r, ignore)
		hs, err := s.Hunters(f.From, f.To, f.Ignore)
		if err != nil { http.Error(w, err.Error(), 500); return }
		if !a.AtLeast("member") {
			ord, _ := s.HunterOrdinals()
			ps := auth.Pseudonyms(ord)
			own := map[string]bool{}
			for _, c := range a.Companions { own[strings.ToLower(c)] = true }
			// Everyone else only when they were out in the guest window: who
			// was out in a past hour, next to the anonymous heatmap of that
			// hour, says where they were.
			g := applyGuestWindowCap(f, time.Now())
			recent, err := s.Hunters(g.From, g.To, g.Ignore)
			if err != nil { http.Error(w, err.Error(), 500); return }
			shown := []store.Hunter{}
			for _, h := range hs { if own[h.Pubkey] { shown = append(shown, h) } }
			for _, h := range recent { if !own[h.Pubkey] { shown = append(shown, h) } }
			sort.SliceStable(shown, func(i, j int) bool { return shown[i].Count > shown[j].Count })
			hs = pseudonymiseHunters(shown, ps, own)
		}
		writeJSON(w, map[string]any{"hunters": hs})
	})
	mux.HandleFunc("/api/version", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]string{"server": version.Version})
	})
	// CoreScope mobile-observer points (extra optional map layers). src selects
	// the layer: advert (zero-hop nodes) or rxlog (last-hop repeaters).
	mux.HandleFunc("/api/observer-points", func(w http.ResponseWriter, r *http.Request) {
		if !AuthOf(r).AtLeast("member") { writeErr(w, 403, "forbidden"); return }
		if cs == nil { // feature disabled (no CoreScope DB configured)
			writeJSON(w, map[string]any{"points": []store.ObserverPoint{}})
			return
		}
		q := r.URL.Query()
		src := q.Get("src")
		hk := q.Get("heard_key")
		if hk == "" && src != "advert" && src != "rxlog" {
			http.Error(w, "src must be advert or rxlog (or provide heard_key)", 400)
			return
		}
		limit := 0
		if n, err := strconv.Atoi(q.Get("limit")); err == nil { limit = n }
		pts, err := cs.ObserverPoints(src, hk, q.Get("from"), q.Get("to"), limit)
		if err != nil { http.Error(w, err.Error(), 500); return }
		writeJSON(w, map[string]any{"points": pts})
	})
	if deps == nil { return }
	if deps.Auth != nil {
		mux.HandleFunc("/api/auth/me", deps.Auth.Me)
		mux.HandleFunc("/api/auth/register", deps.Auth.Register)
		mux.HandleFunc("/api/auth/login", deps.Auth.Login)
		mux.HandleFunc("/api/auth/logout", deps.Auth.Logout)
		mux.HandleFunc("/api/auth/link-companion", deps.Auth.LinkCompanion)
		mux.HandleFunc("/api/auth/companion-challenge", deps.Auth.CompanionChallenge)
		mux.HandleFunc("/api/auth/reset-request", deps.Auth.ResetRequest)
		mux.HandleFunc("/api/auth/reset", deps.Auth.Reset)
	}
	if deps.Nodes != nil {
		mux.HandleFunc("/api/nodes/positions", deps.Nodes.Positions)
	}
	if deps.Resolve != nil {
		mux.HandleFunc("/api/resolve", deps.Resolve.Resolve)
	}
	if deps.Admin != nil {
		mux.HandleFunc("/api/admin/users", deps.Admin.Users)
		mux.HandleFunc("/api/admin/users/", deps.Admin.UserPatch) // trailing slash → {id}
		mux.HandleFunc("/api/admin/audit", deps.Admin.Audit)
	}
}
