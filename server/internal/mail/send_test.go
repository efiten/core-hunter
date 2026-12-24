package mail

import (
	"bufio"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"net"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// relay is an SMTP server for one mail. It answers the end of the data with
// reply, or hangs up there when reply is empty, and hangs up on QUIT. A reply
// that ends in "silent" leaves QUIT unanswered, "silent" alone the data too. With a
// cert it takes nothing but STARTTLS first. ext is what it offers after that.
func relay(t *testing.T, cert *tls.Config, ext, rcpt, reply string) (*Sender, <-chan string) {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	got := make(chan string, 1)
	go func() {
		c, err := l.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		say := func(s string) { c.Write([]byte(s + "\r\n")) }
		say("220 relay")
		secure := cert == nil
		in, data, body := bufio.NewScanner(c), false, ""
		for in.Scan() {
			line := in.Text()
			switch {
			case data && line == ".":
				got <- body
				if reply == "" {
					return
				}
				data = false
				if reply != "silent" {
					say(reply)
				}
			case data:
				body += line + "\n"
			case strings.HasPrefix(line, "EHLO") && !secure:
				say("250-relay")
				say("250 STARTTLS")
			case line == "STARTTLS":
				say("220 go")
				tc := tls.Server(c, cert)
				c, in, secure = tc, bufio.NewScanner(tc), true
			case strings.HasPrefix(line, "EHLO"):
				say("250-relay")
				say("250 " + ext)
			case strings.HasPrefix(line, "AUTH"):
				say("235 ok")
			case strings.HasPrefix(line, "RCPT"):
				say(rcpt)
			case line == "DATA":
				data = true
				say("354 go")
			case line == "QUIT" && !strings.HasSuffix(reply, "silent"):
				return
			case line == "QUIT":
			default:
				say("250 ok")
			}
		}
	}()
	a := l.Addr().(*net.TCPAddr)
	return &Sender{Host: "127.0.0.1", Port: a.Port, User: "u", ApiKey: "k", From: "from@example.org"}, got
}

func TestSendTellsRefusedFromUnconfirmed(t *testing.T) {
	for _, c := range []struct {
		name, rcpt, reply string
		fails, unsure     bool
	}{
		{"accepted, then hangs up on QUIT", "250 ok", "250 queued", false, false},
		{"refused after the data", "250 ok", "554 no", true, false},
		{"hangs up before the answer", "250 ok", "", true, true},
		{"recipient refused", "550 no", "250 queued", true, false},
	} {
		s, got := relay(t, nil, "AUTH PLAIN", c.rcpt, c.reply)
		err := s.Send("to@example.org", Message{Subject: "S", Body: "hello\n"})
		if (err != nil) != c.fails || errors.Is(err, ErrUnconfirmed) != c.unsure {
			t.Errorf("%s: got %v", c.name, err)
		}
		if c.rcpt == "250 ok" {
			if b := <-got; !strings.Contains(b, "To: to@example.org") || !strings.Contains(b, "hello") {
				t.Errorf("%s: relay got %q", c.name, b)
			}
		}
	}
}

func TestSendUsesTLSWhenOffered(t *testing.T) {
	web := httptest.NewTLSServer(nil) // for its certificate
	defer web.Close()
	s, _ := relay(t, web.TLS, "AUTH PLAIN", "250 ok", "250 queued")
	if err := s.Send("to@example.org", Message{Body: "x"}); err == nil {
		t.Error("sent to a relay with an unknown certificate")
	}
	s, got := relay(t, web.TLS, "AUTH PLAIN", "250 ok", "250 queued")
	s.roots = x509.NewCertPool()
	s.roots.AddCert(web.Certificate())
	if err := s.Send("to@example.org", Message{Body: "x"}); err != nil {
		t.Fatal(err)
	}
	<-got
}

func TestSendStopsWhenTheRelayTakesNoLogin(t *testing.T) {
	s, _ := relay(t, nil, "8BITMIME", "250 ok", "250 queued")
	if err := s.Send("to@example.org", Message{Body: "x"}); err == nil || !strings.Contains(err.Error(), "AUTH") {
		t.Errorf("got %v", err)
	}
}

// fixedRelay sends greeting, answers every line with reply and never closes.
func fixedRelay(t *testing.T, greeting, reply string) *Sender {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	go func() {
		c, err := l.Accept()
		if err != nil {
			return
		}
		t.Cleanup(func() { c.Close() })
		c.Write([]byte(greeting))
		for in := bufio.NewScanner(c); in.Scan(); {
			c.Write([]byte(reply))
		}
	}()
	return &Sender{Host: "127.0.0.1", Port: l.Addr().(*net.TCPAddr).Port, From: "from@example.org"}
}

func TestSendDoesNotWaitForARelayThatHangs(t *testing.T) {
	s := fixedRelay(t, "", "")
	s.timeout = 50 * time.Millisecond
	done := make(chan error, 1)
	go func() { done <- s.Send("to@example.org", Message{Body: "x"}) }()
	select {
	case err := <-done:
		if err == nil || errors.Is(err, ErrUnconfirmed) {
			t.Errorf("got %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("still waiting")
	}
}

func TestSendReportsWhyTheRelayRefusedTheGreeting(t *testing.T) {
	s := fixedRelay(t, "220 relay\r\n", "421 too many connections\r\n")
	if err := s.Send("to@example.org", Message{Body: "x"}); err == nil || !strings.Contains(err.Error(), "too many connections") {
		t.Errorf("got %v", err)
	}
}

func TestSendStopsWaitingAfterTheData(t *testing.T) {
	s, _ := relay(t, nil, "AUTH PLAIN", "250 ok", "silent")
	s.timeout = 200 * time.Millisecond
	if err := s.Send("to@example.org", Message{Body: "x"}); !errors.Is(err, ErrUnconfirmed) {
		t.Errorf("no answer to the data: got %v", err)
	}
	s, _ = relay(t, nil, "AUTH PLAIN", "250 ok", "250 queued, silent")
	start := time.Now()
	if err := s.Send("to@example.org", Message{Body: "x"}); err != nil {
		t.Errorf("no answer to QUIT: got %v", err)
	}
	if d := time.Since(start); d > 10*time.Second {
		t.Errorf("waited %v for an answer to QUIT", d)
	}
}
