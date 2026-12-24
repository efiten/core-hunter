package store

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/efiten/core-hunter/server/internal/meshpacket"
)

// The Amsterdam flood of 2026-08-24, as it was actually stored: one message
// heard four times with a growing path, plus a second message from the same
// flood heard once. Real frames, so the ids these produce are the ids the
// backfill will write over the live store.
const (
	msgA4  = "0822480000040426a364fc64fd478be84632b802c7498e0db5334d2910e2"
	msgA5  = "0822480000050426a36431fc64fd478be84632b802c7498e0db5334d2910e2"
	msgA6  = "0822480000060426a3641c57fc64fd478be84632b802c7498e0db5334d2910e2"
	msgA6b = "0822480000060426a3643124fc64fd478be84632b802c7498e0db5334d2910e2"
	msgB8  = "0886c0000008150c287e99644c9a5107765f7144c2bbc36cc7e8f19af9b8"
)

func floodStore(t *testing.T) *Store {
	t.Helper()
	st, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC().Format(time.RFC3339)
	// Note the sender fields: empty, exactly as the live rows are. A 1-byte
	// path hash is refused by the classifier, so this traffic has no sender at
	// all -- which is what makes message_id the only handle it has.
	for _, r := range []struct {
		raw  string
		hops int
		rssi int
	}{
		{msgA4, 4, -106}, {msgA5, 5, -112}, {msgA6, 6, -104}, {msgA6b, 6, -100},
		{msgB8, 8, -92},
	} {
		if err := st.Insert(Reception{
			HunterPubkey: "aaaa", RxAt: now, Raw: r.raw, Hops: r.hops, RSSI: r.rssi,
			PacketType: "TextMessage", Lat: 52.3645, Lon: 4.8331,
		}); err != nil {
			t.Fatal(err)
		}
	}
	return st
}

func ids(t *testing.T, st *Store, f Filter) []int {
	t.Helper()
	f.Limit = 100
	pts, _, err := st.QueryPoints(f)
	if err != nil {
		t.Fatal(err)
	}
	out := make([]int, 0, len(pts))
	for _, p := range pts {
		out = append(out, p.Hops)
	}
	return out
}

func TestMessageFilterGroupsCopiesOfOneTransmission(t *testing.T) {
	// The gap this closes: with no sender there was nothing to filter on, so a
	// hunter watching a flood of 2,707 receptions could not narrow to it at
	// all. Four of these five rows are one message; the fifth is not.
	st := floodStore(t)
	defer st.Close()

	all := ids(t, st, Filter{})
	if len(all) != 5 {
		t.Fatalf("fixture should hold 5 receptions, got %d", len(all))
	}

	var msgID string
	pts, _, _ := st.QueryPoints(Filter{Limit: 100})
	_ = pts
	// Read the id back out of the store rather than recomputing it here: the
	// point is that Insert wrote the same value the filter looks for.
	row := st.db.QueryRow(`SELECT message_id FROM hunter_receptions WHERE hops = 4`)
	if err := row.Scan(&msgID); err != nil {
		t.Fatal(err)
	}
	if msgID == "" {
		t.Fatal("Insert stored no message_id")
	}

	got := ids(t, st, Filter{Message: msgID})
	if len(got) != 4 {
		t.Fatalf("the four copies of one message: got %d rows %v", len(got), got)
	}
	for _, h := range got {
		if h == 8 {
			t.Fatalf("the other message leaked into the group: %v", got)
		}
	}
}

func TestOriginOnlyKeepsTheShortestPathCopies(t *testing.T) {
	// Within a message the sender's own prefix is common to every copy, and a
	// relay appends. So the fewest hashes is the fewest real forwards -- the
	// copies that ran 19 dB stronger in the median over the real hunt.
	st := floodStore(t)
	defer st.Close()
	got := ids(t, st, Filter{OriginOnly: true})
	if len(got) != 1 || got[0] != 4 {
		t.Fatalf("only the 4-hash copy should survive, got %v", got)
	}
}

func TestOriginOnlyDropsAMessageHeardOnce(t *testing.T) {
	// A single copy is trivially its own minimum, so calling it a
	// shortest-path copy claims evidence that does not exist. In the real hunt
	// three such singletons at -34 dBm sat 9.4 km from every other clue and
	// would have dragged an estimate with them.
	st := floodStore(t)
	defer st.Close()
	for _, h := range ids(t, st, Filter{OriginOnly: true}) {
		if h == 8 {
			t.Fatal("a message heard once must not count as an origin copy")
		}
	}
}

