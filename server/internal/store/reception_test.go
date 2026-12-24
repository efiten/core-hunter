package store

import (
	"bytes"
	"crypto/ed25519"
	"encoding/hex"
	"errors"
	"strconv"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/efiten/core-hunter/server/internal/meshpacket"
)

const samplePayload = `{
 "origin_id":"aabb","origin":"hunter-1","timestamp":"2026-06-29T10:00:00Z",
 "type":"PACKET","direction":"rx","raw":"0500114a00112233445566","SNR":-3.5,"RSSI":-92,
 "is_direct":true,"hops":0,"sender_key":"a1","sender_keylen":1,"sender_role":"",
 "packet_type":"Response","gps":{"lat":51.0,"lon":4.0,"acc_m":8.0}
}`

func TestParsePayloadMapsAllFields(t *testing.T) {
	r, err := ParsePayload("meshcore/hunter/aabb/packets", []byte(samplePayload), "2026-06-29T10:00:01Z")
	if err != nil {
		t.Fatalf("ParsePayload: %v", err)
	}
	if r.HunterPubkey != "aabb" || r.HunterName != "hunter-1" {
		t.Fatalf("hunter fields wrong: %+v", r)
	}
	if !r.IsDirect || r.Hops != 0 || r.SNR != -3.5 || r.RSSI != -92 {
		t.Fatalf("signal/axis fields wrong: %+v", r)
	}
	if r.Raw != responseRaw || r.PacketType != "Response" || r.Lat != 51.0 {
		t.Fatalf("payload fields wrong: %+v", r)
	}
	if r.IngestedAt != "2026-06-29T10:00:01Z" || r.MQTTTopic == "" {
		t.Fatalf("ingest meta wrong: %+v", r)
	}
}

func TestInsertRoundTrip(t *testing.T) {
	st, err := Open(":memory:")
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()
	r, _ := ParsePayload("meshcore/hunter/aabb/packets", []byte(samplePayload), "2026-06-29T10:00:01Z")
	if err := st.Insert(r); err != nil {
		t.Fatalf("Insert: %v", err)
	}
	var n int
	if err := st.db.QueryRow(`SELECT count(*) FROM hunter_receptions WHERE is_direct=1`).Scan(&n); err != nil {
		t.Fatalf("query: %v", err)
	}
	if n != 1 {
		t.Fatalf("rows=%d want 1", n)
	}
}

func TestInsertRawRoundTrip(t *testing.T) {
	st, err := Open(":memory:")
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()
	if err := st.InsertRaw("t", "body", "now", "oops"); err != nil {
		t.Fatalf("InsertRaw: %v", err)
	}
	var payload, errMsg string
	if err := st.db.QueryRow(`SELECT payload, error FROM raw_messages WHERE topic='t'`).Scan(&payload, &errMsg); err != nil {
		t.Fatalf("query: %v", err)
	}
	if payload != "body" || errMsg != "oops" {
		t.Fatalf("got payload=%q error=%q", payload, errMsg)
	}
}

func TestParsePayloadSenderFields(t *testing.T) {
	body := []byte(`{"origin_id":"aa","timestamp":"2026-12-01T10:00:00.000Z","raw":"1500aa00112233445566778899","is_direct":true,"hops":0,
	  "sender_kind":"channel_name","sender_id":"Spammer","sender_label":"Spammer","channel_name":"public",
	  "packet_type":"GroupText","gps":{"lat":1,"lon":2}}`)
	r, err := ParsePayload("meshcore/hunter/aa/packets", body, "2026-12-01T10:00:01Z")
	if err != nil {
		t.Fatalf("ParsePayload: %v", err)
	}
	if r.SenderKind != "channel_name" || r.SenderID != "Spammer" || r.SenderLabel != "Spammer" || r.ChannelName != "public" {
		t.Fatalf("sender fields: %+v", r)
	}
}

func TestInsertSenderFieldsRoundTrip(t *testing.T) {
	st, _ := Open(":memory:")
	defer st.Close()
	r, _ := ParsePayload("meshcore/hunter/aa/packets", []byte(`{"origin_id":"aa","timestamp":"2026-12-01T10:00:00.000Z","raw":"0500114a00112233445566","is_direct":true,"hops":0,"sender_kind":"direct_hash","sender_id":"4a","sender_label":"4a","packet_type":"Response","gps":{"lat":1,"lon":2}}`), "2026-12-01T10:00:01Z")
	if err := st.Insert(r); err != nil {
		t.Fatalf("Insert: %v", err)
	}
	var kind, id string
	if err := st.db.QueryRow(`SELECT sender_kind, sender_id FROM hunter_receptions ORDER BY id DESC LIMIT 1`).Scan(&kind, &id); err != nil {
		t.Fatalf("scan: %v", err)
	}
	if kind != "direct_hash" || id != "4a" {
		t.Fatalf("got %q %q", kind, id)
	}
}

