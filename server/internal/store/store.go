package store

import (
	"database/sql"
	"strings"

	"github.com/efiten/core-hunter/server/internal/meshpacket"
	_ "modernc.org/sqlite"
)

type Store struct{ db *sql.DB }

const schema = `
CREATE TABLE IF NOT EXISTS hunter_receptions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  hunter_pubkey TEXT NOT NULL,
  hunter_name   TEXT,
  rx_at         TEXT NOT NULL,
  ingested_at   TEXT NOT NULL,
  snr           REAL,
  rssi          INTEGER,
  raw           TEXT NOT NULL,
  packet_type   TEXT,
  sender_key    TEXT,
  sender_keylen INTEGER,
  sender_role   TEXT,
  sender_kind   TEXT,
  sender_id     TEXT,
  sender_label  TEXT,
  channel_name  TEXT,
  is_direct     INTEGER NOT NULL,
  hops          INTEGER NOT NULL,
  lat           REAL,
  lon           REAL,
  pos_acc_m     REAL,
  mqtt_topic    TEXT
);
CREATE INDEX IF NOT EXISTS idx_recv_rxat   ON hunter_receptions(rx_at);
CREATE INDEX IF NOT EXISTS idx_recv_sender ON hunter_receptions(sender_key);
CREATE INDEX IF NOT EXISTS idx_recv_geo    ON hunter_receptions(lat, lon);
CREATE TABLE IF NOT EXISTS raw_messages (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  topic        TEXT,
  payload      TEXT NOT NULL,
  received_at  TEXT NOT NULL,
  error        TEXT
);
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE,
  email         TEXT,
  password_hash TEXT NOT NULL DEFAULT '',
  role          TEXT NOT NULL DEFAULT 'hunter',
  status        TEXT NOT NULL DEFAULT 'active',
  created_at    TEXT NOT NULL,
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS companions (
  pubkey    TEXT PRIMARY KEY,
  user_id   INTEGER NOT NULL,
  linked_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_companions_user ON companions(user_id);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL,
  remember   INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  ip         TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS tokens (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL,
  purpose    TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at    TEXT
);
CREATE TABLE IF NOT EXISTS audit_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  at            TEXT NOT NULL,
  actor_user_id INTEGER,
  action        TEXT NOT NULL,
  target        TEXT,
  ip            TEXT,
  details       TEXT
);
`

func Open(path string) (*Store, error) {
	dsn := path
	if path != ":memory:" {
		dsn = "file:" + path + "?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)"
	}
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		return nil, err
	}
	for _, col := range []string{"sender_kind", "sender_id", "sender_label", "channel_name", "message_id"} {
		if _, err := db.Exec("ALTER TABLE hunter_receptions ADD COLUMN " + col + " TEXT"); err != nil &&
			!strings.Contains(err.Error(), "duplicate column name") {
			return nil, err
		}
	}
	// The meshpacket.MessageIDVersion that gave the row its message_id (#510).
	// A row stored before this column reads 0: nothing recorded which decoder
	// read it, so the first start after the column arrives reads its refused
	// rows once more.
	if _, err := db.Exec("ALTER TABLE hunter_receptions ADD COLUMN message_id_version INTEGER NOT NULL DEFAULT 0"); err != nil &&
		!strings.Contains(err.Error(), "duplicate column name") {
		return nil, err
	}
	// Which broker a reception was read from; every row stored before the
	// column came through our own.
	if _, err := db.Exec("ALTER TABLE hunter_receptions ADD COLUMN source TEXT NOT NULL DEFAULT 'site'"); err != nil &&
		!strings.Contains(err.Error(), "duplicate column name") {
		return nil, err
	}
	// message_id groups every relayed copy of one transmission, so it wants an
	// index for the same reason sender_key has one: it is what a filter narrows
	// on. Created after the column, and IF NOT EXISTS so a restart is cheap.
	if _, err := db.Exec("CREATE INDEX IF NOT EXISTS idx_recv_message ON hunter_receptions(message_id)"); err != nil {
		return nil, err
	}
	st := &Store{db: db}
	if err := st.enforceReceptionIdentity(); err != nil {
		return nil, err
	}
	if err := st.backfillMessageIDs(); err != nil {
		return nil, err
	}
	return st, nil
}