func TestOriginOnlyTakesTheMinimumWithinTheDriveBeingAskedAbout(t *testing.T) {
	// The minimum has to be over the set in question, not over the whole table:
	// the shortest path seen countrywide is not the shortest path seen tonight.
	// Here a time filter excludes the 4-hash copy, so the 5-hash one becomes the
	// shortest thing this drive heard and has to be promoted.
	st := floodStore(t)
	defer st.Close()
	if _, err := st.db.Exec(`UPDATE hunter_receptions SET rx_at = '2020-01-01T00:00:00Z' WHERE hops = 4`); err != nil {
		t.Fatal(err)
	}
	got := ids(t, st, Filter{OriginOnly: true, From: "2021-01-01T00:00:00Z"})
	if len(got) != 1 || got[0] != 5 {
		t.Fatalf("with the 4-hash copy out of the window, the 5-hash one is the minimum, got %v", got)
	}
}

func TestOriginOnlyTakesTheMinimumInsideTheBoxAndTheWindow(t *testing.T) {
	st := floodStore(t)
	defer st.Close()
	for _, q := range []string{
		`UPDATE hunter_receptions SET lat = 51, lon = 4`,
		`UPDATE hunter_receptions SET rx_at = '2020-01-01T00:00:00Z' WHERE hops = 4`,
		`UPDATE hunter_receptions SET lat = 40 WHERE hops = 5`,
	} {
		if _, err := st.db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	got := ids(t, st, Filter{OriginOnly: true, From: "2021-01-01T00:00:00Z", HasBBox: true, MinLat: 50, MaxLat: 52, MinLon: 3, MaxLon: 5})
	if len(got) != 2 || got[0] != 6 || got[1] != 6 {
		t.Fatalf("want both 6-hash copies, got %v", got)
	}
}

func TestOriginOnlyDoesNotInheritTheHopFilter(t *testing.T) {
	// A hop filter is a display choice, not a description of the drive.
	// Inheriting it into the comparison would leave one copy per message, make
	// every message look heard-once, and empty the result -- so the rule would
	// silently stop working exactly when someone combined the two controls.
	st := floodStore(t)
	defer st.Close()
	six := 6
	got := ids(t, st, Filter{OriginOnly: true, Hops: &six})
	// Nothing survives here, and that is the CORRECT answer: no 6-hash copy is
	// the shortest of its message. What matters is why it is empty -- the
	// comparison ran over all four copies and rejected these two, rather than
	// being starved of anything to compare.
	if len(got) != 0 {
		t.Fatalf("a 6-hash copy is not the shortest of its message, got %v", got)
	}
	four := 4
	if got := ids(t, st, Filter{OriginOnly: true, Hops: &four}); len(got) != 1 {
		t.Fatalf("the 4-hash copy IS the shortest and must survive the same combination, got %v", got)
	}
}

func TestBackfillFillsRowsStoredBeforeTheColumnExisted(t *testing.T) {
	// Someone reviewing last night's hunt is the whole audience for this, so a
	// filter that only works on traffic captured after the deploy is no use.
	st := floodStore(t)
	defer st.Close()
	if _, err := st.db.Exec(`UPDATE hunter_receptions SET message_id = NULL`); err != nil {
		t.Fatal(err)
	}
	if err := st.backfillMessageIDs(); err != nil {
		t.Fatal(err)
	}
	var blank int
	if err := st.db.QueryRow(`SELECT COUNT(*) FROM hunter_receptions WHERE message_id IS NULL`).Scan(&blank); err != nil {
		t.Fatal(err)
	}
	if blank != 0 {
		t.Fatalf("%d rows left without a message_id", blank)
	}
	if got := ids(t, st, Filter{OriginOnly: true}); len(got) != 1 || got[0] != 4 {
		t.Fatalf("after backfill the filter must work the same, got %v", got)
	}
}

func TestUnreadableFrameGetsAnEmptyIDRatherThanNull(t *testing.T) {
	// Otherwise every restart re-examines the same rows forever. Empty also
	// keeps it out of OriginOnly, which is right: a frame we cannot read has
	// no message to be a copy of.
	st := floodStore(t)
	defer st.Close()
	now := time.Now().UTC().Format(time.RFC3339)
	if err := st.Insert(Reception{HunterPubkey: "aaaa", RxAt: now, Raw: "zz", Hops: 0, PacketType: "Raw"}); err != nil {
		t.Fatal(err)
	}
	var id *string
	if err := st.db.QueryRow(`SELECT message_id FROM hunter_receptions WHERE raw = 'zz'`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if id == nil || *id != "" {
		t.Fatalf("want an empty id, got %v", id)
	}
}

// idAndVersion reads what the store holds for one frame.
func idAndVersion(t *testing.T, st *Store, raw string) (*string, int) {
	t.Helper()
	var id *string
	var version int
	if err := st.db.QueryRow(`SELECT message_id, message_id_version FROM hunter_receptions WHERE raw = ?`, raw).Scan(&id, &version); err != nil {
		t.Fatal(err)
	}
	return id, version
}

func TestBackfillRereadsARefusedFrameOnceTheDecoderHasMoved(t *testing.T) {
	// #510: '' meant both "this frame has no cross-copy identity" and "the
	// decoder could not read it then", and the pass never looked again. msgB8 is
	// a frame the decoder reads today, stored as an older decoder would have
	// left it: refused, under the version before this one.
	st := floodStore(t)
	defer st.Close()
	if _, err := st.db.Exec(`UPDATE hunter_receptions SET message_id = '', message_id_version = ? WHERE raw = ?`,
		meshpacket.MessageIDVersion-1, msgB8); err != nil {
		t.Fatal(err)
	}
	if err := st.backfillMessageIDs(); err != nil {
		t.Fatal(err)
	}
	want, _ := meshpacket.MessageID(msgB8)
	id, version := idAndVersion(t, st, msgB8)
	if id == nil || *id != want {
		t.Fatalf("a frame refused by an older decoder must be read again: got %v, want %q", id, want)
	}
	if version != meshpacket.MessageIDVersion {
		t.Fatalf("the row must carry the version that read it: got %d, want %d", version, meshpacket.MessageIDVersion)
	}
}

func TestBackfillLeavesAFrameThisDecoderRefusedAlone(t *testing.T) {
	// The reason '' exists at all: a restart must not re-examine the same rows
	// forever. msgB8 is readable, so if the pass looked at this row it would
	// fill it; staying empty is the proof that it did not look.
	st := floodStore(t)
	defer st.Close()
	if _, err := st.db.Exec(`UPDATE hunter_receptions SET message_id = '', message_id_version = ? WHERE raw = ?`,
		meshpacket.MessageIDVersion, msgB8); err != nil {
		t.Fatal(err)
	}
	if err := st.backfillMessageIDs(); err != nil {
		t.Fatal(err)
	}
	if id, _ := idAndVersion(t, st, msgB8); id == nil || *id != "" {
		t.Fatalf("a row this decoder version already refused must not be read again, got %v", id)
	}
}

func TestARefusedFrameIsStoredUnderTheDecoderVersionThatRefusedIt(t *testing.T) {
	// Both ways a row gets its id: the insert, and the pass over rows stored
	// before the column. Without the version on the row, the next start would
	// take this decoder's refusals for an older one's and read them again.
	st := floodStore(t)
	defer st.Close()
	now := time.Now().UTC().Format(time.RFC3339)
	if err := st.Insert(Reception{HunterPubkey: "aaaa", RxAt: now, Raw: "zz", Hops: 0, PacketType: "Raw"}); err != nil {
		t.Fatal(err)
	}
	if _, version := idAndVersion(t, st, "zz"); version != meshpacket.MessageIDVersion {
		t.Fatalf("insert: got version %d, want %d", version, meshpacket.MessageIDVersion)
	}

	if _, err := st.db.Exec(`UPDATE hunter_receptions SET message_id = NULL, message_id_version = 0 WHERE raw = 'zz'`); err != nil {
		t.Fatal(err)
	}
	if err := st.backfillMessageIDs(); err != nil {
		t.Fatal(err)
	}
	id, version := idAndVersion(t, st, "zz")
	if id == nil || *id != "" || version != meshpacket.MessageIDVersion {
		t.Fatalf("backfill: got id %v version %d, want '' under version %d", id, version, meshpacket.MessageIDVersion)
	}
}

func TestARefusedRowFromBeforeTheVersionColumnIsReadAgain(t *testing.T) {
	// A store that predates the column says nothing about which decoder
	// refused a row. Left at NULL, `version < ?` would never be true for it and
	// no bump would ever reach it, which is #510 again for the oldest rows.
	path := filepath.Join(t.TempDir(), "hunter.db")
	st, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC().Format(time.RFC3339)
	if err := st.Insert(Reception{HunterPubkey: "aaaa", RxAt: now, Raw: msgB8, Hops: 8, PacketType: "TextMessage"}); err != nil {
		t.Fatal(err)
	}
	// The store as it was before this change, holding a refusal for a frame
	// the decoder reads today.
	if _, err := st.db.Exec(`UPDATE hunter_receptions SET message_id = ''`); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec(`ALTER TABLE hunter_receptions DROP COLUMN message_id_version`); err != nil {
		t.Fatal(err)
	}
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}

	st, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	want, _ := meshpacket.MessageID(msgB8)
	if id, _ := idAndVersion(t, st, msgB8); id == nil || *id != want {
		t.Fatalf("a refusal from before the column must be read again: got %v, want %q", id, want)
	}
}

func TestTheUnnamedClassKeepsWhatNothingCouldBeAttributedTo(t *testing.T) {
	// A flood using 1-byte path hashes leaves no sender at all, and on the real
	// hunt that was 2,756 of 3,078 receptions. NoSender used to be the handle
	// for that set; since #535 the unnamed sender-id class is the only one,
	// and it has to keep composing with the origin rule, which is the
	// combination that answers "where is this flood coming from".
	st := floodStore(t)
	defer st.Close()
	now := time.Now().UTC().Format(time.RFC3339)
	// One row that DOES have a sender, so the filter has something to exclude.
	if err := st.Insert(Reception{HunterPubkey: "aaaa", RxAt: now, Raw: msgB8, Hops: 1,
		SenderID: "aabb", SenderKind: "relay", PacketType: "TextMessage", Lat: 52.36, Lon: 4.83}); err != nil {
		t.Fatal(err)
	}
	f := Filter{SenderClasses: []string{"unnamed"}, Limit: 100}
	pts, _, err := st.QueryPoints(f)
	if err != nil {
		t.Fatal(err)
	}
	if len(pts) != 5 {
		t.Fatalf("the five unattributable rows: got %d", len(pts))
	}
	for _, p := range pts {
		if p.SenderID != "" {
			t.Fatalf("a row with a sender leaked in: %q", p.SenderID)
		}
	}
	got := ids(t, st, Filter{SenderClasses: []string{"unnamed"}, OriginOnly: true})
	if len(got) != 1 || got[0] != 4 {
		t.Fatalf("unattributable origin copies: got %v", got)
	}
}

// MQTT QoS 1 is at-least-once by definition, so a consumer that is not
// idempotent is a consumer that is wrong. On 2026-08-24 one reception was
// published 303 times over 44 minutes and all 303 landed as rows, putting a
// hotspot made of a single packet on the map.
func TestStoringOneReceptionTwiceKeepsOneRow(t *testing.T) {
	st, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	r := Reception{HunterPubkey: "aaaa", RxAt: "2026-08-24T20:11:03.315Z", Raw: msgA4,
		Hops: 4, RSSI: -106, PacketType: "TextMessage", Lat: 52.36, Lon: 4.83}
	for i := 0; i < 303; i++ {
		if err := st.Insert(r); err != nil {
			t.Fatalf("redelivery %d must not error: %v", i, err)
		}
	}
	pts, _, err := st.QueryPoints(Filter{Limit: 500})
	if err != nil {
		t.Fatal(err)
	}
	if len(pts) != 1 {
		t.Fatalf("303 redeliveries of one reception: got %d rows, want 1", len(pts))
	}
}

func TestTwoRealReceptionsAreNotCollapsed(t *testing.T) {
	// The key must not be so coarse that it eats real data. Two different
	// frames can share a timestamp -- a burst of BLE frames handled in one turn
	// does exactly that, and 39% of consecutive receptions share an rx_at -- so
	// `raw` is what separates them.
	st, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	const same = "2026-08-24T20:11:03.315Z"
	base := Reception{HunterPubkey: "aaaa", RxAt: same, PacketType: "TextMessage", Lat: 52.36, Lon: 4.83}
	for _, raw := range []string{msgA4, msgA5, msgB8} {
		b := base
		b.Raw = raw
		if err := st.Insert(b); err != nil {
			t.Fatal(err)
		}
	}
	// And the same frame from a DIFFERENT hunter is a second measurement, which
	// is the whole basis for locating anything from more than one position.
	other := base
	other.Raw = msgA4
	other.HunterPubkey = "bbbb"
	if err := st.Insert(other); err != nil {
		t.Fatal(err)
	}
	pts, _, _ := st.QueryPoints(Filter{Limit: 100})
	if len(pts) != 4 {
		t.Fatalf("three frames plus a second hunter: got %d rows, want 4", len(pts))
	}
}

func TestExistingDuplicatesAreClearedOnOpen(t *testing.T) {
	// The live store already holds them -- 9.7% over 30 days -- and the unique
	// index cannot be created while they are there. The lowest id survives:
	// the first arrival, whose ingested_at is the honest one.
	st, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	// Drop the guard first: this reproduces a store written BEFORE it existed,
	// which is the only state the dedupe has to handle. That the plant fails
	// without this is itself the evidence the guard holds.
	if _, err := st.db.Exec(`DROP INDEX idx_recv_identity`); err != nil {
		t.Fatal(err)
	}
	// Bypass Insert to plant duplicates the way they were really stored.
	for i := 0; i < 5; i++ {
		if _, err := st.db.Exec(`INSERT INTO hunter_receptions
			(hunter_pubkey,rx_at,ingested_at,raw,is_direct,hops,lat,lon,packet_type)
			VALUES ('aaaa','2026-08-24T20:11:03.315Z',?,?,0,4,52.36,4.83,'TextMessage')`,
			"2026-08-24T21:2"+string(rune('0'+i))+":00Z", msgA4); err != nil {
			t.Fatal(err)
		}
	}
	// The SAME frame at the same millisecond from a second hunter. That is two
	// measurements from two positions -- the whole basis for locating anything
	// from more than one place -- so a dedupe key without the hunter would
	// throw away exactly the data the network exists to collect.
	if _, err := st.db.Exec(`INSERT INTO hunter_receptions
		(hunter_pubkey,rx_at,ingested_at,raw,is_direct,hops,lat,lon,packet_type)
		VALUES ('bbbb','2026-08-24T20:11:03.315Z','2026-08-24T21:31:00Z',?,0,4,52.40,4.90,'TextMessage')`,
		msgA4); err != nil {
		t.Fatal(err)
	}
	// A DIFFERENT frame at the same millisecond, which really happens: a burst
	// of BLE frames handled in one turn shares a timestamp, and 39% of
	// consecutive receptions do. The dedupe must keep it, so the fixture makes
	// a key that ignored `raw` delete real data instead of duplicates.
	if _, err := st.db.Exec(`INSERT INTO hunter_receptions
		(hunter_pubkey,rx_at,ingested_at,raw,is_direct,hops,lat,lon,packet_type)
		VALUES ('aaaa','2026-08-24T20:11:03.315Z','2026-08-24T21:30:00Z',?,0,8,52.36,4.83,'TextMessage')`,
		msgB8); err != nil {
		t.Fatal(err)
	}
	var before int
	st.db.QueryRow(`SELECT COUNT(*) FROM hunter_receptions`).Scan(&before)
	if before != 7 {
		t.Fatalf("fixture should hold 5 duplicates, a second hunter and a distinct frame, got %d", before)
	}
	if err := st.enforceReceptionIdentity(); err != nil {
		t.Fatal(err)
	}
	var kept int
	var at string
	st.db.QueryRow(`SELECT COUNT(*) FROM hunter_receptions`).Scan(&kept)
	if kept != 3 {
		t.Fatalf("after dedupe: got %d rows, want 3 (one survivor, the second hunter, the distinct frame)", kept)
	}
	st.db.QueryRow(`SELECT ingested_at FROM hunter_receptions WHERE raw = ? AND hunter_pubkey = 'aaaa'`, msgA4).Scan(&at)
	if at != "2026-08-24T21:20:00Z" {
		t.Fatalf("the first arrival should survive, got ingested_at %q", at)
	}
}
