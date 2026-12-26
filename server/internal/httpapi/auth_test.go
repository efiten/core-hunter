package httpapi

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/efiten/core-hunter/server/internal/auth"
	"github.com/efiten/core-hunter/server/internal/mail"
	"github.com/efiten/core-hunter/server/internal/store"
)

func TestAtLeast(t *testing.T) {
	cases := []struct {
		have, need string
		ok         bool
	}{
		{"guest", "hunter", false},
		{"hunter", "hunter", true},
		{"hunter", "member", false},
		{"member", "hunter", true},
		{"admin", "member", true},
		{"admin", "admin", true},
	}
	for _, c := range cases {
		if got := (Auth{Role: c.have}).AtLeast(c.need); got != c.ok {
			t.Fatalf("%s AtLeast %s = %v want %v", c.have, c.need, got, c.ok)
		}
	}
}

func TestResolveAuth(t *testing.T) {
	st, _ := store.Open(":memory:")
	defer st.Close()
	uid, _ := st.CreateUser("alice", "", "h", "member", "active")
	st.LinkCompanion(uid, "aa11")
	tok, _ := auth.NewSessionToken()
	st.CreateSession(auth.HashToken(tok), uid, "h", false, "2099-01-01T00:00:00Z", "1.2.3.4")

	r := httptest.NewRequest("GET", "/api/auth/me", nil)
	r.AddCookie(&http.Cookie{Name: CookieName, Value: tok})
	a, _ := ResolveAuth(st, r, time.Now())
	if a.Role != "member" || a.Username != "alice" || len(a.Companions) != 1 {
		t.Fatalf("resolved auth wrong: %+v", a)
	}

	// no cookie -> guest
	r2 := httptest.NewRequest("GET", "/api/auth/me", nil)
	if g, _ := ResolveAuth(st, r2, time.Now()); g.Role != "guest" {
		t.Fatalf("no cookie should be guest, got %+v", g)
	}

	// disabled user -> guest even with a valid session
	st.SetRoleStatus(uid, "member", "disabled")
	if d, _ := ResolveAuth(st, r, time.Now()); d.Role != "guest" {
		t.Fatalf("disabled user must resolve to guest, got %+v", d)
	}
}

func newAuthAPI(t *testing.T) (*AuthAPI, *store.Store) {
	st, _ := store.Open(":memory:")
	return &AuthAPI{Store: st, CookieSecure: false, Limiter: auth.NewRateLimiter(5, time.Minute), Prover: auth.NewCompanionProver()}, st
}

// companionKey makes a dummy companion keypair; its pubkey is lowercase hex.
func companionKey(t *testing.T) (string, ed25519.PrivateKey) {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return hex.EncodeToString(pub), priv
}

// proofFields answers a fresh challenge for pk with priv, as JSON members to
// splice into a register or link-companion body.
func proofFields(h *AuthAPI, pk string, priv ed25519.PrivateKey) string {
	ch := h.Prover.Challenge(pk, time.Now())
	sig := hex.EncodeToString(ed25519.Sign(priv, auth.ProofMessage(ch)))
	return `"companion_pubkey":"` + pk + `","challenge":"` + ch + `","signature":"` + sig + `"`
}

func TestRegisterThenMe(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	pk, priv := companionKey(t)
	body := `{"username":"alice","password":"correcthorse",` + proofFields(h, pk, priv) + `}`
	w := httptest.NewRecorder()
	h.Register(w, httptest.NewRequest("POST", "/api/auth/register", strings.NewReader(body)))
	if w.Code != 200 {
		t.Fatalf("register code %d body %s", w.Code, w.Body)
	}
	ck := w.Result().Cookies()
	if len(ck) == 0 || ck[0].Name != CookieName {
		t.Fatal("register must set ch_session cookie")
	}
	// pubkey linked, role hunter
	uid, _ := st.UserIDForCompanion(pk)
	if uid == 0 {
		t.Fatal("companion not linked on register")
	}
	// short password rejected
	w2 := httptest.NewRecorder()
	h.Register(w2, httptest.NewRequest("POST", "/api/auth/register",
		strings.NewReader(`{"username":"bob","password":"short","companion_pubkey":"bb"}`)))
	if w2.Code != 400 {
		t.Fatalf("short password should be 400, got %d", w2.Code)
	}
	// duplicate username
	w3 := httptest.NewRecorder()
	h.Register(w3, httptest.NewRequest("POST", "/api/auth/register", strings.NewReader(body)))
	if w3.Code != 409 {
		t.Fatalf("dup username should be 409, got %d", w3.Code)
	}
}

