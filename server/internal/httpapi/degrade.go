package httpapi

import (
	"math"
	"time"

	"github.com/efiten/core-hunter/server/internal/auth"
	"github.com/efiten/core-hunter/server/internal/store"
)

const (
	guestWindow      = 24 * time.Hour
	guestPointCap    = 500
	guestSnapDeg     = 0.01
	guestHeatmapMaxZ = 12
)

func snap(x float64) float64 { return math.Round(x/guestSnapDeg) * guestSnapDeg }

// snapBBox widens the box to whole snap cells. The query compares exact
// coordinates, so a box edge inside a cell would tell the caller on which side
// of it a snapped row really stands. Widened, a row is in when its snapped
// coordinate is, which the caller is served anyway.
func snapBBox(f store.Filter) store.Filter {
	if !f.HasBBox {
		return f
	}
	f.MinLat, f.MaxLat = snap(f.MinLat)-guestSnapDeg/2, snap(f.MaxLat)+guestSnapDeg/2
	f.MinLon, f.MaxLon = snap(f.MinLon)-guestSnapDeg/2, snap(f.MaxLon)+guestSnapDeg/2
	return f
}

func inBBox(f store.Filter, p store.Point) bool {
	return !f.HasBBox || (p.Lat >= f.MinLat && p.Lat <= f.MaxLat && p.Lon >= f.MinLon && p.Lon <= f.MaxLon)
}

func windowFrom(now time.Time) string {
	return now.Add(-guestWindow).UTC().Format(time.RFC3339)
}

// degradePoints degrades every row not owned by the caller: applies window+cap
// upstream (done in the query), then snaps coords and swaps hunter id/name for a
// pseudonym. own = set of the caller's companion pubkeys (nil for guest).
func degradePoints(pts []store.Point, ps auth.Pseudonyms, own map[string]bool) []store.Point {
	out := make([]store.Point, 0, len(pts))
	for _, p := range pts {
		if own[p.HunterPubkey] {
			out = append(out, p)
			continue
		}
		// Off the globe: stored before ingest checked this. Snapping one can
		// give Inf, which JSON cannot carry and which would fail the whole answer.
		if math.Abs(p.Lat) > 90 || math.Abs(p.Lon) > 180 {
			continue
		}
		p.Lat = snap(p.Lat)
		p.Lon = snap(p.Lon)
		p.HunterName = ps.Name(p.HunterPubkey)
		p.HunterPubkey = ps.Token(p.HunterPubkey)
		out = append(out, p)
	}
	return out
}

func pseudonymiseHunters(hs []store.Hunter, ps auth.Pseudonyms, own map[string]bool) []store.Hunter {
	out := make([]store.Hunter, len(hs))
	for i, h := range hs {
		if own[h.Pubkey] {
			out[i] = h
			continue
		}
		out[i] = store.Hunter{Pubkey: ps.Token(h.Pubkey), Name: ps.Name(h.Pubkey), Count: h.Count}
	}
	return out
}
