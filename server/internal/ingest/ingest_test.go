package ingest

import (
	"bytes"
	"errors"
	"log"
	"os"
	"strings"
	"testing"

	"github.com/efiten/core-hunter/server/internal/store"
)

type fake struct {
	got    []store.Reception
	raws   []rawRow
	insErr error
}
type rawRow struct{ topic, payload, ts, err string }

func (f *fake) Insert(r store.Reception) error {
	if f.insErr != nil {
		return f.insErr
	}
	f.got = append(f.got, r)
	return nil
}
func (f *fake) InsertRaw(topic, payload, ts, errMsg string) error {
	f.raws = append(f.raws, rawRow{topic, payload, ts, errMsg})
	return nil
}

func TestHandleInsertsParsedReception(t *testing.T) {
	f := &fake{}
	body := []byte(`{"origin_id":"aa","timestamp":"2026-12-01T10:00:00.000Z","raw":"1502aabb00112233445566","hops":2,"is_direct":false,"gps":{"lat":1,"lon":2}}`)
	if err := Handle(f, "meshcore/hunter/aa/packets", body, func() string { return "2026-12-01T10:00:01Z" }); err != nil {
		t.Fatalf("Handle: %v", err)
	}
	if len(f.got) != 1 || f.got[0].Hops != 2 || f.got[0].IngestedAt != "2026-12-01T10:00:01Z" {
		t.Fatalf("bad reception: %+v", f.got)
	}
}

func TestHandleParseFailure(t *testing.T) {
	f := &fake{}
	body := []byte(`not json`)
	err := Handle(f, "meshcore/hunter/aa/packets", body, func() string { return "2026-12-01T10:00:01Z" })
	if err != nil {
		t.Fatalf("Handle should return nil (data safe in raw): %v", err)
	}
	if len(f.got) != 0 {
		t.Fatalf("Insert should not be called on parse failure")
	}
	if len(f.raws) != 1 {
		t.Fatalf("InsertRaw should be called once, got %d", len(f.raws))
	}
	if !strings.HasPrefix(f.raws[0].err, "parse:") {
		t.Fatalf("error should have parse: prefix, got %q", f.raws[0].err)
	}
	if f.raws[0].payload != string(body) {
		t.Fatalf("payload mismatch: got %q want %q", f.raws[0].payload, string(body))
	}
}

func TestHandleEmptyRaw(t *testing.T) {
	f := &fake{}
	// valid JSON but missing "raw" field
	body := []byte(`{"origin_id":"aa","timestamp":"2026-12-01T10:00:00.000Z","hops":0,"is_direct":false,"gps":{"lat":1,"lon":2}}`)
	err := Handle(f, "meshcore/hunter/aa/packets", body, func() string { return "2026-12-01T10:00:01Z" })
	if err != nil {
		t.Fatalf("Handle should return nil: %v", err)
	}
	if len(f.got) != 0 {
		t.Fatalf("Insert should not be called")
	}
	if len(f.raws) != 1 || f.raws[0].err != "missing raw" {
		t.Fatalf("unexpected raws: %+v", f.raws)
	}
}

func TestHandleInsertFailure(t *testing.T) {
	insErr := errors.New("db full")
	f := &fake{insErr: insErr}
	body := []byte(`{"origin_id":"aa","timestamp":"2026-12-01T10:00:00.000Z","raw":"1502aabb00112233445566","hops":2,"is_direct":false,"gps":{"lat":1,"lon":2}}`)
	err := Handle(f, "meshcore/hunter/aa/packets", body, func() string { return "2026-12-01T10:00:01Z" })
	if err != insErr {
		t.Fatalf("Handle should surface insert error, got %v", err)
	}
	if len(f.raws) != 1 {
		t.Fatalf("InsertRaw should be called once, got %d", len(f.raws))
	}
	if !strings.HasPrefix(f.raws[0].err, "insert:") {
		t.Fatalf("error should have insert: prefix, got %q", f.raws[0].err)
	}
}

// #346: a payload with no position is dead-lettered rather than stored at 0,0.
func TestHandleDeadLettersAPayloadWithoutAPosition(t *testing.T) {
	f := &fake{}
	body := []byte(`{"origin_id":"aa","timestamp":"2026-12-01T10:00:00.000Z","raw":"00","hops":0,"is_direct":true}`)
	if err := Handle(f, "meshcore/hunter/aa/packets", body, func() string { return "2026-12-01T10:00:01Z" }); err != nil {
		t.Fatalf("Handle: %v", err)
	}
	if len(f.got) != 0 {
		t.Fatalf("Insert should not be called: %+v", f.got)
	}
	if len(f.raws) != 1 || !strings.Contains(f.raws[0].err, "gps") {
		t.Fatalf("want a dead-letter row naming gps, got %+v", f.raws)
	}
}