func TestLoginLogout(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	hash, _ := auth.HashPassword("correcthorse")
	uid, _ := st.CreateUser("alice", "", hash, "hunter", "active")
	_ = uid
	// good login
	w := httptest.NewRecorder()
	h.Login(w, httptest.NewRequest("POST", "/api/auth/login",
		strings.NewReader(`{"username":"alice","password":"correcthorse","remember":true}`)))
	if w.Code != 200 || len(w.Result().Cookies()) == 0 {
		t.Fatalf("login failed: %d %s", w.Code, w.Body)
	}
	rememberCk := w.Result().Cookies()[0]
	if rememberCk.MaxAge != 2592000 {
		t.Fatalf("remember cookie should have 30d MaxAge, got %d", rememberCk.MaxAge)
	}
	// bad password
	w2 := httptest.NewRecorder()
	h.Login(w2, httptest.NewRequest("POST", "/api/auth/login",
		strings.NewReader(`{"username":"alice","password":"nope"}`)))
	if w2.Code != 401 {
		t.Fatalf("bad password should be 401, got %d", w2.Code)
	}
	// disabled
	st.SetRoleStatus(uid, "hunter", "disabled")
	w3 := httptest.NewRecorder()
	h.Login(w3, httptest.NewRequest("POST", "/api/auth/login",
		strings.NewReader(`{"username":"alice","password":"correcthorse"}`)))
	if w3.Code != 403 {
		t.Fatalf("disabled should be 403, got %d", w3.Code)
	}
}

type fakeMailer struct{ lastTo, lastToken, kind string }

func (f *fakeMailer) SendSetPassword(to, token string) error {
	f.lastTo, f.lastToken, f.kind = to, token, "set"
	return nil
}
func (f *fakeMailer) SendReset(to, token string) error {
	f.lastTo, f.lastToken, f.kind = to, token, "reset"
	return nil
}
func (f *fakeMailer) SendMemberVerified(to string) error {
	f.lastTo, f.lastToken, f.kind = to, "", "verified"
	return nil
}

func TestResetFlow(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	fm := &fakeMailer{}
	h.Mailer = fm
	h.BaseURL = "https://map.mesh-hunter.eu"
	hash, _ := auth.HashPassword("oldpassword1")
	uid, _ := st.CreateUser("alice", "a@x.eu", hash, "hunter", "active")
	_ = uid

	// request always 204, and a reset mail is sent because the email exists
	w := httptest.NewRecorder()
	h.ResetRequest(w, httptest.NewRequest("POST", "/api/auth/reset-request",
		strings.NewReader(`{"identifier":"a@x.eu"}`)))
	if w.Code != 204 || fm.kind != "reset" || fm.lastToken == "" {
		t.Fatalf("reset-request: code=%d mail=%+v", w.Code, fm)
	}
	// unknown identifier still 204, no crash
	w2 := httptest.NewRecorder()
	h.ResetRequest(w2, httptest.NewRequest("POST", "/api/auth/reset-request",
		strings.NewReader(`{"identifier":"nobody"}`)))
	if w2.Code != 204 {
		t.Fatalf("unknown reset-request must be 204, got %d", w2.Code)
	}
	// consume the token
	w3 := httptest.NewRecorder()
	h.Reset(w3, httptest.NewRequest("POST", "/api/auth/reset",
		strings.NewReader(`{"token":"`+fm.lastToken+`","new_password":"brandnewpass"}`)))
	if w3.Code != 204 {
		t.Fatalf("reset should be 204, got %d %s", w3.Code, w3.Body)
	}
	u, _ := st.UserByUsername("alice")
	if !auth.CheckPassword(u.PasswordHash, "brandnewpass") {
		t.Fatal("password not changed by reset")
	}
	// token cannot be reused
	w4 := httptest.NewRecorder()
	h.Reset(w4, httptest.NewRequest("POST", "/api/auth/reset",
		strings.NewReader(`{"token":"`+fm.lastToken+`","new_password":"anotherpass1"}`)))
	if w4.Code != 400 {
		t.Fatalf("reused token should be 400, got %d", w4.Code)
	}
	// short new password
	h.ResetRequest(httptest.NewRecorder(), httptest.NewRequest("POST", "/api/auth/reset-request",
		strings.NewReader(`{"identifier":"a@x.eu"}`)))
	w5 := httptest.NewRecorder()
	h.Reset(w5, httptest.NewRequest("POST", "/api/auth/reset",
		strings.NewReader(`{"token":"`+fm.lastToken+`","new_password":"short"}`)))
	if w5.Code != 400 {
		t.Fatalf("short password should be 400, got %d", w5.Code)
	}
}