// #346: an absent or null acc_m must stay distinguishable from a real 0 —
// stored as SQL NULL rather than as the most accurate row in the table.
func TestParsePayloadKeepsUnknownAccuracyDistinctFromZero(t *testing.T) {
	cases := []struct {
		name string
		gps  string
		want *float64
	}{
		{"real value", `{"lat":1,"lon":2,"acc_m":8.5}`, f64(8.5)},
		{"explicit zero", `{"lat":1,"lon":2,"acc_m":0}`, f64(0)},
		{"explicit null", `{"lat":1,"lon":2,"acc_m":null}`, nil},
		{"absent key", `{"lat":1,"lon":2}`, nil},
	}
	for _, c := range cases {
		body := []byte(`{"origin_id":"aa","timestamp":"2026-12-01T10:00:00.000Z","raw":"00","gps":` + c.gps + `}`)
		r, err := ParsePayload("meshcore/hunter/aa/packets", body, "2026-12-01T10:00:01Z")
		if err != nil {
			t.Fatalf("%s: ParsePayload: %v", c.name, err)
		}
		switch {
		case c.want == nil && r.PosAccM != nil:
			t.Fatalf("%s: want unknown accuracy, got %v", c.name, *r.PosAccM)
		case c.want != nil && r.PosAccM == nil:
			t.Fatalf("%s: want %v, got unknown", c.name, *c.want)
		case c.want != nil && *r.PosAccM != *c.want:
			t.Fatalf("%s: want %v, got %v", c.name, *c.want, *r.PosAccM)
		}
	}
}

func TestInsertStoresUnknownAccuracyAsNULL(t *testing.T) {
	st, err := Open(":memory:")
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()
	// Both parses are checked: if ParsePayload ever started rejecting a
	// payload without acc_m, an ignored error would leave a zero Reception
	// whose PosAccM is nil anyway, and this test would still pass.
	unknown, err := ParsePayload("meshcore/hunter/aa/packets", []byte(`{"origin_id":"aa","timestamp":"2026-12-01T10:00:00.000Z","raw":"00","gps":{"lat":1,"lon":2}}`), "2026-12-01T10:00:01Z")
	if err != nil {
		t.Fatalf("ParsePayload (unknown accuracy): %v", err)
	}
	known, err := ParsePayload("meshcore/hunter/bb/packets", []byte(`{"origin_id":"bb","timestamp":"2026-12-01T10:00:00.000Z","raw":"00","gps":{"lat":1,"lon":2,"acc_m":12}}`), "2026-12-01T10:00:01Z")
	if err != nil {
		t.Fatalf("ParsePayload (known accuracy): %v", err)
	}
	for _, r := range []Reception{unknown, known} {
		if err := st.Insert(r); err != nil {
			t.Fatalf("Insert: %v", err)
		}
	}
	var nullRows, zeroRows int
	if err := st.db.QueryRow(`SELECT count(*) FROM hunter_receptions WHERE pos_acc_m IS NULL`).Scan(&nullRows); err != nil {
		t.Fatalf("scan: %v", err)
	}
	if err := st.db.QueryRow(`SELECT count(*) FROM hunter_receptions WHERE pos_acc_m = 0`).Scan(&zeroRows); err != nil {
		t.Fatalf("scan: %v", err)
	}
	if nullRows != 1 || zeroRows != 0 {
		t.Fatalf("null=%d zero=%d, want 1 and 0", nullRows, zeroRows)
	}
}

// A reception without a position is useless to this product — the app itself
// refuses to capture one — so a payload missing lat/lon is a parse failure and
// lands in the dead-letter table, rather than being stored at the null island.
func TestParsePayloadRejectsAMissingPosition(t *testing.T) {
	for _, body := range []string{
		`{"origin_id":"aa","timestamp":"2026-12-01T10:00:00.000Z","raw":"00"}`,
		`{"origin_id":"aa","timestamp":"2026-12-01T10:00:00.000Z","raw":"00","gps":{}}`,
		`{"origin_id":"aa","timestamp":"2026-12-01T10:00:00.000Z","raw":"00","gps":{"lat":1}}`,
		`{"origin_id":"aa","timestamp":"2026-12-01T10:00:00.000Z","raw":"00","gps":{"lon":2}}`,
	} {
		if _, err := ParsePayload("meshcore/hunter/aa/packets", []byte(body), "2026-12-01T10:00:01Z"); err == nil {
			t.Fatalf("want error for %s", body)
		}
	}
}

func f64(v float64) *float64 { return &v }

const advertRaw = "12002168d3f174084ac4d4ab0f10f2e69626894bd732a92fd16c426a2ab1a95fdb633f854e66be472732fcc36e2da5ba9be65e224b37ca3cf831586e0ac598ea576115467cbb4e23691b657d41ad6222a0d7a152416e86371eef03504b91930662969ac53303926a530603656decff4957205768697070696e6768616d202d204f6d6e69"

const obsTopicT = "meshcore/dmc/AABB/wardriver/obs"
const ingT = "2026-11-25T10:00:10Z"

