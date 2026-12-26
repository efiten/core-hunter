package store

import (
	"errors"
	"fmt"
	"strings"
	"testing"
)

func TestAuthTablesExist(t *testing.T) {
	st, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer st.Close()
	for _, tbl := range []string{"users", "companions", "sessions", "tokens", "audit_log"} {
		var name string
		err := st.db.QueryRow(
			`SELECT name FROM sqlite_master WHERE type='table' AND name=?`, tbl).Scan(&name)
		if err != nil {
			t.Fatalf("table %s missing: %v", tbl, err)
		}
	}
}

func TestUserCRUD(t *testing.T) {
	st, _ := Open(":memory:")
	defer st.Close()
	id, err := st.CreateUser("alice", "a@x.eu", "hash1", "hunter", "active")
	if err != nil || id == 0 {
		t.Fatalf("create: %v id=%d", err, id)
	}
	if _, err := st.CreateUser("alice", "", "h", "hunter", "active"); err == nil {
		t.Fatal("duplicate username should fail (UNIQUE)")
	}
	u, err := st.UserByUsername("alice")
	if err != nil || u == nil || u.Email != "a@x.eu" || u.Role != "hunter" {
		t.Fatalf("byusername: %v %+v", err, u)
	}
	if got, _ := st.UserByUsername("nobody"); got != nil {
		t.Fatalf("absent user should be nil, got %+v", got)
	}
	if err := st.SetRoleStatus(id, "member", "disabled"); err != nil {
		t.Fatalf("setrolestatus: %v", err)
	}
	u2, _ := st.UserByID(id)
	if u2.Role != "member" || u2.Status != "disabled" {
		t.Fatalf("role/status not updated: %+v", u2)
	}
	list, _ := st.ListUsers()
	if len(list) != 1 {
		t.Fatalf("listusers want 1 got %d", len(list))
	}
}

func TestCountActiveAdmins(t *testing.T) {
	st, _ := Open(":memory:")
	defer st.Close()
	a, _ := st.CreateUser("root", "", "h", "admin", "active")
	st.CreateUser("m", "", "h", "member", "active")
	if n, _ := st.CountActiveAdmins(); n != 1 {
		t.Fatalf("want 1 admin got %d", n)
	}
	st.SetRoleStatus(a, "admin", "disabled")
	if n, _ := st.CountActiveAdmins(); n != 0 {
		t.Fatalf("want 0 active admins got %d", n)
	}
}

func TestCompanions(t *testing.T) {
	st, _ := Open(":memory:")
	defer st.Close()
	uid, _ := st.CreateUser("alice", "", "h", "hunter", "active")
	if _, err := st.LinkCompanion(uid, "aa11"); err != nil {
		t.Fatalf("link: %v", err)
	}
	st.LinkCompanion(uid, "aa11") // idempotent
	st.LinkCompanion(uid, "bb22")
	cs, _ := st.CompanionsFor(uid)
	if len(cs) != 2 {
		t.Fatalf("want 2 companions got %v", cs)
	}
	if got, _ := st.UserIDForCompanion("aa11"); got != uid {
		t.Fatalf("owner lookup wrong: %d", got)
	}
	if got, _ := st.UserIDForCompanion("zz99"); got != 0 {
		t.Fatalf("unlinked should be 0 got %d", got)
	}
}

func TestLinkCompanionDoesNotReassign(t *testing.T) {
	st, _ := Open(":memory:")
	defer st.Close()
	alice, _ := st.CreateUser("alice", "", "h", "hunter", "active")
	bob, _ := st.CreateUser("bob", "", "h", "hunter", "active")
	st.LinkCompanion(alice, "aa11")
	if _, err := st.LinkCompanion(bob, "aa11"); !errors.Is(err, ErrCompanionTaken) {
		t.Fatalf("linking another user's companion: want ErrCompanionTaken got %v", err)
	}
	if got, _ := st.UserIDForCompanion("aa11"); got != alice {
		t.Fatalf("companion moved to user %d, want it to stay with %d", got, alice)
	}
	if _, err := st.LinkCompanion(alice, "aa11"); err != nil {
		t.Fatalf("re-linking your own companion must stay idempotent: %v", err)
	}
}