func TestLinkCompanionRequiresAuth(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	// unauthenticated
	w := httptest.NewRecorder()
	h.LinkCompanion(w, httptest.NewRequest("POST", "/api/auth/link-companion",
		strings.NewReader(`{"companion_pubkey":"cc33"}`)))
	if w.Code != 401 {
		t.Fatalf("unauth link should be 401, got %d", w.Code)
	}
	// authenticated via context
	uid, _ := st.CreateUser("alice", "", "h", "hunter", "active")
	pk, priv := companionKey(t)
	r := httptest.NewRequest("POST", "/api/auth/link-companion",
		strings.NewReader(`{`+strings.Replace(proofFields(h, pk, priv), pk, strings.ToUpper(pk), 1)+`}`))
	r = r.WithContext(context.WithValue(r.Context(), authCtxKey,
		Auth{UserID: uid, Username: "alice", Role: "hunter"}))
	w2 := httptest.NewRecorder()
	h.LinkCompanion(w2, r)
	if w2.Code != 200 {
		t.Fatalf("auth link should be 200, got %d", w2.Code)
	}
	if owner, _ := st.UserIDForCompanion(pk); owner != uid { // lowercased
		t.Fatalf("companion not linked (lowercased): %d", owner)
	}
}

func TestLinkCompanionTakenByAnotherUser(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	alice, _ := st.CreateUser("alice", "", "h", "hunter", "active")
	pk, priv := companionKey(t)
	st.LinkCompanion(alice, pk)
	bob, _ := st.CreateUser("bob", "", "h", "hunter", "active")
	r := httptest.NewRequest("POST", "/api/auth/link-companion",
		strings.NewReader(`{`+proofFields(h, pk, priv)+`}`))
	r = r.WithContext(context.WithValue(r.Context(), authCtxKey,
		Auth{UserID: bob, Username: "bob", Role: "hunter"}))
	w := httptest.NewRecorder()
	h.LinkCompanion(w, r)
	if w.Code != 409 || !strings.Contains(w.Body.String(), "companion_taken") {
		t.Fatalf("linking alice's companion as bob: want 409 companion_taken, got %d %s", w.Code, w.Body)
	}
	if owner, _ := st.UserIDForCompanion(pk); owner != alice {
		t.Fatalf("companion moved to user %d, want it to stay with alice (%d)", owner, alice)
	}
}

func TestRegisterWithTakenCompanion(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	alice, _ := st.CreateUser("alice", "", "h", "hunter", "active")
	pk, priv := companionKey(t)
	st.LinkCompanion(alice, pk)
	w := httptest.NewRecorder()
	h.Register(w, httptest.NewRequest("POST", "/api/auth/register",
		strings.NewReader(`{"username":"bob","password":"correcthorse",`+proofFields(h, pk, priv)+`}`)))
	if w.Code != 409 || !strings.Contains(w.Body.String(), "companion_taken") {
		t.Fatalf("registering with alice's companion: want 409 companion_taken, got %d %s", w.Code, w.Body)
	}
	if owner, _ := st.UserIDForCompanion(pk); owner != alice {
		t.Fatalf("companion moved to user %d, want it to stay with alice (%d)", owner, alice)
	}
	if u, _ := st.UserByUsername("bob"); u != nil {
		t.Fatal("a refused registration must not leave an account behind")
	}
}

// A pubkey is public, so naming one must not link it: without the companion's
// own signature over a fresh challenge, register and link-companion refuse.
func TestCompanionLinkRequiresProof(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	pk, priv := companionKey(t)
	_, otherPriv := companionKey(t)
	ch := h.Prover.Challenge(pk, time.Now())
	forged := hex.EncodeToString(ed25519.Sign(otherPriv, auth.ProofMessage(ch)))
	bodies := map[string]string{
		"no proof":              `"companion_pubkey":"` + pk + `"`,
		"signed by another key": `"companion_pubkey":"` + pk + `","challenge":"` + ch + `","signature":"` + forged + `"`,
	}
	for name, fields := range bodies {
		w := httptest.NewRecorder()
		h.Register(w, httptest.NewRequest("POST", "/api/auth/register",
			strings.NewReader(`{"username":"bob","password":"correcthorse",`+fields+`}`)))
		if w.Code != 403 || !strings.Contains(w.Body.String(), "companion_proof_invalid") {
			t.Fatalf("register, %s: want 403 companion_proof_invalid, got %d %s", name, w.Code, w.Body)
		}
		if u, _ := st.UserByUsername("bob"); u != nil {
			t.Fatalf("register, %s: a refused registration must not leave an account behind", name)
		}

		uid, _ := st.CreateUser("carol-"+strings.ReplaceAll(name, " ", "-"), "", "h", "hunter", "active")
		r := httptest.NewRequest("POST", "/api/auth/link-companion", strings.NewReader(`{`+fields+`}`))
		r = r.WithContext(context.WithValue(r.Context(), authCtxKey, Auth{UserID: uid, Role: "hunter"}))
		w2 := httptest.NewRecorder()
		h.LinkCompanion(w2, r)
		if w2.Code != 403 || !strings.Contains(w2.Body.String(), "companion_proof_invalid") {
			t.Fatalf("link, %s: want 403 companion_proof_invalid, got %d %s", name, w2.Code, w2.Body)
		}
	}
	if owner, _ := st.UserIDForCompanion(pk); owner != 0 {
		t.Fatalf("an unproven companion was linked to user %d", owner)
	}
	// and the real companion still gets in
	w := httptest.NewRecorder()
	h.Register(w, httptest.NewRequest("POST", "/api/auth/register",
		strings.NewReader(`{"username":"bob","password":"correcthorse",`+proofFields(h, pk, priv)+`}`)))
	if w.Code != 200 {
		t.Fatalf("register with a valid proof: want 200, got %d %s", w.Code, w.Body)
	}
}