// enforceReceptionIdentity makes storing a reception idempotent.
//
// MQTT QoS 1 is at-least-once BY DEFINITION -- the broker may redeliver, and
// mqtt.js resends its own inflight messages on reconnect -- so a consumer that
// is not idempotent is a consumer that is wrong. This one never was, and on
// 2026-08-24 that cost a hunt: one reception was published 303 times over 44
// minutes on a flaky mobile link, and all 303 landed as rows. They sat at one
// position, so the map carried a hotspot made of a single packet. Across 30
// days, 9.7% of all rows were exact duplicates.
//
// The key is (hunter_pubkey, rx_at, raw), which is safe rather than merely
// convenient: rx_at has millisecond precision and a 30-byte frame at SF7 needs
// about 46 ms of airtime, so one hunter cannot genuinely receive the identical
// frame twice inside the same millisecond. Two different frames sharing a
// timestamp differ in `raw` and are kept. Same shape as CoreScope's own
// UNIQUE(rx_pubkey, heard_key, rx_at).
//
// Existing duplicates have to go first or the index cannot be created. The
// lowest id is kept -- the first arrival, whose ingested_at is the honest one.
// This deletes rows, which is why it is narrow: byte-identical frames from one
// hunter at one millisecond carry no information the survivor does not.
//
// The same key also joins a reception to its copy through an extra broker, and
// there the first arrival does not always win: a row from our own broker
// takes over the names, sender and channel of the extra-broker copy (Insert). The app's classification knows the
// channel and the replies it asked for, the server's classification of the raw
// frame does not, so the site row is the one with more in it.
func (s *Store) enforceReceptionIdentity() error {
	if _, err := s.db.Exec(`DELETE FROM hunter_receptions WHERE id NOT IN (
		SELECT MIN(id) FROM hunter_receptions GROUP BY hunter_pubkey, rx_at, raw
	)`); err != nil {
		return err
	}
	_, err := s.db.Exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_recv_identity
		ON hunter_receptions(hunter_pubkey, rx_at, raw)`)
	return err
}

// backfillMessageIDs fills the column for rows stored before it existed. Every
// row keeps its raw frame, so this is a decode rather than a guess -- and it
// has to happen for the feature to be usable at all: a filter that only works
// on traffic captured after the deploy is no use to someone reviewing the hunt
// they did last night, which is exactly when it is wanted.
//
// One pass per decoder version. A frame the decoder refuses (a TRACE, or a
// truncated one) gets the empty string rather than staying NULL, so it is not
// re-examined on every restart. But the empty string also covers "the decoder
// could not read it then", so the row keeps the version that refused it, and a
// later version reads it again (#510). Otherwise a decoder fix would reach only
// the traffic stored after it, which is the case this pass exists to prevent.
func (s *Store) backfillMessageIDs() error {
	rows, err := s.db.Query(`SELECT id, raw FROM hunter_receptions
		WHERE message_id IS NULL OR (message_id = '' AND message_id_version < ?)`, meshpacket.MessageIDVersion)
	if err != nil {
		return err
	}
	type row struct {
		id  int64
		raw string
	}
	var todo []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.id, &r.raw); err != nil {
			rows.Close()
			return err
		}
		todo = append(todo, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	if len(todo) == 0 {
		return nil
	}

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	stmt, err := tx.Prepare(`UPDATE hunter_receptions SET message_id = ?, message_id_version = ? WHERE id = ?`)
	if err != nil {
		tx.Rollback()
		return err
	}
	for _, r := range todo {
		id, _ := meshpacket.MessageID(r.raw) // "" when it cannot be read; stored as such
		if _, err := stmt.Exec(id, meshpacket.MessageIDVersion, r.id); err != nil {
			stmt.Close()
			tx.Rollback()
			return err
		}
	}
	stmt.Close()
	return tx.Commit()
}

func (s *Store) Insert(r Reception) error {
	// Computed here rather than trusted from the payload: it is derived from the
	// raw frame the row already carries, so a publisher cannot get it wrong and
	// the app needs no change to benefit.
	messageID, _ := meshpacket.MessageID(r.Raw)
	if r.Source == "" {
		r.Source = SourceSite
	}
	// A site row takes over the row an extra broker stored first, never the
	// reverse. It brings the names, the sender, the channel and the
	// classification; id, ingested_at, message_id, signal, position and topic
	// stay as first stored. Any other source
	// is ignored when the key exists, so the first arrival keeps it. Signal and
	// position are the same reception's, so there is nothing to take over there.
	verb, tail := "INSERT OR IGNORE", ""
	if r.Source == SourceSite {
		verb = "INSERT"
		tail = ` ON CONFLICT(hunter_pubkey, rx_at, raw) DO UPDATE SET
		  hunter_name=excluded.hunter_name, packet_type=excluded.packet_type,
		  sender_key=excluded.sender_key, sender_keylen=excluded.sender_keylen, sender_role=excluded.sender_role,
		  sender_kind=excluded.sender_kind, sender_id=excluded.sender_id, sender_label=excluded.sender_label,
		  channel_name=excluded.channel_name, is_direct=excluded.is_direct, hops=excluded.hops,
		  source=excluded.source
		  WHERE hunter_receptions.source <> 'site'`
	}
	_, err := s.db.Exec(
		verb+` INTO hunter_receptions
		 (hunter_pubkey,hunter_name,rx_at,ingested_at,snr,rssi,raw,packet_type,
		  sender_key,sender_keylen,sender_role,sender_kind,sender_id,sender_label,channel_name,
		  is_direct,hops,lat,lon,pos_acc_m,mqtt_topic,message_id,message_id_version,source)
		 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`+tail,
		r.HunterPubkey, r.HunterName, r.RxAt, r.IngestedAt, r.SNR, r.RSSI, r.Raw, r.PacketType,
		r.SenderKey, r.SenderKeylen, r.SenderRole, r.SenderKind, r.SenderID, r.SenderLabel, r.ChannelName,
		b2i(r.IsDirect), r.Hops, r.Lat, r.Lon, r.PosAccM, r.MQTTTopic, messageID, meshpacket.MessageIDVersion, r.Source,
	)
	return err
}

// rawMessagesKeep is how many dead letters are kept, the newest ones.
var rawMessagesKeep = 10000

func (s *Store) InsertRaw(topic, payload, receivedAt, errMsg string) error {
	if _, err := s.db.Exec(
		`INSERT INTO raw_messages (topic, payload, received_at, error) VALUES (?,?,?,?)`,
		topic, payload, receivedAt, errMsg,
	); err != nil {
		return err
	}
	_, err := s.db.Exec(`DELETE FROM raw_messages WHERE id <= (SELECT max(id) FROM raw_messages) - ?`, rawMessagesKeep)
	return err
}

func (s *Store) Close() error { return s.db.Close() }

func b2i(b bool) int {
	if b {
		return 1
	}
	return 0
}