func TestSessions(t *testing.T) {
	st, _ := Open(":memory:")
	defer st.Close()
	uid, _ := st.CreateUser("alice", "", "h", "hunter", "active")
	if err := st.CreateSession("th0", uid, "another hash", true, "2026-08-01T00:00:00Z", ""); err != ErrPasswordChanged {
		t.Fatalf("got %v, want ErrPasswordChanged", err)
	}
	if got, _ := st.SessionByTokenHash("th0"); got != nil {
		t.Fatal("a refused session must not be stored")
	}
	st.CreateSession("th1", uid, "h", true, "2026-08-01T00:00:00Z", "1.2.3.4")
	sess, _ := st.SessionByTokenHash("th1")
	if sess == nil || sess.UserID != uid || !sess.Remember {
		t.Fatalf("session lookup: %+v", sess)
	}
	st.TouchSession("th1", "2026-09-01T00:00:00Z")
	sess, _ = st.SessionByTokenHash("th1")
	if sess.ExpiresAt != "2026-09-01T00:00:00Z" {
		t.Fatalf("touch failed: %+v", sess)
	}
	st.DeleteSession("th1")
	if got, _ := st.SessionByTokenHash("th1"); got != nil {
		t.Fatalf("session should be gone: %+v", got)
	}
}

func TestResetPasswordUsesATokenOnce(t *testing.T) {
	st, _ := Open(":memory:")
	defer st.Close()
	now := "2026-07-10T00:00:00Z"
	for _, c := range []struct {
		purpose, expires, status string
		ok                       bool
		after                    string
	}{
		{"reset", "2026-08-01T00:00:00Z", "active", true, "active"},
		{"reset", "2026-08-01T00:00:00Z", "pending", true, "pending"},
		{"reset", "2026-08-01T00:00:00Z", "disabled", true, "disabled"},
		{"set_password", "2026-08-01T00:00:00Z", "pending", true, "active"},
		{"set_password", "2026-08-01T00:00:00Z", "disabled", true, "disabled"},
		{"reset", "2026-07-05T00:00:00Z", "active", false, "active"},
		{"other", "2026-08-01T00:00:00Z", "active", false, "active"},
	} {
		name := c.purpose + c.expires + c.status
		uid, _ := st.CreateUser(name, "", "old", "hunter", c.status)
		st.CreateToken(name, uid, c.purpose, c.expires)
		if ok, _ := st.TokenUsable(name, now); ok != c.ok {
			t.Errorf("%s: usable %v", name, ok)
		}
		got, err := st.ResetPassword(name, now, "new")
		if err != nil || (got == uid) != c.ok || (!c.ok && got != 0) {
			t.Errorf("%s: got user %d, %v", name, got, err)
		}
		u, _ := st.UserByID(uid)
		if (u.PasswordHash == "new") != c.ok || u.Status != c.after {
			t.Errorf("%s: got %+v", name, u)
		}
		if again, _ := st.ResetPassword(name, now, "newer"); again != 0 {
			t.Errorf("%s: used twice", name)
		}
	}
}

func TestAudit(t *testing.T) {
	st, _ := Open(":memory:")
	defer st.Close()
	uid, _ := st.CreateUser("root", "", "h", "admin", "active")
	st.AddAudit(uid, "login_ok", "root", "1.2.3.4", "")
	st.AddAudit(0, "login_fail", "ghost", "9.9.9.9", "bad password")
	ev, _ := st.ListAudit(10)
	if len(ev) != 2 {
		t.Fatalf("want 2 events got %d", len(ev))
	}
	if ev[0].Action != "login_fail" { // newest first
		t.Fatalf("order wrong: %+v", ev)
	}
	if ev[1].Actor != "root" {
		t.Fatalf("actor should resolve to username: %+v", ev[1])
	}
}