func TestCompanionChallenge(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	pk, priv := companionKey(t)
	w := httptest.NewRecorder()
	h.CompanionChallenge(w, httptest.NewRequest("POST", "/api/auth/companion-challenge",
		strings.NewReader(`{"companion_pubkey":"`+strings.ToUpper(pk)+`"}`)))
	if w.Code != 200 {
		t.Fatalf("challenge: want 200, got %d %s", w.Code, w.Body)
	}
	var out struct {
		Challenge string `json:"challenge"`
	}
	json.NewDecoder(w.Body).Decode(&out)
	sig := hex.EncodeToString(ed25519.Sign(priv, auth.ProofMessage(out.Challenge)))
	if !h.Prover.Verify(pk, out.Challenge, sig, time.Now()) {
		t.Fatal("the served challenge must be answerable by the companion it names")
	}
	w2 := httptest.NewRecorder()
	h.CompanionChallenge(w2, httptest.NewRequest("POST", "/api/auth/companion-challenge",
		strings.NewReader(`{"companion_pubkey":"aa11"}`)))
	if w2.Code != 400 {
		t.Fatalf("challenge for a short pubkey: want 400, got %d", w2.Code)
	}
}

func postJSON(path, body string) *http.Request {
	return httptest.NewRequest("POST", path, strings.NewReader(body))
}

func TestOversizedBodyIsRefused(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	w := httptest.NewRecorder()
	WithAuth(http.HandlerFunc(h.Login), st, false).ServeHTTP(w,
		postJSON("/api/auth/login", `{"username":"`+strings.Repeat("u", 64<<10)+`","password":"x"}`))
	if w.Code != 400 {
		t.Fatalf("got %d, want 400", w.Code)
	}
	if ev, _ := st.ListAudit(10); len(ev) != 0 {
		t.Fatalf("an oversized body must leave no audit row, got %d", len(ev))
	}
}

func sessionFor(st *store.Store, uid int64) *http.Request {
	tok, _ := auth.NewSessionToken()
	u, _ := st.UserByID(uid)
	st.CreateSession(auth.HashToken(tok), uid, u.PasswordHash, true, "2099-01-01T00:00:00Z", "")
	r := httptest.NewRequest("GET", "/api/auth/me", nil)
	r.AddCookie(&http.Cookie{Name: CookieName, Value: tok})
	return r
}

func TestResetEndsExistingSessions(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	uid, _ := st.CreateUser("alice", "", "h", "member", "active")
	other, _ := st.CreateUser("bob", "", "h", "member", "active")
	old, bobs := sessionFor(st, uid), sessionFor(st, other)
	raw, hash, _ := newResetToken()
	st.CreateToken(hash, uid, "reset", "2099-01-01T00:00:00Z")
	w := httptest.NewRecorder()
	h.Reset(w, postJSON("/api/auth/reset", `{"token":"`+raw+`","new_password":"correcthorse"}`))
	if w.Code != 204 {
		t.Fatalf("reset: %d", w.Code)
	}
	if a, _ := ResolveAuth(st, old, time.Now()); a.Role != "guest" {
		t.Error("a session from before the reset must be over")
	}
	if a, _ := ResolveAuth(st, bobs, time.Now()); a.Role != "member" {
		t.Error("someone else's session must stay")
	}
}

func TestDisableEndsSessionsForGood(t *testing.T) {
	_, st := newAuthAPI(t)
	defer st.Close()
	uid, _ := st.CreateUser("alice", "", "h", "member", "active")
	old := sessionFor(st, uid)
	adm := &AdminAPI{Store: st}
	for _, status := range []string{"disabled", "active"} {
		w := httptest.NewRecorder()
		adm.UserPatch(w, adminReq("PATCH", "/api/admin/users/"+itoa(uid), `{"status":"`+status+`"}`, Auth{UserID: 99, Role: "admin"}))
		if w.Code != 204 {
			t.Fatalf("%s: %d", status, w.Code)
		}
	}
	if a, _ := ResolveAuth(st, old, time.Now()); a.Role != "guest" {
		t.Error("a session from before the disable must not come back")
	}
}

func TestSessionHasAMaximumAge(t *testing.T) {
	_, st := newAuthAPI(t)
	defer st.Close()
	uid, _ := st.CreateUser("alice", "", "h", "member", "active")
	r := sessionFor(st, uid)
	if a, _ := ResolveAuth(st, r, time.Now().Add(maxSessionAge-time.Hour)); a.Role != "member" {
		t.Error("just under the maximum: want member")
	}
	if a, _ := ResolveAuth(st, r, time.Now().Add(maxSessionAge+time.Hour)); a.Role != "guest" {
		t.Error("past the maximum: want guest")
	}
}

