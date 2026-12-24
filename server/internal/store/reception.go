package store

import (
	"encoding/json"
	"errors"
	"math"
	"regexp"
	"strings"
	"time"

	"github.com/efiten/core-hunter/server/internal/meshpacket"
)

// SourceSite marks a reception that arrived through our own broker, as opposed
// to a copy read from an extra broker.
const SourceSite = "site"

// ErrNoSignal is returned for an obs without RSSI or SNR. A reception that
// carries no signal strength cannot be drawn on the coverage map, and a value
// type would turn the missing figure into 0 dB, a real reading.
var ErrNoSignal = errors.New("obs has no RSSI or SNR")

// ErrNoPosition is returned for a payload that carries no usable position.
// A reception without one is useless to this product — the hunter app refuses
// to capture without a GPS fix — and a value type would silently turn a
// missing lat/lon into 0,0, a real coordinate in the Gulf of Guinea. Callers
// route it to the dead-letter table like any other parse failure (#346).
var ErrNoPosition = errors.New("payload has no usable gps lat/lon")

// validPos refuses what is no place on the globe. A coordinate such as 1e307
// becomes infinite once it is snapped, and JSON cannot carry that.
func validPos(lat, lon float64) bool {
	return lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180
}

// ErrOriginNotTopic is returned for a message whose origin_id is empty or differs
// from the pubkey segment of its topic, or whose topic is not
// meshcore/hunter/<pubkey>/packets on our own broker or
// meshcore/<label>/<pubkey>/wardriver/obs on an extra one. The broker authenticates the topic,
// not the body, so origin_id is only a claim: a publisher could otherwise file
// receptions under another hunter's key.
var ErrOriginNotTopic = errors.New("origin_id does not match its topic")

// ErrBadRxAt is returned for a message whose time does not parse as RFC 3339 or
// lies more than MaxRxAtAhead after the ingest time. Every time filter compares
// strings, and a future-dated row would sit in every guest's 24 h window and
// sort first under every LIMIT.
var ErrBadRxAt = errors.New("reception time is not usable")

const MaxRxAtAhead = 10 * time.Minute

// rxAtLayout is the shape JS toISOString() produces, which is what our own app
// sends, so our own obs stay byte-identical and dedup keeps working.
const rxAtLayout = "2006-01-02T15:04:05.000Z"

// parseRxAt checks a reception time against the ingest time and puts it in
// rxAtLayout. An old one is fine: a phone keeps what it could not send.
func parseRxAt(at, ingestedAt string) (string, error) {
	ing, err := time.Parse(time.RFC3339, ingestedAt)
	if err != nil {
		return "", err
	}
	rx, err := time.Parse(time.RFC3339Nano, at)
	if err != nil || rx.After(ing.Add(MaxRxAtAhead)) {
		return "", ErrBadRxAt
	}
	return rx.UTC().Format(rxAtLayout), nil
}

type Reception struct {
	HunterPubkey string
	HunterName   string
	RxAt         string
	IngestedAt   string
	SNR          float64
	RSSI         int
	Raw          string
	PacketType   string
	SenderKey    string
	SenderKeylen int
	SenderRole   string
	SenderKind   string
	SenderID     string
	SenderLabel  string
	ChannelName  string
	IsDirect     bool
	Hops         int
	Lat          float64
	Lon          float64
	// PosAccM is nil when the hunter reported no accuracy figure, so that
	// "unknown" is stored as SQL NULL instead of as 0 — the most accurate
	// value the column can hold (#346).
	PosAccM   *float64
	MQTTTopic string
	// Source is the broker the reception was read from; empty is stored as
	// SourceSite.
	Source string
}

type payload struct {
	OriginID    string  `json:"origin_id"`
	Origin      string  `json:"origin"`
	Timestamp   string  `json:"timestamp"`
	Raw         string  `json:"raw"`
	SNR         float64 `json:"SNR"`
	RSSI        int     `json:"RSSI"`
	SenderKind  string  `json:"sender_kind"`
	SenderID    string  `json:"sender_id"`
	ChannelName string  `json:"channel_name"`
	// Pointers throughout the gps block: encoding/json leaves a value type at
	// its zero value for both a JSON null and an absent key, which is exactly
	// the distinction that matters here (#346).
	GPS *struct {
		Lat  *float64 `json:"lat"`
		Lon  *float64 `json:"lon"`
		AccM *float64 `json:"acc_m"`
	} `json:"gps"`
}

// ErrFrameTooLong is returned for a frame no radio can have sent.
var ErrFrameTooLong = errors.New("raw is longer than a frame")

// Sizes from the firmware (src/MeshCore.h): MAX_TRANS_UNIT and
// MAX_PACKET_PAYLOAD. A label comes out of one payload or is a name of at most
// 32 bytes, and each one is served again on every request for its row.
const (
	maxFrameHex   = 2 * 255
	maxLabelBytes = 184
)

// nodeIDRe is a public key or a leading part of one, 2 bytes or more.
var nodeIDRe = regexp.MustCompile(`^([0-9a-f]{2}){2,32}$`)