func obsJSON(raw, rssi, extra string) []byte {
	return []byte(`{"v":1,"origin_id":"AABB","rx_at":"2026-11-25T10:00:00.123Z","pub_at":"2026-11-25T10:00:05Z",` +
		`"hash":"h","raw":"` + raw + `","len":10,"packet_type":4,"route":"F","payload_len":8,"path":[],` +
		rssi + `"SNR":6.5,"radio":"x",` + extra + `}`)
}

func TestParsePayloadFoldsCase(t *testing.T) {
	r, err := ParsePayload("meshcore/hunter/AABB/packets", []byte(`{"origin_id":"AABB","timestamp":"2026-12-01T10:00:00.000Z","raw":"0A0B","gps":{"lat":1,"lon":2}}`), "2026-12-01T10:00:01Z")
	if err != nil {
		t.Fatal(err)
	}
	if r.HunterPubkey != "aabb" || r.Raw != "0a0b" || r.Source != SourceSite {
		t.Fatalf("got %+v", r)
	}
}

func TestParseObsMapsTheFields(t *testing.T) {
	body := obsJSON(advertRaw, `"RSSI":-97,`, `"pos":{"lat":51.1,"lon":4.2,"accuracy":4.2,"src":"phone"}`)
	r, err := ParseObs(obsTopicT, body, ingT, "dmc")
	if err != nil {
		t.Fatal(err)
	}
	c := meshpacket.Classify(advertRaw)
	if r.RxAt != "2026-11-25T10:00:00.123Z" || r.RSSI != -97 || r.SNR != 6.5 || r.Lat != 51.1 || r.Lon != 4.2 {
		t.Fatalf("got %+v", r)
	}
	if r.PosAccM == nil || *r.PosAccM != 4.2 || r.MQTTTopic != obsTopicT || r.Source != "dmc" || r.IngestedAt != ingT {
		t.Fatalf("got %+v", r)
	}
	if r.HunterName != "" || r.ChannelName != "" || r.HunterPubkey != "aabb" || r.Raw != advertRaw {
		t.Fatalf("got %+v", r)
	}
	if r.PacketType != c.PacketType || r.Hops != c.Hops || r.IsDirect != c.IsDirect ||
		r.SenderKind != c.SenderKind || r.SenderID != c.SenderID || r.SenderLabel != c.SenderLabel || r.SenderRole != c.SenderRole {
		t.Fatalf("classification differs: %+v vs %+v", r, c)
	}
	if r.SenderKind != "advert_pubkey" {
		t.Fatalf("fixture is not an advert: %+v", r)
	}
	r, err = ParseObs(obsTopicT, obsJSON(advertRaw, `"RSSI":-97,`, `"pos":{"lat":51.1,"lon":4.2}`), ingT, "dmc")
	if err != nil || r.PosAccM != nil {
		t.Fatalf("accuracy absent must be nil: %+v %v", r, err)
	}
}

func TestParseObsFoldsCaseAndRoundsRSSI(t *testing.T) {
	r, err := ParseObs(obsTopicT, obsJSON(strings.ToUpper(advertRaw), `"RSSI":-97.4,`, `"pos":{"lat":1,"lon":2}`), ingT, "dmc")
	if err != nil {
		t.Fatal(err)
	}
	if r.HunterPubkey != "aabb" || r.Raw != advertRaw || r.RSSI != -97 {
		t.Fatalf("got %+v", r)
	}
}

func TestParseObsRefusesMissingSignalOrPosition(t *testing.T) {
	pos := `"pos":{"lat":1,"lon":2}`
	if _, err := ParseObs(obsTopicT, obsJSON("0a", ``, pos), ingT, "dmc"); !errors.Is(err, ErrNoSignal) {
		t.Fatalf("no RSSI: %v", err)
	}
	noSNR := []byte(`{"origin_id":"AABB","rx_at":"2026-11-25T10:00:00.123Z","raw":"0a","RSSI":-90,` + pos + `}`)
	if _, err := ParseObs(obsTopicT, noSNR, ingT, "dmc"); !errors.Is(err, ErrNoSignal) {
		t.Fatalf("no SNR: %v", err)
	}
	if _, err := ParseObs(obsTopicT, obsJSON("0a", `"RSSI":-90,`, `"src":"phone"`), ingT, "dmc"); !errors.Is(err, ErrNoPosition) {
		t.Fatalf("no pos: %v", err)
	}
	if _, err := ParseObs(obsTopicT, obsJSON("0a", `"RSSI":-90,`, `"pos":{"lon":2}`), ingT, "dmc"); !errors.Is(err, ErrNoPosition) {
		t.Fatalf("no lat: %v", err)
	}
	if _, err := ParseObs(obsTopicT, []byte(`{nope`), ingT, "dmc"); err == nil {
		t.Fatal("invalid JSON accepted")
	}
}

func openMem(t *testing.T) *Store {
	t.Helper()
	st, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	return st
}