// An account that was disabled before disabling ended sessions still has them.
func TestEnableEndsSessionsFromBeforeTheDisable(t *testing.T) {
	_, st := newAuthAPI(t)
	defer st.Close()
	uid, _ := st.CreateUser("alice", "", "h", "member", "active")
	old := sessionFor(st, uid)
	st.SetRoleStatus(uid, "member", "disabled")
	w := httptest.NewRecorder()
	(&AdminAPI{Store: st}).UserPatch(w, adminReq("PATCH", "/api/admin/users/"+itoa(uid), `{"status":"active"}`, Auth{UserID: 99, Role: "admin"}))
	if a, _ := ResolveAuth(st, old, time.Now()); w.Code != 204 || a.Role != "guest" {
		t.Errorf("status %d, role %s: the old session must not come back", w.Code, a.Role)
	}
}

// An address is not checked at registration, so the mail one address can get
// is bounded, over all accounts that name it.
func TestResetMailIsLimitedPerAddress(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	h.Limiter = auth.NewRateLimiter(100, time.Minute)
	fm := &fakeMailer{}
	h.Mailer = fm
	st.CreateUser("one", "v@example.org", "h", "hunter", "active")
	st.CreateUser("two", "V@example.org", "h", "hunter", "active")
	st.CreateUser("three", "w@example.org", "h", "hunter", "active")
	ask := func(id string) bool {
		fm.lastToken = ""
		w := httptest.NewRecorder()
		h.ResetRequest(w, postJSON("/api/auth/reset-request", `{"identifier":"`+id+`"}`))
		if w.Code != 204 {
			t.Fatalf("%s: %d, the answer must not tell", id, w.Code)
		}
		return fm.lastToken != ""
	}
	if !ask("one") || ask("one") || ask("two") || !ask("three") {
		t.Fatal("want one mail for v@, none for the repeats, and one for w@")
	}
}

// Naming someone's address on a second account must not cost them their mail.
func TestResetMailOfTheFirstAccountIsNotBlockedByAnother(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	fm := &fakeMailer{}
	h.Mailer = fm
	st.CreateUser("owner", "v@example.org", "h", "hunter", "active")
	st.CreateUser("other", "V@example.org", "h", "hunter", "active")
	for _, id := range []string{"other", "owner"} {
		fm.lastToken = ""
		h.ResetRequest(httptest.NewRecorder(), postJSON("/api/auth/reset-request", `{"identifier":"`+id+`"}`))
		if fm.lastToken == "" {
			t.Errorf("%s: no mail", id)
		}
	}
}

func TestResetMailComesAgainAfterTheWindow(t *testing.T) {
	st, _ := store.Open(":memory:")
	defer st.Close()
	uid, _ := st.CreateUser("one", "v@example.org", "h", "hunter", "active")
	h := &AuthAPI{Store: st}
	t0 := time.Now()
	for i, c := range []struct {
		after time.Duration
		want  bool
	}{{0, true}, {resetMailEvery - time.Minute, false}, {resetMailEvery + time.Minute, true}} {
		if got := h.newResetMailToken("tok"+itoa(int64(i)), uid, "v@example.org", t0.Add(c.after)); got != c.want {
			t.Errorf("after %v: got %v, want %v", c.after, got, c.want)
		}
	}
}

func TestResetMailIsLimitedForParallelRequests(t *testing.T) {
	st, err := store.Open(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	h := &AuthAPI{Store: st}
	for round := 0; round < 10; round++ {
		mail := "v" + itoa(int64(round)) + "@example.org"
		uid, _ := st.CreateUser("u"+itoa(int64(round)), mail, "h", "hunter", "active")
		var sent atomic.Int32
		var wg sync.WaitGroup
		for i := 0; i < 30; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				if h.newResetMailToken(mail+itoa(int64(i)), uid, mail, time.Now()) {
					sent.Add(1)
				}
			}()
		}
		wg.Wait()
		if n := sent.Load(); n != 1 {
			t.Fatalf("round %d: %d tokens, want 1", round, n)
		}
	}
}

type failingMailer struct {
	fakeMailer
	err error
}

func (f *failingMailer) SendReset(to, token string) error {
	if err := f.fakeMailer.SendReset(to, token); err != nil {
		return err
	}
	return f.err
}

func TestResetMailThatFailedCanBeAskedAgain(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	fm := &failingMailer{err: errors.New("smtp down")}
	h.Mailer = fm
	st.CreateUser("one", "v@example.org", "h", "hunter", "active")
	ask := func() {
		h.ResetRequest(httptest.NewRecorder(), postJSON("/api/auth/reset-request", `{"identifier":"one"}`))
	}
	ask()
	fm.err, fm.lastToken = nil, ""
	ask()
	if fm.lastToken == "" {
		t.Fatal("no mail on the retry")
	}
}