// A dead-letter row is not observable on its own: raw_messages has no reader
// anywhere in the repo, and Handle returns nil once the row is safely stored,
// so main.go logs nothing. Without a log line an operator sees "no data" with
// nothing pointing at the cause (#346 review).
func TestHandleLogsWhatItDeadLetters(t *testing.T) {
	var buf bytes.Buffer
	log.SetOutput(&buf)
	log.SetFlags(0)
	defer log.SetOutput(os.Stderr)

	f := &fake{}
	body := []byte(`{"origin_id":"aa","timestamp":"2026-12-01T10:00:00.000Z","raw":"00","hops":0,"is_direct":true}`)
	if err := Handle(f, "meshcore/hunter/aa/packets", body, func() string { return "2026-12-01T10:00:01Z" }); err != nil {
		t.Fatalf("Handle: %v", err)
	}
	out := buf.String()
	if !strings.Contains(out, "meshcore/hunter/aa/packets") || !strings.Contains(out, "gps") {
		t.Fatalf("want a log line naming the topic and the reason, got %q", out)
	}
}

func TestHandleLogsNothingForAGoodPayload(t *testing.T) {
	var buf bytes.Buffer
	log.SetOutput(&buf)
	defer log.SetOutput(os.Stderr)

	f := &fake{}
	body := []byte(`{"origin_id":"aa","timestamp":"2026-12-01T10:00:00.000Z","raw":"00","gps":{"lat":1,"lon":2}}`)
	if err := Handle(f, "meshcore/hunter/aa/packets", body, func() string { return "2026-12-01T10:00:01Z" }); err != nil {
		t.Fatalf("Handle: %v", err)
	}
	if buf.Len() != 0 {
		t.Fatalf("want no log output, got %q", buf.String())
	}
}

const obsTopic = "meshcore/hunter/AA/wardriver/obs"

const obsNow = "2026-11-25T10:00:30Z"

func TestHandleObsInsertsAReception(t *testing.T) {
	f := &fake{}
	body := []byte(`{"origin_id":"AA","rx_at":"2026-11-25T10:00:00Z","raw":"00","RSSI":-90,"SNR":5.5,"pos":{"lat":51.1,"lon":4.2,"accuracy":8}}`)
	if err := HandleObs(f, "dmc", obsTopic, body, func() string { return obsNow }); err != nil {
		t.Fatalf("HandleObs: %v", err)
	}
	if len(f.got) != 1 || len(f.raws) != 0 {
		t.Fatalf("want one insert and no dead letter, got %+v / %+v", f.got, f.raws)
	}
	if f.got[0].Source != "dmc" || f.got[0].IngestedAt != obsNow {
		t.Fatalf("source/ingested_at = %q / %q", f.got[0].Source, f.got[0].IngestedAt)
	}
}

func TestHandleObsDeadLettersAnUnusableObs(t *testing.T) {
	f := &fake{}
	noSignal := []byte(`{"origin_id":"AA","rx_at":"2026-11-25T10:00:00Z","raw":"00","SNR":5,"pos":{"lat":51.1,"lon":4.2}}`)
	noRaw := []byte(`{"origin_id":"AA","rx_at":"2026-11-25T10:00:00Z","raw":"","RSSI":-90,"SNR":5,"pos":{"lat":51.1,"lon":4.2}}`)
	for _, b := range [][]byte{noSignal, noRaw} {
		if err := HandleObs(f, "dmc", obsTopic, b, func() string { return obsNow }); err != nil {
			t.Fatalf("HandleObs: %v", err)
		}
	}
	if len(f.got) != 0 {
		t.Fatalf("Insert should not be called: %+v", f.got)
	}
	if len(f.raws) != 2 || !strings.HasPrefix(f.raws[0].err, "parse: ") || f.raws[1].err != "missing raw" {
		t.Fatalf("want parse and missing-raw dead letters, got %+v", f.raws)
	}
}

// Nothing of an oversized message is kept, not even as a dead letter: both
// tables are what it would fill up.
func TestHandleDropsAnOversizedMessage(t *testing.T) {
	good := `{"origin_id":"aa","timestamp":"2026-12-01T10:00:00.000Z","raw":"00","gps":{"lat":1,"lon":2},"origin":"`
	for _, c := range []struct{ name, topic, body string }{
		{"body", "meshcore/hunter/aa/packets", good + strings.Repeat("x", 5000) + `"}`},
		{"unusable body", "meshcore/hunter/aa/packets", strings.Repeat("x", 5000)},
		{"topic", "meshcore/hunter/" + strings.Repeat("a", 300) + "/packets", good + `"}`},
	} {
		f := &fake{}
		if err := Handle(f, c.topic, []byte(c.body), func() string { return "2026-12-01T10:00:01Z" }); err != nil {
			t.Errorf("%s: %v", c.name, err)
		}
		if n := len(f.got) + len(f.raws); n != 0 {
			t.Errorf("%s: %d rows stored, want 0", c.name, n)
		}
	}
}

func TestHandleDeadLettersAnUnusableTime(t *testing.T) {
	for _, at := range []string{"9999-01-01T00:00:00.000Z", "yesterday", ""} {
		f := &fake{}
		body := []byte(`{"origin_id":"aa","timestamp":"` + at + `","raw":"00","gps":{"lat":1,"lon":2}}`)
		if err := Handle(f, "meshcore/hunter/aa/packets", body, func() string { return "2026-12-01T10:00:01Z" }); err != nil {
			t.Fatal(err)
		}
		if len(f.got) != 0 || len(f.raws) != 1 || !strings.Contains(f.raws[0].err, "time") {
			t.Errorf("%q: stored %d, dead letters %+v", at, len(f.got), f.raws)
		}
	}
}