// ParsePayload reads a reception from our own broker. Who sent the frame, its
// type and its hops are read off raw, as ParseObs does; of the body's sender
// only what raw cannot say is used, and only where raw leaves room for it.
func ParsePayload(topic string, body []byte, ingestedAt string) (Reception, error) {
	var p payload
	if err := json.Unmarshal(body, &p); err != nil {
		return Reception{}, err
	}
	seg := strings.Split(topic, "/")
	if len(seg) != 4 || seg[0] != "meshcore" || seg[1] != "hunter" || seg[3] != "packets" ||
		p.OriginID == "" || !strings.EqualFold(p.OriginID, seg[2]) {
		return Reception{}, ErrOriginNotTopic
	}
	if p.GPS == nil || p.GPS.Lat == nil || p.GPS.Lon == nil || !validPos(*p.GPS.Lat, *p.GPS.Lon) {
		return Reception{}, ErrNoPosition
	}
	rxAt, err := parseRxAt(p.Timestamp, ingestedAt)
	if err != nil {
		return Reception{}, err
	}
	if len(p.Raw) > maxFrameHex {
		return Reception{}, ErrFrameTooLong
	}
	raw := strings.ToLower(p.Raw)
	c := meshpacket.Classify(raw)
	r := Reception{
		HunterPubkey: strings.ToLower(p.OriginID),
		HunterName:   clip(p.Origin, maxLabelBytes),
		RxAt:         rxAt,
		IngestedAt:   ingestedAt,
		SNR:          p.SNR,
		RSSI:         p.RSSI,
		Raw:          raw,
		PacketType:   c.PacketType,
		SenderRole:   c.SenderRole,
		SenderKind:   c.SenderKind,
		SenderID:     c.SenderID,
		SenderLabel:  clip(c.SenderLabel, maxLabelBytes),
		IsDirect:     c.IsDirect,
		Hops:         c.Hops,
		Lat:          *p.GPS.Lat,
		Lon:          *p.GPS.Lon,
		PosAccM:      p.GPS.AccM,
		MQTTTopic:    topic,
		Source:       SourceSite,
	}
	if c.PacketType == "GroupText" {
		r.ChannelName = clip(p.ChannelName, maxLabelBytes)
	}
	id := strings.ToLower(p.SenderID)
	switch {
	case p.SenderKind == "channel_name" && p.SenderID != "" && c.PacketType == "GroupText" && c.SenderKind == "" && c.Hops == 0:
		// the name inside a message the app had the channel key for; the app
		// sends it as both id and label
		name := clip(p.SenderID, maxLabelBytes)
		r.SenderKind, r.SenderID, r.SenderLabel, r.IsDirect = p.SenderKind, name, name, true
	case !nodeIDRe.MatchString(id):
	case p.SenderKind == "trace_reply" && c.PacketType == "Trace",
		(p.SenderKind == "telemetry_reply" || p.SenderKind == "anon_reply") && c.PacketType == "Response" &&
			c.SenderKind == "direct_hash" && strings.HasPrefix(id, c.SenderID):
		// an answer to something this app asked, named after the node it asked;
		// a Response carries the first byte of that node's key
		r.SenderKind, r.SenderID, r.SenderLabel, r.SenderRole = p.SenderKind, id, "", ""
	}
	return r, nil
}

// obs is the message a wardrive publisher sends (app/src/wardrive.js buildObs).
// hash, path, route, packet_type and radio are left out on purpose: they are
// all read off raw, or not stored.
type obs struct {
	OriginID string   `json:"origin_id"`
	RxAt     string   `json:"rx_at"`
	Raw      string   `json:"raw"`
	RSSI     *float64 `json:"RSSI"`
	SNR      *float64 `json:"SNR"`
	Pos      *struct {
		Lat      *float64 `json:"lat"`
		Lon      *float64 `json:"lon"`
		Accuracy *float64 `json:"accuracy"`
	} `json:"pos"`
}

// ParseObs reads a wardrive obs from an extra broker. The origin and the raw
// frame are folded to lower case because the keys of the same reception must
// match whatever case a publisher wrote them in, or the copy through the other
// broker would not collapse into one row. The sender is read off raw alone by
// meshpacket.Classify.
func ParseObs(topic string, body []byte, ingestedAt, source string) (Reception, error) {
	var o obs
	if err := json.Unmarshal(body, &o); err != nil {
		return Reception{}, err
	}
	seg := strings.Split(topic, "/")
	if len(seg) != 5 || seg[0] != "meshcore" || seg[3] != "wardriver" || seg[4] != "obs" ||
		o.OriginID == "" || strings.ToLower(o.OriginID) != strings.ToLower(seg[2]) {
		return Reception{}, ErrOriginNotTopic
	}
	if o.Pos == nil || o.Pos.Lat == nil || o.Pos.Lon == nil || !validPos(*o.Pos.Lat, *o.Pos.Lon) {
		return Reception{}, ErrNoPosition
	}
	if o.RSSI == nil || o.SNR == nil {
		return Reception{}, ErrNoSignal
	}
	rxAt, err := parseRxAt(o.RxAt, ingestedAt)
	if err != nil {
		return Reception{}, err
	}
	if len(o.Raw) > maxFrameHex {
		return Reception{}, ErrFrameTooLong
	}
	raw := strings.ToLower(o.Raw)
	c := meshpacket.Classify(raw)
	return Reception{
		HunterPubkey: strings.ToLower(o.OriginID),
		RxAt:         rxAt,
		IngestedAt:   ingestedAt,
		SNR:          *o.SNR,
		RSSI:         int(math.Round(*o.RSSI)),
		Raw:          raw,
		PacketType:   c.PacketType,
		SenderKind:   c.SenderKind,
		SenderID:     c.SenderID,
		SenderLabel:  clip(c.SenderLabel, maxLabelBytes),
		SenderRole:   c.SenderRole,
		IsDirect:     c.IsDirect,
		Hops:         c.Hops,
		Lat:          *o.Pos.Lat,
		Lon:          *o.Pos.Lon,
		PosAccM:      o.Pos.Accuracy,
		MQTTTopic:    topic,
		Source:       source,
	}, nil
}