// brokenSessions makes ending sessions fail until the returned func is called.
func brokenSessions(t *testing.T) (*store.Store, func()) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "x.db")
	st, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if _, err := db.Exec(`CREATE TRIGGER nodel BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT,'no'); END`); err != nil {
		t.Fatal(err)
	}
	return st, func() {
		if _, err := db.Exec(`DROP TRIGGER nodel`); err != nil {
			t.Fatal(err)
		}
	}
}

func patchStatus(st *store.Store, uid int64, status string) int {
	w := httptest.NewRecorder()
	(&AdminAPI{Store: st}).UserPatch(w, adminReq("PATCH", "/api/admin/users/"+itoa(uid), `{"status":"`+status+`"}`, Auth{UserID: 99, Role: "admin"}))
	return w.Code
}

// When the sessions cannot be ended the status stays too, so that asking again
// does the whole thing.
func TestStatusChangeThatCannotEndSessionsCanBeRepeated(t *testing.T) {
	for _, c := range []struct{ from, to string }{{"active", "disabled"}, {"disabled", "active"}} {
		st, repair := brokenSessions(t)
		uid, _ := st.CreateUser("alice", "", "h", "member", c.from)
		old := sessionFor(st, uid)
		if code := patchStatus(st, uid, c.to); code != 500 {
			t.Errorf("to %s: got %d, want 500", c.to, code)
		}
		if u, _ := st.UserByID(uid); u.Status != c.from {
			t.Errorf("to %s: status is %s after the failure", c.to, u.Status)
		}
		repair()
		if code := patchStatus(st, uid, c.to); code != 204 {
			t.Errorf("to %s: retry got %d", c.to, code)
		}
		if a, _ := ResolveAuth(st, old, time.Now()); a.Role != "guest" {
			t.Errorf("to %s: the old session is still %s after the retry", c.to, a.Role)
		}
	}
}

func TestDisableRemovesTheSessions(t *testing.T) {
	_, st := newAuthAPI(t)
	defer st.Close()
	uid, _ := st.CreateUser("alice", "", "h", "member", "active")
	st.CreateSession("s1", uid, "h", true, "2099-01-01T00:00:00Z", "")
	if code := patchStatus(st, uid, "disabled"); code != 204 {
		t.Fatalf("got %d", code)
	}
	if se, _ := st.SessionByTokenHash("s1"); se != nil {
		t.Error("the session is still stored")
	}
}

func TestRoleChangeKeepsTheSessions(t *testing.T) {
	_, st := newAuthAPI(t)
	defer st.Close()
	uid, _ := st.CreateUser("alice", "", "h", "hunter", "active")
	s := sessionFor(st, uid)
	w := httptest.NewRecorder()
	(&AdminAPI{Store: st}).UserPatch(w, adminReq("PATCH", "/api/admin/users/"+itoa(uid), `{"role":"member"}`, Auth{UserID: 99, Role: "admin"}))
	if a, _ := ResolveAuth(st, s, time.Now()); w.Code != 204 || a.Role != "member" {
		t.Errorf("got %d, session is %s", w.Code, a.Role)
	}
}

// The link is used up only by a reset that happened.
func TestResetThatFailedCanBeRepeatedWithTheSameLink(t *testing.T) {
	for _, c := range []struct{ purpose, before, after string }{{"reset", "active", "active"}, {"set_password", "pending", "active"}} {
		st, repair := brokenSessions(t)
		h := &AuthAPI{Store: st}
		uid, _ := st.CreateUser("alice", "", "old", "member", c.before)
		old := sessionFor(st, uid)
		raw, hash, _ := newResetToken()
		st.CreateToken(hash, uid, c.purpose, "2099-01-01T00:00:00Z")
		reset := func() int {
			w := httptest.NewRecorder()
			h.Reset(w, postJSON("/api/auth/reset", `{"token":"`+raw+`","new_password":"correcthorse"}`))
			return w.Code
		}
		if code := reset(); code != 500 {
			t.Errorf("%s: got %d, want 500", c.purpose, code)
		}
		if u, _ := st.UserByID(uid); u.PasswordHash != "old" || u.Status != c.before {
			t.Errorf("%s: changed by a reset that failed: %+v", c.purpose, u)
		}
		repair()
		if code := reset(); code != 204 {
			t.Errorf("%s: retry got %d", c.purpose, code)
		}
		if u, _ := st.UserByID(uid); !auth.CheckPassword(u.PasswordHash, "correcthorse") || u.Status != c.after {
			t.Errorf("%s: after the retry: %+v", c.purpose, u)
		}
		if a, _ := ResolveAuth(st, old, time.Now()); a.Role != "guest" {
			t.Errorf("%s: the old session is still there", c.purpose)
		}
		if code := reset(); code != 400 {
			t.Errorf("%s: the link worked twice: %d", c.purpose, code)
		}
	}
}

