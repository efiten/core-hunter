package mail

import (
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"net/smtp"
	"net/textproto"
	"strconv"
	"time"
)

type Message struct {
	To      string
	Subject string
	Body    string
}

func link(baseURL, token string) string {
	return baseURL + "/reset.html?token=" + token
}

func BuildSetPassword(baseURL, token string) Message {
	return Message{
		Subject: "Set your Mesh-Hunter password",
		Body: "An account was created for you on Mesh-Hunter.\n\n" +
			"Set your password here (link expires):\n" + link(baseURL, token) + "\n",
	}
}

func BuildReset(baseURL, token string) Message {
	return Message{
		Subject: "Reset your Mesh-Hunter password",
		Body: "A password reset was requested for your Mesh-Hunter account.\n\n" +
			"Reset it here (link expires):\n" + link(baseURL, token) +
			"\n\nIf you did not request this, ignore this email.\n",
	}
}

// BuildMemberVerified closes the loop both surfaces promise: "an admin verifies
// you as a member afterwards" (#530). No link and no token -- there is nothing
// to click, the access simply exists now -- so it names what opened up instead.
func BuildMemberVerified(baseURL string) Message {
	return Message{
		Subject: "You are verified as a Mesh-Hunter member",
		Body: "An admin has verified your Mesh-Hunter account as a member.\n\n" +
			"You now see the full history, hunters by name, and Locate:\n" + baseURL + "\n",
	}
}

type Sender struct {
	Host   string
	Port   int
	User   string
	ApiKey string
	From   string

	roots   *x509.CertPool // the system's when nil
	timeout time.Duration  // for one mail as a whole, 30 s when 0
}

// ErrUnconfirmed is returned when the connection failed after the whole mail was
// handed over: the relay may or may not deliver it.
var ErrUnconfirmed = errors.New("mail handed over, but not confirmed")

// Send returns nil once the relay has accepted the mail. smtp.SendMail does not
// do for this: it also reports an error that comes after that, on QUIT.
func (s *Sender) Send(to string, m Message) error {
	msg := fmt.Sprintf("From: %s\r\nTo: %s\r\nSubject: %s\r\n\r\n%s",
		s.From, to, m.Subject, m.Body)
	timeout := s.timeout
	if timeout == 0 {
		timeout = 30 * time.Second
	}
	deadline := time.Now().Add(timeout)
	conn, err := net.DialTimeout("tcp", net.JoinHostPort(s.Host, strconv.Itoa(s.Port)), timeout)
	if err != nil {
		return err
	}
	defer conn.Close()
	if err := conn.SetDeadline(deadline); err != nil {
		return err
	}
	c, err := smtp.NewClient(conn, s.Host)
	if err != nil {
		return err
	}
	if err := c.Hello("localhost"); err != nil {
		return err // Extension would hide it
	}
	if ok, _ := c.Extension("STARTTLS"); ok {
		if err := c.StartTLS(&tls.Config{ServerName: s.Host, RootCAs: s.roots}); err != nil {
			return err
		}
	}
	if ok, _ := c.Extension("AUTH"); !ok {
		return errors.New("relay does not offer AUTH")
	}
	if err := c.Auth(smtp.PlainAuth("", s.User, s.ApiKey, s.Host)); err != nil {
		return err
	}
	if err := c.Mail(s.From); err != nil {
		return err
	}
	if err := c.Rcpt(to); err != nil {
		return err
	}
	w, err := c.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write([]byte(msg)); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		var reply *textproto.Error
		if errors.As(err, &reply) {
			return err // refused
		}
		return fmt.Errorf("%w: %v", ErrUnconfirmed, err)
	}
	_ = conn.SetDeadline(time.Now().Add(min(timeout, 2*time.Second))) // it is sent
	_ = c.Quit()
	return nil
}
