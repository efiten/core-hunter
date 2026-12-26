package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	mqtt "github.com/eclipse/paho.mqtt.golang"
	"github.com/efiten/core-hunter/server/internal/auth"
	"github.com/efiten/core-hunter/server/internal/config"
	"github.com/efiten/core-hunter/server/internal/httpapi"
	"github.com/efiten/core-hunter/server/internal/ingest"
	"github.com/efiten/core-hunter/server/internal/mail"
	"github.com/efiten/core-hunter/server/internal/store"
	"github.com/efiten/core-hunter/server/internal/version"
)

func main() {
	log.Printf("core-hunter ingestor version %s starting", version.Version)

	cfgPath := "config.json"
	if len(os.Args) > 1 {
		cfgPath = os.Args[1]
	}
	cfg, err := config.Load(cfgPath)
	if err != nil {
		log.Fatalf("config: %v", err)
	}

	st, err := store.Open(cfg.DBPath)
	if err != nil {
		log.Fatalf("store: %v", err)
	}

	// Optional read-only CoreScope DB for the observer-points layers. Non-fatal:
	// if it can't be opened, the endpoint just returns empty.
	cs, err := store.OpenCS(cfg.CSDBPath)
	if err != nil {
		log.Printf("corescope db (%s) unavailable, observer layers disabled: %v", cfg.CSDBPath, err)
		cs = nil
	} else if cs != nil {
		log.Printf("corescope db opened read-only: %s", cfg.CSDBPath)
		defer cs.Close()
	}

	if cfg.MQTTClientID == config.DefaultClientID {
		log.Printf("mqttClientId is not set: the MQTT session uses the public default id")
	}
	opts := siteOptions(cfg)
	opts.SetConnectionLostHandler(func(_ mqtt.Client, err error) {
		log.Printf("mqtt connection lost: %v", err)
	})
	opts.SetOnConnectHandler(func(c mqtt.Client) {
		if tok := c.Subscribe(cfg.MQTTTopic, 1, func(_ mqtt.Client, m mqtt.Message) {
			if err := ingest.Handle(st, m.Topic(), m.Payload(), func() string {
				return time.Now().UTC().Format(time.RFC3339)
			}); err != nil {
				log.Printf("ingest error: %v", err)
			}
		}); tok.Wait() && tok.Error() != nil {
			log.Printf("subscribe error: %v", tok.Error())
		} else {
			log.Printf("subscribed to %s", cfg.MQTTTopic)
		}
	})

	client := mqtt.NewClient(opts)

	// --- user management wiring ---
	if cfg.BootstrapAdmin != "" {
		seedAdmin(st, cfg.BootstrapAdmin)
	}
	var mailer httpapi.Mailer
	if cfg.BrevoSmtpHost != "" {
		sender := &mail.Sender{
			Host: cfg.BrevoSmtpHost, Port: cfg.BrevoSmtpPort,
			User: cfg.BrevoUser, ApiKey: cfg.BrevoApiKey, From: cfg.MailFrom,
		}
		mailer = &mailerAdapter{sender: sender, baseURL: cfg.BaseURL}
	}
	limiter := auth.NewRateLimiter(5, time.Minute)
	authAPI := &httpapi.AuthAPI{Store: st, CookieSecure: cfg.CookieSecure, Limiter: limiter, Mailer: mailer, BaseURL: cfg.BaseURL, Prover: auth.NewCompanionProver()}
	adminAPI := &httpapi.AdminAPI{Store: st, Mailer: mailer, BaseURL: cfg.BaseURL}
	resolveAPI := &httpapi.ResolveAPI{Upstreams: cfg.ResolveUpstreams, Client: &http.Client{Timeout: 5 * time.Second}}
	// Longer timeout than the resolve proxy: this fetches the whole registry
	// (~1.3 MB per upstream). It does so on its own loop, at boot and then on a
	// timer, so no visitor's request waits for it (#377, #591).
	nodesAPI := &httpapi.NodesAPI{Upstreams: cfg.NodePositionUpstreams, Client: &http.Client{Timeout: 30 * time.Second}}
	go nodesAPI.Run(context.Background())
	deps := &httpapi.Deps{Auth: authAPI, Admin: adminAPI, Resolve: resolveAPI, Nodes: nodesAPI}

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if client == nil || !client.IsConnected() {
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = w.Write([]byte(`{"status":"mqtt disconnected","version":"` + version.Version + `"}`))
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"ok","version":"` + version.Version + `"}`))
	})
	httpapi.RegisterRoutes(mux, st, cfg.Ignore, cs, deps)
	handler := newHandler(mux, st, cfg)

	go func() {
		if err := http.ListenAndServe(cfg.HTTPAddr, handler); err != nil {
			log.Printf("http server stopped: %v", err)
		}
	}()

	if t := client.Connect(); t.Wait() && t.Error() != nil {
		log.Fatalf("mqtt connect: %v", t.Error())
	}

	// An extra broker that is down must not stop the ingestor: each one is
	// connected, and retried, on its own goroutine.
	var extras []mqtt.Client
	for _, b := range cfg.ExtraBrokers {
		extras = append(extras, connectExtraBroker(b, st))
	}

	log.Printf("ingestor listening on %s, topic %s", cfg.HTTPAddr, cfg.MQTTTopic)

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	<-sigCh
	log.Printf("shutting down")
	client.Disconnect(250)
	for _, c := range extras {
		c.Disconnect(250)
	}
	_ = st.Close()
}

func siteOptions(cfg config.Config) *mqtt.ClientOptions {
	return mqtt.NewClientOptions().
		AddBroker(cfg.MQTTURL).
		SetUsername(cfg.MQTTUsername).
		SetPassword(cfg.MQTTPassword).
		SetClientID(cfg.MQTTClientID).
		SetAutoReconnect(true).
		SetCleanSession(false)
}

func extraOptions(b config.Broker) *mqtt.ClientOptions {
	return mqtt.NewClientOptions().
		AddBroker(b.URL).
		SetUsername(b.Username).
		SetPassword(b.Password).
		SetClientID(b.ClientID).
		SetAutoReconnect(true).
		SetCleanSession(false)
}

// newHandler wraps the routes in what every request passes: the client address
// first, because the session layer and the rate limits use it.
func newHandler(mux http.Handler, st *store.Store, cfg config.Config) http.Handler {
	return httpapi.RealIP(httpapi.WithAuth(mux, st, cfg.CookieSecure), cfg.TrustedProxies)
}

// seedAdmin gives a new install its first admin. Once an active admin exists it
// does nothing, so a role or status an admin took away stays away at a restart.
// It goes by name alone: see config.Config.BootstrapAdmin.
func seedAdmin(st *store.Store, username string) {
	n, err := st.CountActiveAdmins()
	if err != nil {
		log.Printf("bootstrap admin: %v", err)
		return
	}
	if n > 0 {
		return
	}
	u, err := st.UserByUsername(username)
	if err != nil {
		log.Printf("bootstrap admin: %v", err)
		return
	}
	if u == nil || u.Status != "active" {
		log.Printf("bootstrap admin: there is no admin, and %q is not an active account", username)
		return
	}
	if err := st.SetRoleStatus(u.ID, "admin", "active"); err != nil {
		log.Printf("bootstrap admin: %v", err)
	} else {
		log.Printf("bootstrap admin: promoted %q to admin", username)
	}
}

// connectExtraBroker starts a client for one extra broker and returns at once.
// The first connection is retried every 30 s on a goroutine, and each failure
// is logged here: paho's own ConnectRetry logs a refused or unreachable broker
// only at DEBUG, so a wrong password would be silent. Once connected,
// AutoReconnect takes over.
func connectExtraBroker(b config.Broker, st *store.Store) mqtt.Client {
	opts := extraOptions(b)
	opts.SetConnectionLostHandler(func(_ mqtt.Client, err error) {
		log.Printf("mqtt connection lost on %s: %v", b.ID, err)
	})
	opts.SetOnConnectHandler(func(c mqtt.Client) {
		for _, topic := range b.Topics {
			if tok := c.Subscribe(topic, 1, func(_ mqtt.Client, m mqtt.Message) {
				if err := ingest.HandleObs(st, b.ID, m.Topic(), m.Payload(), func() string {
					return time.Now().UTC().Format(time.RFC3339)
				}); err != nil {
					log.Printf("ingest error on %s: %v", b.ID, err)
				}
			}); tok.Wait() && tok.Error() != nil {
				log.Printf("subscribe error on %s: %s: %v", b.ID, topic, tok.Error())
			} else {
				log.Printf("subscribed to %s on %s", topic, b.ID)
			}
		}
	})
	c := mqtt.NewClient(opts)
	go func() {
		for {
			t := c.Connect()
			t.Wait()
			if t.Error() == nil {
				return
			}
			log.Printf("mqtt connect %s: %v", b.ID, t.Error())
			time.Sleep(30 * time.Second)
		}
	}()
	return c
}

// mailerAdapter implements httpapi.Mailer over mail.Sender, building the
// account emails from the configured base URL.
type mailerAdapter struct {
	sender  *mail.Sender
	baseURL string
}

func (m *mailerAdapter) SendSetPassword(to, token string) error {
	return m.sender.Send(to, mail.BuildSetPassword(m.baseURL, token))
}

func (m *mailerAdapter) SendReset(to, token string) error {
	return m.sender.Send(to, mail.BuildReset(m.baseURL, token))
}

func (m *mailerAdapter) SendMemberVerified(to string) error {
	return m.sender.Send(to, mail.BuildMemberVerified(m.baseURL))
}