func auditCount(st *store.Store, action string) (n int) {
	ev, _ := st.ListAudit(1000)
	for _, e := range ev {
		if e.Action == action {
			n++
		}
	}
	return n
}

// Linking is open to every account, so repeating it must not fill the audit log.
func TestLinkCompanionAgainAddsNoAuditRow(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	h.Limiter = auth.NewRateLimiter(100, time.Minute)
	uid, _ := st.CreateUser("alice", "", "h", "hunter", "active")
	sess := sessionFor(st, uid)
	pk, priv := companionKey(t)
	body := `{` + proofFields(h, pk, priv) + `}`
	for i := 0; i < 5; i++ {
		r := httptest.NewRequest("POST", "/api/auth/link-companion", strings.NewReader(body))
		r.AddCookie(sess.Cookies()[0])
		w := httptest.NewRecorder()
		WithAuth(http.HandlerFunc(h.LinkCompanion), st, false).ServeHTTP(w, r)
		if w.Code != 200 {
			t.Fatalf("%d: got %d", i, w.Code)
		}
	}
	if n := auditCount(st, "link_companion"); n != 1 {
		t.Errorf("%d audit rows, want 1", n)
	}
}

// A key pair costs nothing to make, so the number per account has a bound, and
// with it the audit rows.
func TestCompanionsPerAccountAreBounded(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	h.Limiter = auth.NewRateLimiter(1000, time.Minute)
	uid, _ := st.CreateUser("alice", "", "h", "hunter", "active")
	link := func() *httptest.ResponseRecorder {
		pk, priv := companionKey(t)
		r := httptest.NewRequest("POST", "/api/auth/link-companion", strings.NewReader(`{`+proofFields(h, pk, priv)+`}`))
		w := httptest.NewRecorder()
		h.LinkCompanion(w, r.WithContext(context.WithValue(r.Context(), authCtxKey, Auth{UserID: uid, Role: "hunter"})))
		return w
	}
	for i := 0; i < store.MaxCompanions; i++ {
		if w := link(); w.Code != 200 {
			t.Fatalf("%d: got %d", i, w.Code)
		}
	}
	if w := link(); w.Code != 409 || !strings.Contains(w.Body.String(), "too_many_companions") {
		t.Errorf("past the bound: got %d %s", w.Code, w.Body)
	}
	if n := auditCount(st, "link_companion"); n != store.MaxCompanions {
		t.Errorf("%d audit rows, want %d", n, store.MaxCompanions)
	}
}

func TestLinkCompanionAtTheSameMomentAddsOneAuditRow(t *testing.T) {
	st, err := store.Open(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	h := &AuthAPI{Store: st, Limiter: auth.NewRateLimiter(1000, time.Minute), Prover: auth.NewCompanionProver()}
	uid, _ := st.CreateUser("alice", "", "h", "hunter", "active")
	pk, priv := companionKey(t)
	body := `{` + proofFields(h, pk, priv) + `}`
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			r := httptest.NewRequest("POST", "/api/auth/link-companion", strings.NewReader(body))
			w := httptest.NewRecorder()
			h.LinkCompanion(w, r.WithContext(context.WithValue(r.Context(), authCtxKey, Auth{UserID: uid, Role: "hunter"})))
			if w.Code != 200 {
				t.Errorf("got %d", w.Code)
			}
		}()
	}
	wg.Wait()
	if n := auditCount(st, "link_companion"); n != 1 {
		t.Errorf("%d audit rows, want 1", n)
	}
}

// Its budget is its own: linking must not use up the logins of an address.
func TestLinkCompanionIsRateLimited(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	uid, _ := st.CreateUser("alice", "", "h", "hunter", "active")
	code := 0
	for i := 0; i < 6; i++ {
		pk, priv := companionKey(t)
		r := httptest.NewRequest("POST", "/api/auth/link-companion", strings.NewReader(`{`+proofFields(h, pk, priv)+`}`))
		w := httptest.NewRecorder()
		h.LinkCompanion(w, r.WithContext(context.WithValue(r.Context(), authCtxKey, Auth{UserID: uid, Role: "hunter"})))
		code = w.Code
		if i < 5 && code != 200 {
			t.Fatalf("%d: got %d", i, code)
		}
	}
	if code != 429 {
		t.Errorf("sixth link: got %d, want 429", code)
	}
	w := httptest.NewRecorder()
	h.Login(w, postJSON("/api/auth/login", `{"username":"x","password":"y"}`))
	if w.Code != 401 {
		t.Errorf("login after that: got %d, want 401", w.Code)
	}
}