func TestOpenAddsSourceColumn(t *testing.T) {
	st := openMem(t)
	r, _ := ParsePayload("meshcore/hunter/aabb/packets", []byte(samplePayload), "2026-12-01T10:00:01Z")
	r.Source = ""
	if err := st.Insert(r); err != nil {
		t.Fatal(err)
	}
	var src string
	if err := st.db.QueryRow(`SELECT source FROM hunter_receptions`).Scan(&src); err != nil || src != "site" {
		t.Fatalf("source=%q err=%v", src, err)
	}
}

func dupRow(source, kind, channel, name, ingested string) Reception {
	return Reception{HunterPubkey: "aabb", RxAt: "2026-11-25T10:00:00.123Z", Raw: "0a0b", IngestedAt: ingested,
		Source: source, SenderKind: kind, ChannelName: channel, HunterName: name}
}

type storedRow struct {
	n                                   int
	id                                  int64
	source, kind, channel, name, ingest string
}

func readRow(t *testing.T, st *Store) storedRow {
	t.Helper()
	var o storedRow
	if err := st.db.QueryRow(`SELECT count(*) FROM hunter_receptions`).Scan(&o.n); err != nil {
		t.Fatal(err)
	}
	if err := st.db.QueryRow(`SELECT id, source, coalesce(sender_kind,''), coalesce(channel_name,''), coalesce(hunter_name,''), ingested_at
		FROM hunter_receptions`).Scan(&o.id, &o.source, &o.kind, &o.channel, &o.name, &o.ingest); err != nil {
		t.Fatal(err)
	}
	return o
}

func TestInsertSiteRowReplacesAnExtraBrokerCopy(t *testing.T) {
	st := openMem(t)
	if err := st.Insert(dupRow("dmc", "", "", "", "first")); err != nil {
		t.Fatal(err)
	}
	first := readRow(t, st)
	if err := st.Insert(dupRow("site", "channel_name", "#test", "x", "second")); err != nil {
		t.Fatal(err)
	}
	o := readRow(t, st)
	if o.n != 1 || o.source != "site" || o.kind != "channel_name" || o.channel != "#test" || o.name != "x" ||
		o.id != first.id || o.ingest != "first" {
		t.Fatalf("got %+v", o)
	}
}

func TestInsertExtraBrokerCopyNeverReplacesASiteRow(t *testing.T) {
	st := openMem(t)
	if err := st.Insert(dupRow("site", "channel_name", "#test", "x", "first")); err != nil {
		t.Fatal(err)
	}
	if err := st.Insert(dupRow("dmc", "", "", "", "second")); err != nil {
		t.Fatal(err)
	}
	o := readRow(t, st)
	if o.n != 1 || o.source != "site" || o.kind != "channel_name" || o.channel != "#test" || o.name != "x" || o.ingest != "first" {
		t.Fatalf("got %+v", o)
	}
}

func TestInsertExtraBrokerCopiesDoNotReplaceEachOther(t *testing.T) {
	st := openMem(t)
	if err := st.Insert(dupRow("dmc", "", "", "", "first")); err != nil {
		t.Fatal(err)
	}
	if err := st.Insert(dupRow("dmc2", "x", "", "", "second")); err != nil {
		t.Fatal(err)
	}
	o := readRow(t, st)
	if o.n != 1 || o.source != "dmc" || o.kind != "" {
		t.Fatalf("got %+v", o)
	}
}

func TestParseObsRefusesOriginNotMatchingTopic(t *testing.T) {
	body := obsJSON("0a", `"RSSI":-90,`, `"pos":{"lat":1,"lon":2}`)
	for _, topic := range []string{
		"meshcore/dmc/CCDD/wardriver/obs",
		"meshcore/dmc/AABB/wardriver",
		"meshcore/dmc/AABB/other/obs",
		"x/meshcore/dmc/AABB/wardriver/obs",
		"t",
	} {
		if _, err := ParseObs(topic, body, ingT, "dmc"); !errors.Is(err, ErrOriginNotTopic) {
			t.Fatalf("topic %q: %v", topic, err)
		}
	}
	empty := []byte(`{"origin_id":"","rx_at":"2026-11-25T10:00:00.123Z","raw":"0a","RSSI":-90,"SNR":1,"pos":{"lat":1,"lon":2}}`)
	if _, err := ParseObs("meshcore/dmc//wardriver/obs", empty, ingT, "dmc"); !errors.Is(err, ErrOriginNotTopic) {
		t.Fatalf("empty origin: %v", err)
	}
	if _, err := ParseObs(obsTopicT, empty, ingT, "dmc"); !errors.Is(err, ErrOriginNotTopic) {
		t.Fatalf("empty origin, good topic: %v", err)
	}
	if r, err := ParseObs("meshcore/dmc/aabb/wardriver/obs", body, ingT, "dmc"); err != nil || r.HunterPubkey != "aabb" {
		t.Fatalf("case-insensitive match: %+v %v", r, err)
	}
	if _, err := ParseObs(obsTopicT, body, ingT, "dmc"); err != nil {
		t.Fatalf("upper-case topic and origin: %v", err)
	}
}

