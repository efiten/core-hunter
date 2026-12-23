package httpapi

import (
	"testing"

	"github.com/efiten/core-hunter/server/internal/store"
)

// Bob's recent row in seedPointsStore stands at 52.11111, 5.22222, which a
// guest is served as 52.11, 5.22. Each pair splits that 0.01 degree cell in two
// along one axis, with the row in one half only.
var splitCellBoxes = []struct{ axis, with, without string }{
	{"lat", "52.106,5.216,52.112,5.224", "52.112,5.216,52.114,5.224"},
	{"lon", "52.106,5.216,52.114,5.223", "52.106,5.223,52.114,5.224"},
}

var aliceHunter = Auth{Role: "hunter", UserID: 1, Username: "alice", Companions: []string{"aaaa"}}

func pointsIn(t *testing.T, st *store.Store, a Auth, q string) int {
	pts, _ := doPointsQ(t, st, a, q)["points"].([]any)
	return len(pts)
}

// A box edge inside a snap cell must not tell a sub-member on which side of it
// a row stands: bisecting that edge gives back the coordinate the snap removed.
func TestBBoxDoesNotSplitASnapCell(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	for _, c := range []struct {
		name  string
		a     Auth
		query string
	}{
		{"guest", Guest(), ""},
		{"guest, one pseudonym", Guest(), "&hunter=h1"},
		{"hunter, someone else's row", aliceHunter, ""},
		{"hunter, one other pseudonym", aliceHunter, "&hunter=h1"},
	} {
		for _, b := range splitCellBoxes {
			for _, box := range []string{b.with, b.without} {
				q := "?z=12&bbox=" + box + c.query
				if n := pointsIn(t, st, c.a, q); n != 1 {
					t.Errorf("%s: points, %s split, bbox %s: got %d rows, want 1", c.name, b.axis, box, n)
				}
				if n := heatmapTotal(t, doHeatmap(t, st, c.a, q)); n != 1 {
					t.Errorf("%s: heatmap, %s split, bbox %s: got count %d, want 1", c.name, b.axis, box, n)
				}
			}
		}
	}
}

// Widening stops at the cell the edge falls in: a box in the next cell over
// must not pick the row up.
func TestBBoxStillExcludesTheNextSnapCell(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	const q = "?z=12&bbox=52.116,5.216,52.124,5.224"
	if n := pointsIn(t, st, Guest(), q); n != 0 {
		t.Errorf("points: got %d rows, want 0", n)
	}
	if n := heatmapTotal(t, doHeatmap(t, st, Guest(), q)); n != 0 {
		t.Errorf("heatmap: got count %d, want 0", n)
	}
}

// Rows the caller is served exactly keep the box as it was asked for.
func TestBBoxStaysExactForExactRows(t *testing.T) {
	st := seedPointsStore(t)
	defer st.Close()
	member := Auth{Role: "member", UserID: 2, Username: "m"}
	bob := Auth{Role: "hunter", UserID: 3, Username: "bob", Companions: []string{"bbbb"}}
	for _, c := range []struct {
		name  string
		a     Auth
		query string
	}{
		{"member", member, ""},
		{"own companion, filtered", bob, "&hunter=bbbb"},
		{"own companion, unfiltered", bob, ""},
	} {
		for _, b := range splitCellBoxes {
			for box, want := range map[string]int{b.with: 1, b.without: 0} {
				q := "?z=12&bbox=" + box + c.query
				if n := pointsIn(t, st, c.a, q); n != want {
					t.Errorf("%s: points, %s split, bbox %s: got %d rows, want %d", c.name, b.axis, box, n, want)
				}
				if n := heatmapTotal(t, doHeatmap(t, st, c.a, q)); n != want {
					t.Errorf("%s: heatmap, %s split, bbox %s: got count %d, want %d", c.name, b.axis, box, n, want)
				}
			}
		}
	}
}
