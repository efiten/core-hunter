package config

import (
	"encoding/json"
	"fmt"
	"net/netip"
	"os"
	"slices"

	"github.com/efiten/core-hunter/server/internal/store"
)

// DefaultClientID is the MQTT client id of an install that sets none. It is
// public: see Config.MQTTClientID.
const DefaultClientID = "core-hunter-ingestor"

type Config struct {
	MQTTURL      string `json:"mqttUrl"`
	MQTTUsername string `json:"mqttUsername"`
	MQTTPassword string `json:"mqttPassword"`
	// MQTTClientID names our session on the broker. The session is persistent
	// and belongs to whoever presents this id: set it to a random string and
	// keep it secret.
	MQTTClientID string `json:"mqttClientId"`
	// MQTTTopic narrows what is read; a topic of another shape than
	// meshcore/hunter/<pubkey>/packets is dead-lettered.
	MQTTTopic string `json:"mqttTopic"`
	DBPath    string `json:"dbPath"`
	HTTPAddr  string `json:"httpAddr"`
	// CSDBPath is the read-only path to the CoreScope meshcore.db (mounted into
	// the container). Empty disables the /api/observer-points endpoint.
	CSDBPath string `json:"csDbPath"`
	// Ignore is a server-side default list of sender_ids excluded from all read
	// endpoints (merged with any per-request ?ignore=). Case-insensitive.
	Ignore []string `json:"ignore"`

	// --- user management (v1.0) ---
	CookieSecure  bool   `json:"cookieSecure"` // default true (see Load)
	BaseURL       string `json:"baseUrl"`      // e.g. https://map.mesh-hunter.eu, for mail links
	BrevoSmtpHost string `json:"brevoSmtpHost"`
	BrevoSmtpPort int    `json:"brevoSmtpPort"`
	BrevoUser     string `json:"brevoUser"`
	BrevoApiKey   string `json:"brevoApiKey"`
	MailFrom      string `json:"mailFrom"`
	// BootstrapAdmin is the username promoted to admin at startup while there is
	// no active admin. Whoever registers that name first gets it: register it
	// before the server is reachable for others, and remove this key once the
	// account is admin.
	BootstrapAdmin   string   `json:"bootstrapAdmin"`
	ResolveUpstreams []string `json:"resolveUpstreams"` // SF7/SF8 resolve URLs proxied by /api/resolve
	// Bulk registry URLs proxied by /api/nodes/positions (#377). Separate from
	// ResolveUpstreams rather than derived from it: the two are sibling paths on
	// the same services today, but deriving one from the other by string surgery
	// would break silently the first time a registry is hosted anywhere else.
	//
	// Two shapes are accepted (#418): our nameresolver's /api/nodes/positions,
	// and a CoreScope /api/nodes, which has no /positions route. A CoreScope URL
	// must carry the ?limit= it should ask for per page — that is what opts it
	// into paging, and it caps a page at 2000 rows.
	NodePositionUpstreams []string `json:"nodePositionUpstreams"`

	// TrustedProxies are the reverse proxies whose X-Forwarded-For is believed,
	// as prefixes: "192.0.2.1/32". Behind a proxy that is not listed, every
	// visitor shares one login rate limit. List only the proxy itself: a client
	// inside a listed range can claim any address.
	TrustedProxies []netip.Prefix `json:"trustedProxies"`

	// ExtraBrokers are other MQTT brokers whose wardrive obs messages are read
	// into hunter_receptions next to our own (#735).
	ExtraBrokers []Broker `json:"extraBrokers"`
}

// Broker is one extra MQTT broker. ID names it in logs and is stored as the
// source of every reception read from it.
type Broker struct {
	ID       string `json:"id"`
	URL      string `json:"url"`
	Username string `json:"username"`
	Password string `json:"password"`
	// ClientID is as Config.MQTTClientID, for this broker. Use another value
	// than there: this broker's operator can read it.
	ClientID string   `json:"clientId"`
	Topics   []string `json:"topics"`
	Format   string   `json:"format"`
}

func Load(path string) (Config, error) {
	c := Config{CookieSecure: true} // default; explicit "cookieSecure":false overrides
	b, err := os.ReadFile(path)
	if err != nil {
		return c, err
	}
	if err := json.Unmarshal(b, &c); err != nil {
		return c, err
	}
	if c.MQTTClientID == "" {
		c.MQTTClientID = DefaultClientID
	}
	for i := range c.ExtraBrokers {
		if b := &c.ExtraBrokers[i]; b.ClientID == "" {
			b.ClientID = DefaultClientID + "-" + b.ID
		}
	}
	if c.MQTTTopic == "" {
		c.MQTTTopic = "meshcore/hunter/+/packets"
	}
	if c.DBPath == "" {
		c.DBPath = "data/hunter.db"
	}
	if c.HTTPAddr == "" {
		c.HTTPAddr = ":8090"
	}
	if err := checkExtraBrokers(c.ExtraBrokers, c.MQTTClientID); err != nil {
		return c, err
	}
	return c, nil
}

func checkExtraBrokers(bs []Broker, siteClientID string) error {
	seen := map[string]bool{}
	for i, b := range bs {
		bad := func(reason string) error {
			return fmt.Errorf("extraBrokers[%d] (%s): %s", i, b.ID, reason)
		}
		switch {
		case b.ID == "":
			return bad("id is empty")
		case b.ID == store.SourceSite:
			return bad(`id "site" is reserved for our own broker`)
		case seen[b.ID]:
			return bad("id is used twice")
		case b.Format != "wardrive":
			return bad(`format must be "wardrive"`)
		case b.URL == "":
			return bad("url is empty")
		case b.ClientID == siteClientID:
			return bad("clientId must differ from mqttClientId")
		case len(b.Topics) == 0 || slices.Contains(b.Topics, ""):
			return bad("topics must list at least one topic")
		}
		seen[b.ID] = true
	}
	return nil
}