func TestParseObsNormalizesRxAt(t *testing.T) {
	for in, want := range map[string]string{
		"2026-11-25T09:34:56.789Z":      "2026-11-25T09:34:56.789Z",
		"2026-11-25T10:34:56.789+01:00": "2026-11-25T09:34:56.789Z",
		"2026-11-25T09:34:56Z":          "2026-11-25T09:34:56.000Z",
	} {
		body := []byte(`{"origin_id":"AABB","rx_at":"` + in + `","raw":"0a","RSSI":-90,"SNR":1,"pos":{"lat":1,"lon":2}}`)
		r, err := ParseObs(obsTopicT, body, ingT, "dmc")
		if err != nil || r.RxAt != want {
			t.Fatalf("%s: got %q %v want %q", in, r.RxAt, err, want)
		}
	}
	at := func(rx, ing string) error {
		body := []byte(`{"origin_id":"AABB","rx_at":"` + rx + `","raw":"0a","RSSI":-90,"SNR":1,"pos":{"lat":1,"lon":2}}`)
		_, err := ParseObs(obsTopicT, body, ing, "dmc")
		return err
	}
	if err := at("yesterday", ingT); !errors.Is(err, ErrBadRxAt) {
		t.Fatalf("unparseable: %v", err)
	}
	if err := at("2026-11-25T10:11:00Z", "2026-11-25T10:00:00Z"); !errors.Is(err, ErrBadRxAt) {
		t.Fatalf("11 min ahead: %v", err)
	}
	if err := at("2026-11-25T10:09:00Z", "2026-11-25T10:00:00Z"); err != nil {
		t.Fatalf("9 min ahead: %v", err)
	}
	if err := at("2026-11-25T10:00:00Z", "garbage"); err == nil {
		t.Fatal("bad ingestedAt accepted")
	}
}

func TestPositionOffTheGlobeIsRefused(t *testing.T) {
	const pk = "aa"
	for _, c := range []struct{ lat, lon string }{{"1e307", "4"}, {"91", "4"}, {"51", "-181"}} {
		_, err := ParsePayload("meshcore/hunter/"+pk+"/packets", []byte(`{"origin_id":"`+pk+`","timestamp":"2026-12-01T10:00:00.000Z","raw":"00","gps":{"lat":`+c.lat+`,"lon":`+c.lon+`}}`), "2026-12-01T10:00:01Z")
		if !errors.Is(err, ErrNoPosition) {
			t.Errorf("site %s,%s: got %v, want ErrNoPosition", c.lat, c.lon, err)
		}
		_, err = ParseObs("meshcore/hunter/"+pk+"/wardriver/obs", []byte(`{"origin_id":"`+pk+`","rx_at":"2026-12-01T10:00:00.000Z","raw":"00","RSSI":-90,"SNR":1,"pos":{"lat":`+c.lat+`,"lon":`+c.lon+`}}`), "2026-12-01T10:00:01Z", "x")
		if !errors.Is(err, ErrNoPosition) {
			t.Errorf("obs %s,%s: got %v, want ErrNoPosition", c.lat, c.lon, err)
		}
	}
}

func TestRawMessagesAreCapped(t *testing.T) {
	st, _ := Open(":memory:")
	defer st.Close()
	defer func(n int) { rawMessagesKeep = n }(rawMessagesKeep)
	rawMessagesKeep = 10
	for i := 0; i < 25; i++ {
		st.InsertRaw("t", strconv.Itoa(i), "now", "x")
	}
	var n int
	var first string
	st.db.QueryRow(`SELECT count(*), min(CAST(payload AS INTEGER)) FROM raw_messages`).Scan(&n, &first)
	if n != 10 || first != "15" {
		t.Fatalf("%d rows from %s, want the newest 10, from 15", n, first)
	}
}

func siteBody(origin, at string) []byte {
	return []byte(`{"origin_id":"` + origin + `","timestamp":"` + at + `","raw":"00","gps":{"lat":1,"lon":2}}`)
}

func TestParsePayloadRefusesOriginNotMatchingTopic(t *testing.T) {
	const at, ing = "2026-12-01T10:00:00.000Z", "2026-12-01T10:00:01Z"
	for _, c := range []struct{ topic, origin string }{
		{"meshcore/hunter/ccdd/packets", "aabb"},
		{"meshcore/hunter//packets", ""},
		{"meshcore/hunter/aabb/packets", ""},
		{"meshcore/hunter/aabb/packets/extra", "aabb"},
		{"other/hunter/aabb/packets", "aabb"},
		{"meshcore/client/aabb/packets", "aabb"},
		{"meshcore/hunter/aabb/status", "aabb"},
	} {
		if _, err := ParsePayload(c.topic, siteBody(c.origin, at), ing); !errors.Is(err, ErrOriginNotTopic) {
			t.Errorf("%s from %q: got %v, want ErrOriginNotTopic", c.topic, c.origin, err)
		}
	}
	if r, err := ParsePayload("meshcore/hunter/aabb/packets", siteBody("AABB", at), ing); err != nil || r.HunterPubkey != "aabb" {
		t.Errorf("case must not matter: %+v, %v", r, err)
	}
}