// The relay may have taken the mail: its link has to keep working, and it counts.
func TestResetMailThatMayHaveGoneOutCounts(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	fm := &failingMailer{err: fmt.Errorf("%w: connection lost", mail.ErrUnconfirmed)}
	h.Mailer = fm
	uid, _ := st.CreateUser("one", "v@example.org", "h", "hunter", "active")
	h.ResetRequest(httptest.NewRecorder(), postJSON("/api/auth/reset-request", `{"identifier":"one"}`))
	if h.newResetMailToken("again", uid, "v@example.org", time.Now()) {
		t.Error("the mail does not count")
	}
	if ev, _ := st.ListAudit(1); len(ev) != 1 || ev[0].Details != "mail_unconfirmed" {
		t.Errorf("audit: got %+v", ev)
	}
	w := httptest.NewRecorder()
	h.Reset(w, postJSON("/api/auth/reset", `{"token":"`+fm.lastToken+`","new_password":"correcthorse"}`))
	if w.Code != 204 {
		t.Errorf("the link in the mail: got %d", w.Code)
	}
}

func TestFailedResetMailShowsInTheAuditLog(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	h.Mailer = &failingMailer{err: errors.New("refused")}
	st.CreateUser("one", "v@example.org", "h", "hunter", "active")
	h.ResetRequest(httptest.NewRecorder(), postJSON("/api/auth/reset-request", `{"identifier":"one"}`))
	if ev, _ := st.ListAudit(1); len(ev) != 1 || ev[0].Details != "mail_failed" {
		t.Errorf("got %+v", ev)
	}
}

// Only an account that can log in holds the place of the oldest one.
func TestResetMailOfTheOldestSkipsDisabledAccounts(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	st.CreateUser("gone", "v@example.org", "h", "hunter", "disabled")
	owner, _ := st.CreateUser("owner", "v@example.org", "h", "hunter", "active")
	other, _ := st.CreateUser("other", "v@example.org", "h", "hunter", "active")
	if !h.newResetMailToken("a", other, "v@example.org", time.Now()) || !h.newResetMailToken("b", owner, "v@example.org", time.Now()) {
		t.Error("the owner's mail is held back by another account")
	}
}

// Without an active account on the address there is no oldest one to let through.
func TestResetMailIsLimitedWhenAllAccountsAreDisabled(t *testing.T) {
	h, st := newAuthAPI(t)
	defer st.Close()
	sent := 0
	for i := 0; i < 5; i++ {
		uid, _ := st.CreateUser("u"+itoa(int64(i)), "v@example.org", "h", "hunter", "disabled")
		if h.newResetMailToken("t"+itoa(int64(i)), uid, "v@example.org", time.Now()) {
			sent++
		}
	}
	if sent != 1 {
		t.Errorf("%d mails, want 1", sent)
	}
}

// The password check takes long enough for a reset to finish inside it. The
// session of that login must not outlive the reset. Normally the login is then
// refused; if it was stored before the reset, the reset must have ended it.
func TestLoginDuringAResetGivesNoSession(t *testing.T) {
	h, st := newAuthAPI(t)
	oldHash, err := auth.HashPassword("old password 1")
	if err != nil {
		t.Fatal(err)
	}
	uid, err := st.CreateUser("serge", "", oldHash, "hunter", "active")
	if err != nil {
		t.Fatal(err)
	}
	if err := st.CreateToken("tok", uid, "reset", time.Now().Add(time.Hour).UTC().Format(time.RFC3339)); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		defer close(done)
		h.Login(w, postJSON("/api/auth/login", `{"username":"serge","password":"old password 1"}`))
	}()
	time.Sleep(20 * time.Millisecond)
	if id, err := st.ResetPassword("tok", time.Now().UTC().Format(time.RFC3339), "new hash"); err != nil || id != uid {
		t.Fatalf("reset: %d, %v", id, err)
	}
	<-done
	cookies := w.Result().Cookies()
	switch w.Code {
	case 401:
		if n := auditCount(st, "login_fail"); len(cookies) != 0 || n != 1 {
			t.Fatalf("refused with %d cookies and %d login_fail rows, want 0 and 1", len(cookies), n)
		}
	case 200:
		r := httptest.NewRequest("GET", "/api/auth/me", nil)
		r.AddCookie(cookies[0])
		if a, _ := ResolveAuth(st, r, time.Now()); a.Role != "guest" {
			t.Fatal("the session of a login with the old password outlives the reset")
		}
	default:
		t.Fatalf("got %d", w.Code)
	}
}

func TestNoSessionForAPasswordThatChanged(t *testing.T) {
	h, st := newAuthAPI(t)
	uid, _ := st.CreateUser("serge", "", "new hash", "hunter", "active")
	w := httptest.NewRecorder()
	if err := h.startSession(w, uid, "old hash", true, ""); err != store.ErrPasswordChanged {
		t.Fatalf("got %v, want ErrPasswordChanged", err)
	}
	if len(w.Result().Cookies()) != 0 {
		t.Fatal("a refused session must set no cookie")
	}
}