// Anyone can add login_fail rows without an account, so they may not push the
// other events out of the list the admin page asks for.
func TestAnonymousLoginFailuresDoNotHideOtherEvents(t *testing.T) {
	st, _ := Open(":memory:")
	defer st.Close()
	uid, _ := st.CreateUser("root", "", "h", "admin", "active")
	st.AddAudit(uid, "login_ok", "root", "192.0.2.1", "")
	for i := 0; i < 300; i++ {
		st.AddAudit(0, "login_fail", "root", "192.0.2.9", "")
	}
	ev, err := st.ListAudit(100)
	if err != nil {
		t.Fatal(err)
	}
	n := map[string]int{}
	for i, e := range ev {
		n[e.Action]++
		if i > 0 && ev[i-1].ID < e.ID {
			t.Fatal("the list must stay newest first")
		}
	}
	if n["login_ok"] != 1 || n["login_fail"] != 50 {
		t.Fatalf("got %v, want the login_ok row and 50 failures", n)
	}
}

func TestAuditFieldsAndAnonymousRowsAreBounded(t *testing.T) {
	st, _ := Open(":memory:")
	defer st.Close()
	defer func(n int) { anonAuditKeep = n }(anonAuditKeep)
	anonAuditKeep = 10
	long := strings.Repeat("x", 5000)
	uid, _ := st.CreateUser("root", "", "h", "admin", "active")
	st.AddAudit(uid, "login_ok", "root", "192.0.2.1", "")
	for i := 0; i < 25; i++ {
		st.AddAudit(0, "login_fail", long, long, long)
	}
	ev, _ := st.ListAudit(1000)
	if len(ev) != 11 {
		t.Fatalf("%d rows kept, want 10 failures and the login_ok row", len(ev))
	}
	if e := ev[0]; len(e.Target) != 128 || len(e.IP) != 64 || len(e.Details) != 256 {
		t.Fatalf("stored lengths %d/%d/%d, want 128/64/256", len(e.Target), len(e.IP), len(e.Details))
	}
}

// A reset can be asked for without an account too, and its row names the
// account it is for as the actor.
func TestResetRequestsDoNotHideOrEvictOtherEvents(t *testing.T) {
	st, _ := Open(":memory:")
	defer st.Close()
	defer func(n int) { anonAuditKeep = n }(anonAuditKeep)
	anonAuditKeep = 60
	uid, _ := st.CreateUser("root", "", "h", "admin", "active")
	st.AddAudit(uid, "user_patch", "x", "192.0.2.1", "")
	for i := 0; i < 100; i++ {
		st.AddAudit(uid, "reset_request", "root", "192.0.2.9", "")
	}
	for i := 0; i < 100; i++ {
		st.AddAudit(0, "login_fail", "root", "192.0.2.9", "")
	}
	count := func(limit int) map[string]int {
		n := map[string]int{}
		ev, err := st.ListAudit(limit)
		if err != nil {
			t.Fatal(err)
		}
		for _, e := range ev {
			n[e.Action]++
		}
		return n
	}
	if n := count(100); n["user_patch"] != 1 || n["login_fail"]+n["reset_request"] != 50 {
		t.Errorf("view: got %v, want user_patch and 50 of the others", n)
	}
	if n := count(1000); n["reset_request"] != 60 || n["login_fail"] != 60 {
		t.Errorf("kept: got %v, want 60 of each", n)
	}
}

func TestAuditClipKeepsWholeCharacters(t *testing.T) {
	st, _ := Open(":memory:")
	defer st.Close()
	st.AddAudit(0, "login_fail", strings.Repeat("x", 127)+"é", "", "")
	if ev, _ := st.ListAudit(1); ev[0].Target != strings.Repeat("x", 127) {
		t.Fatalf("got %q", ev[0].Target)
	}
}