func TestParsePayloadChecksAndNormalizesTheTime(t *testing.T) {
	const topic, ing = "meshcore/hunter/aabb/packets", "2026-12-01T10:00:00Z"
	for _, at := range []string{"9999-01-01T00:00:00.000Z", "2026-12-01T10:11:00.000Z", "yesterday", ""} {
		if _, err := ParsePayload(topic, siteBody("aabb", at), ing); !errors.Is(err, ErrBadRxAt) {
			t.Errorf("%q: got %v, want ErrBadRxAt", at, err)
		}
	}
	for in, want := range map[string]string{
		"2026-12-01T09:59:59.123Z":      "2026-12-01T09:59:59.123Z",
		"2026-12-01T10:09:00.000Z":      "2026-12-01T10:09:00.000Z",
		"2026-07-01T10:00:00Z":          "2026-07-01T10:00:00.000Z", // queued for months: still welcome
		"2026-12-01T10:30:00.000+01:00": "2026-12-01T09:30:00.000Z",
	} {
		if r, err := ParsePayload(topic, siteBody("aabb", in), ing); err != nil || r.RxAt != want {
			t.Errorf("%q: got %q, %v, want %q", in, r.RxAt, err, want)
		}
	}
}

// A site row takes over what the broker copy could not say (names, channel);
// the measurement and the place stay as first stored.
func TestInsertSiteRowKeepsTheMeasurementOfTheFirstCopy(t *testing.T) {
	st := openMem(t)
	first := dupRow("dmc", "", "", "", "first")
	first.Lat, first.Lon, first.SNR, first.RSSI, first.MQTTTopic = 52.1, 4.3, 4.5, -91, "obs"
	second := dupRow("site", "channel_name", "#test", "x", "second")
	second.Lat, second.Lon, second.SNR, second.RSSI, second.MQTTTopic = 10, 20, 12, -20, "packets"
	first.PosAccM, second.PosAccM = f64(8), f64(1)
	for _, r := range []Reception{first, second} {
		if err := st.Insert(r); err != nil {
			t.Fatal(err)
		}
	}
	var lat, lon, snr, acc float64
	var rssi int
	var topic, name string
	if err := st.db.QueryRow(`SELECT lat,lon,pos_acc_m,snr,rssi,mqtt_topic,hunter_name FROM hunter_receptions`).Scan(&lat, &lon, &acc, &snr, &rssi, &topic, &name); err != nil {
		t.Fatal(err)
	}
	if lat != 52.1 || lon != 4.3 || acc != 8 || snr != 4.5 || rssi != -91 || topic != "obs" || name != "x" {
		t.Fatalf("got %v,%v acc %v snr %v rssi %v %s %q", lat, lon, acc, snr, rssi, topic, name)
	}
}

const (
	groupTextRaw = "1500aa00112233445566778899"
	responseRaw  = "0500114a00112233445566"
	traceRaw     = "2600010203040000000000"
	textRaw      = "0900114a00112233445566"
	ackRaw       = "0d0001020304"
)

