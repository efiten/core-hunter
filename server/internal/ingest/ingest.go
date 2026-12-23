package ingest

import (
	"log"

	"github.com/efiten/core-hunter/server/internal/store"
)

type Store interface {
	Insert(store.Reception) error
	InsertRaw(topic, payload, receivedAt, errMsg string) error
}

func Handle(s Store, topic string, body []byte, now func() string) error {
	return handle(s, topic, body, now, store.ParsePayload)
}

// HandleObs ingests a wardrive obs read from an extra broker; source is the
// broker's id and is stored with the reception (#735).
func HandleObs(s Store, source, topic string, body []byte, now func() string) error {
	return handle(s, topic, body, now, func(topic string, body []byte, ts string) (store.Reception, error) {
		return store.ParseObs(topic, body, ts, source)
	})
}

// A reception is a frame of a few hundred bytes plus short labels, a topic is a
// prefix plus a public key. Anything larger is not kept, not even as a dead
// letter: storing it is the cost to avoid.
const (
	maxBodyBytes  = 4 << 10
	maxTopicBytes = 256
)

func handle(s Store, topic string, body []byte, now func() string,
	parse func(topic string, body []byte, ts string) (store.Reception, error)) error {
	if len(body) > maxBodyBytes || len(topic) > maxTopicBytes {
		log.Printf("ingest: dropped %.80q: topic of %d bytes, body of %d bytes", topic, len(topic), len(body))
		return nil
	}
	ts := now()
	r, err := parse(topic, body, ts)
	if err != nil {
		return deadLetter(s, topic, body, ts, "parse: "+err.Error())
	}
	if r.Raw == "" || r.RxAt == "" {
		return deadLetter(s, topic, body, ts, "missing raw or rx_at")
	}
	if ierr := s.Insert(r); ierr != nil {
		if rerr := s.InsertRaw(topic, string(body), ts, "insert: "+ierr.Error()); rerr != nil {
			return rerr
		}
		return ierr
	}
	return nil
}

// deadLetter parks an unusable message in raw_messages AND says so in the log.
// The table has no reader anywhere in the repo and Handle returns nil once the
// row is stored, so without this a publisher sending unusable payloads at
// packet rate is completely silent: every message is acked, nothing is
// plotted, and no log line points at the cause (#346).
func deadLetter(s Store, topic string, body []byte, ts, reason string) error {
	log.Printf("ingest: dead-lettered %s: %s", topic, reason)
	return s.InsertRaw(topic, string(body), ts, reason)
}