func TestLinkCompanionAtTheMaximum(t *testing.T) {
	st, _ := Open(":memory:")
	defer st.Close()
	alice, _ := st.CreateUser("alice", "", "h", "hunter", "active")
	bob, _ := st.CreateUser("bob", "", "h", "hunter", "active")
	for i := 0; i < MaxCompanions; i++ {
		if added, err := st.LinkCompanion(alice, fmt.Sprint("a", i)); !added || err != nil {
			t.Fatalf("%d: %v %v", i, added, err)
		}
	}
	if added, err := st.LinkCompanion(bob, "b0"); !added || err != nil {
		t.Errorf("another account: %v %v", added, err)
	}
	if added, err := st.LinkCompanion(alice, "a0"); added || err != nil {
		t.Errorf("own companion again: %v %v", added, err)
	}
	if _, err := st.LinkCompanion(alice, "b0"); !errors.Is(err, ErrCompanionTaken) {
		t.Errorf("someone else's: %v", err)
	}
	if _, err := st.LinkCompanion(alice, "a99"); !errors.Is(err, ErrTooManyCompanions) {
		t.Errorf("one more: %v", err)
	}
}

// Every link mailed before a reset ends with it. Only the invite of an account
// that is still pending stays: it is what activates the account.
func TestResetPasswordEndsTheOtherLinks(t *testing.T) {
	st, _ := Open(":memory:")
	defer st.Close()
	const now, exp = "2026-07-10T00:00:00Z", "2026-08-01T00:00:00Z"
	for _, c := range []struct {
		status, use, other string
		usable             bool
	}{
		{"active", "reset", "reset", false},
		{"active", "reset", "set_password", false},
		{"pending", "reset", "reset", false},
		{"pending", "reset", "set_password", true},
		{"pending", "set_password", "reset", false},
		{"pending", "set_password", "set_password", false},
	} {
		name := c.status + " " + c.use + " " + c.other
		uid, _ := st.CreateUser(name, "", "old", "hunter", c.status)
		bob, _ := st.CreateUser("bob "+name, "", "old", "hunter", c.status)
		st.CreateToken(name, uid, c.use, exp)
		st.CreateToken("other "+name, uid, c.other, exp)
		st.CreateToken("bob "+name, bob, c.other, exp)
		if id, err := st.ResetPassword(name, now, "new"); err != nil || id != uid {
			t.Fatalf("%s: %d, %v", name, id, err)
		}
		if ok, _ := st.TokenUsable("other "+name, now); ok != c.usable {
			t.Errorf("%s: other link usable %v, want %v", name, ok, c.usable)
		}
		if ok, _ := st.TokenUsable("bob "+name, now); !ok {
			t.Errorf("%s: someone else's link must stay", name)
		}
	}
}

// The links a reset ends still count for the limit on mail to the address.
func TestResetPasswordKeepsTheMailLimit(t *testing.T) {
	st, _ := Open(":memory:")
	defer st.Close()
	uid, _ := st.CreateUser("alice", "a@example.org", "old", "hunter", "active")
	mail := func(token, expires, recentAfter string) bool {
		ok, err := st.CreateMailToken(token, uid, "reset", "a@example.org", expires, recentAfter)
		if err != nil {
			t.Fatal(err)
		}
		return ok
	}
	if !mail("first", "2026-07-10T02:00:00Z", "2026-07-10T01:45:00Z") || !mail("second", "2026-07-10T02:16:00Z", "2026-07-10T02:01:00Z") {
		t.Fatal("two mails 16 minutes apart must both go out")
	}
	if id, err := st.ResetPassword("first", "2026-07-10T00:17:00Z", "new"); err != nil || id != uid {
		t.Fatalf("reset: %d, %v", id, err)
	}
	if mail("third", "2026-07-10T02:18:00Z", "2026-07-10T02:03:00Z") {
		t.Fatal("a third mail 2 minutes after the second must be refused")
	}
}