// The frame says who sent it. The body is believed only for what the app alone
// can know: the name inside a channel message it could decrypt, and which of
// its own asks a reply answers.
func TestParsePayloadReadsTheSenderFromTheFrame(t *testing.T) {
	key := "4a" + strings.Repeat("ab", 31)
	advert, groupText := meshpacket.Classify(advertRaw), meshpacket.Classify(groupTextRaw)
	for _, c := range []struct {
		name, raw, body            string
		kind, id, label, role, chn string
		direct                     bool
	}{
		{"made-up advert identity", responseRaw, `"sender_kind":"advert_pubkey","sender_id":"` + key + `","sender_label":"Fake","sender_role":"Repeater"`,
			"direct_hash", "4a", "4a", "", "", true},
		{"unknown kind with a name", responseRaw, `"sender_kind":"x","sender_id":"` + key + `","sender_label":"Fake"`,
			"direct_hash", "4a", "4a", "", "", true},
		{"channel name", groupTextRaw, `"sender_kind":"channel_name","sender_id":"Bob","sender_label":"Bob","channel_name":"#test"`,
			"channel_name", "Bob", "Bob", "", "#test", true},
		{"channel name on another type", responseRaw, `"sender_kind":"channel_name","sender_id":"Bob","sender_label":"Bob","channel_name":"#test"`,
			"direct_hash", "4a", "4a", "", "", true},
		{"trace reply", traceRaw, `"sender_kind":"trace_reply","sender_id":"` + key + `","sender_label":"Fake"`,
			"trace_reply", key, "", "", "", false},
		{"trace reply, short id", traceRaw, `"sender_kind":"trace_reply","sender_id":"0a1b"`,
			"trace_reply", "0a1b", "", "", "", false},
		{"telemetry reply", responseRaw, `"sender_kind":"telemetry_reply","sender_id":"` + key + `","sender_label":"Fake"`,
			"telemetry_reply", key, "", "", "", true},
		{"channel name with another label", groupTextRaw, `"sender_kind":"channel_name","sender_id":"Bob","sender_label":"Other"`,
			"channel_name", "Bob", "Bob", "", "", true},
		{"channel label without a name", groupTextRaw, `"sender_kind":"channel_name","sender_id":"","sender_label":"Ghost"`,
			"", "", "", "", "", groupText.IsDirect},
		{"channel name on a relayed message", "1541abcd00112233445566", `"sender_kind":"channel_name","sender_id":"Bob","sender_label":"Bob"`,
			"relay", "abcd", "", "", "", true},
		{"channel name on a direct route with hops", "1602aabb00112233445566", `"sender_kind":"channel_name","sender_id":"Bob","sender_label":"Bob"`,
			"", "", "", "", "", false},
		{"trace reply on a text message", "0941abcd01020304", `"sender_kind":"trace_reply","sender_id":"` + key + `"`,
			"relay", "abcd", "", "", "", true},
		{"telemetry reply on a relayed response", "0541abcd114a001122334455", `"sender_kind":"telemetry_reply","sender_id":"` + key + `"`,
			"relay", "abcd", "", "", "", true},
		{"telemetry reply from another key than the frame's", responseRaw, `"sender_kind":"telemetry_reply","sender_id":"` + strings.Repeat("cd", 32) + `"`,
			"direct_hash", "4a", "4a", "", "", true},
		{"anonymous reply", responseRaw, `"sender_kind":"anon_reply","sender_id":"` + key + `"`,
			"anon_reply", key, "", "", "", true},
		{"signed advert with another identity", advertRaw, `"sender_kind":"advert_pubkey","sender_id":"` + key + `","sender_label":"Fake"`,
			advert.SenderKind, advert.SenderID, advert.SenderLabel, advert.SenderRole, "", advert.IsDirect},
		{"trace reply with text for an id", traceRaw, `"sender_kind":"trace_reply","sender_id":"FORGED"`,
			"", "", "", "", "", false},
		{"trace reply, id with text after it", traceRaw, `"sender_kind":"trace_reply","sender_id":"0a1b FORGED"`,
			"", "", "", "", "", false},
		{"trace reply, id with text before it", traceRaw, `"sender_kind":"trace_reply","sender_id":"FORGED 0a1b"`,
			"", "", "", "", "", false},
		{"trace reply, half a byte", traceRaw, `"sender_kind":"trace_reply","sender_id":"0a1b2"`,
			"", "", "", "", "", false},
		{"trace reply, longer than a key", traceRaw, `"sender_kind":"trace_reply","sender_id":"` + key + `ab"`,
			"", "", "", "", "", false},
		{"advert identity on a trace", traceRaw, `"sender_kind":"advert_pubkey","sender_id":"` + key + `"`,
			"", "", "", "", "", false},
		{"advert identity on a channel message", groupTextRaw, `"sender_kind":"advert_pubkey","sender_id":"` + key + `"`,
			"", "", "", "", "", false},
		{"telemetry reply from the relay of a response", "0541abcd114a001122334455", `"sender_kind":"telemetry_reply","sender_id":"abcd` + strings.Repeat("ab", 30) + `"`,
			"relay", "abcd", "", "", "", true},
		{"telemetry reply on a response without a source", "0500114a", `"sender_kind":"telemetry_reply","sender_id":"` + key + `"`,
			"", "", "", "", "", false},
		{"trace reply with a 1-byte id", traceRaw, `"sender_kind":"trace_reply","sender_id":"0a"`,
			"", "", "", "", "", false},
		{"trace reply, upper case", traceRaw, `"sender_kind":"trace_reply","sender_id":"0A1B"`,
			"trace_reply", "0a1b", "", "", "", false},
		{"telemetry reply with text after the first byte", responseRaw, `"sender_kind":"telemetry_reply","sender_id":"4a FORGED"`,
			"direct_hash", "4a", "4a", "", "", true},
		{"channel name on an ack", ackRaw, `"sender_kind":"channel_name","sender_id":"Bob"`,
			"", "", "", "", "", false},
		{"telemetry reply on a text message", textRaw, `"sender_kind":"telemetry_reply","sender_id":"` + key + `"`,
			"direct_hash", "4a", "4a", "", "", true},
		{"anonymous reply without a key", responseRaw, `"sender_kind":"anon_reply","sender_id":"not a key"`,
			"direct_hash", "4a", "4a", "", "", true},
	} {
		body := `{"origin_id":"aa","timestamp":"2026-12-01T10:00:00.000Z","raw":"` + c.raw + `","packet_type":"Bogus","hops":9,"is_direct":true,"gps":{"lat":1,"lon":2},` + c.body + `}`
		r, err := ParsePayload("meshcore/hunter/aa/packets", []byte(body), "2026-12-01T10:00:01Z")
		if err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		if r.SenderKind != c.kind || r.SenderID != c.id || r.SenderLabel != c.label || r.SenderRole != c.role || r.ChannelName != c.chn || r.IsDirect != c.direct {
			t.Errorf("%s: got %s/%s/%q/%s/%s direct=%v", c.name, r.SenderKind, r.SenderID, r.SenderLabel, r.SenderRole, r.ChannelName, r.IsDirect)
		}
		if want := meshpacket.Classify(c.raw); r.PacketType != want.PacketType || r.Hops != want.Hops {
			t.Errorf("%s: got %s, %d hops", c.name, r.PacketType, r.Hops)
		}
	}
}

// What a guest is served per row has to stay small, whatever a message holds.
func TestParsePayloadBoundsTheLabels(t *testing.T) {
	long := strings.Repeat("<", 1200)
	body := `{"origin_id":"aa","origin":"` + long + `","timestamp":"2026-12-01T10:00:00Z","raw":"` + groupTextRaw + `","gps":{"lat":1,"lon":2},` +
		`"sender_kind":"channel_name","sender_id":"` + long + `","channel_name":"` + long + `"}`
	r, err := ParsePayload("meshcore/hunter/aa/packets", []byte(body), "2026-12-01T10:00:01Z")
	if err != nil {
		t.Fatal(err)
	}
	for name, v := range map[string]string{"hunter": r.HunterName, "id": r.SenderID, "label": r.SenderLabel, "channel": r.ChannelName} {
		if len(v) != 184 {
			t.Errorf("%s: %d bytes, want 184", name, len(v))
		}
	}
}

func TestLabelIsCutBetweenCharacters(t *testing.T) {
	if got := clip("a"+strings.Repeat("é", 200), maxLabelBytes); len(got) != 183 || !utf8.ValidString(got) {
		t.Errorf("%d bytes, valid %v", len(got), utf8.ValidString(got))
	}
}

// Each byte of a name that is no UTF-8 is stored as three.
func TestAnAdvertNameIsCutToo(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(nil)
	head := append(append([]byte{}, pub...), 1, 0, 0, 0)
	app := append([]byte{0x81}, bytes.Repeat([]byte{0xff}, 120)...)
	frame := append([]byte{0x11, 0}, head...)
	frame = append(append(frame, ed25519.Sign(priv, append(head, app...))...), app...)
	r, err := ParseObs("meshcore/X/aa/wardriver/obs", []byte(`{"origin_id":"aa","rx_at":"2026-12-01T10:00:00Z","raw":"`+hex.EncodeToString(frame)+
		`","RSSI":-90,"SNR":1,"pos":{"lat":1,"lon":2}}`), "2026-12-01T10:00:01Z", "x")
	if err != nil || r.SenderKind != "advert_pubkey" {
		t.Fatalf("got %q, %v", r.SenderKind, err)
	}
	if n := len(r.SenderLabel); n == 0 || n > maxLabelBytes {
		t.Errorf("label of %d bytes", n)
	}
	r, err = ParsePayload("meshcore/hunter/aa/packets", []byte(`{"origin_id":"aa","timestamp":"2026-12-01T10:00:00Z","raw":"`+hex.EncodeToString(frame)+
		`","RSSI":-90,"SNR":1,"gps":{"lat":1,"lon":2}}`), "2026-12-01T10:00:01Z")
	if err != nil || r.SenderKind != "advert_pubkey" {
		t.Fatalf("own broker: got %q, %v", r.SenderKind, err)
	}
	if n := len(r.SenderLabel); n == 0 || n > maxLabelBytes {
		t.Errorf("own broker: label of %d bytes", n)
	}
}

func TestParseRefusesAFrameLongerThanTheRadioSends(t *testing.T) {
	for _, c := range []struct {
		bytes int
		want  error
	}{{255, nil}, {256, ErrFrameTooLong}} {
		raw := strings.Repeat("15", c.bytes)
		_, err := ParsePayload("meshcore/hunter/aa/packets",
			[]byte(`{"origin_id":"aa","timestamp":"2026-12-01T10:00:00Z","raw":"`+raw+`","gps":{"lat":1,"lon":2}}`), "2026-12-01T10:00:01Z")
		if err != c.want {
			t.Errorf("site, %d bytes: got %v", c.bytes, err)
		}
		_, err = ParseObs("meshcore/X/aa/wardriver/obs",
			[]byte(`{"origin_id":"aa","rx_at":"2026-12-01T10:00:00Z","raw":"`+raw+`","RSSI":-90,"SNR":1,"pos":{"lat":1,"lon":2}}`), "2026-12-01T10:00:01Z", "x")
		if err != c.want {
			t.Errorf("obs, %d bytes: got %v", c.bytes, err)
		}
	}
}
