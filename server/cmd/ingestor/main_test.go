package main

import (
	"testing"

	"github.com/efiten/core-hunter/server/internal/store"
)

func TestSeedAdmin(t *testing.T) {
	for _, c := range []struct {
		name               string
		otherAdmin         bool
		role, status       string
		wantRole, wantStat string
	}{
		{"first start, account active", false, "hunter", "active", "admin", "active"},
		{"an admin exists: a revoked account stays revoked", true, "hunter", "disabled", "hunter", "disabled"},
		{"an admin exists: a demoted account stays demoted", true, "hunter", "active", "hunter", "active"},
		{"no admin, account disabled", false, "admin", "disabled", "admin", "disabled"},
	} {
		t.Run(c.name, func(t *testing.T) {
			st, err := store.Open(":memory:")
			if err != nil {
				t.Fatal(err)
			}
			defer st.Close()
			if c.otherAdmin {
				st.CreateUser("other", "", "h", "admin", "active")
			}
			id, _ := st.CreateUser("ops", "", "h", c.role, c.status)
			seedAdmin(st, "ops")
			seedAdmin(st, "not registered")
			u, _ := st.UserByID(id)
			if u.Role != c.wantRole || u.Status != c.wantStat {
				t.Fatalf("got %s/%s, want %s/%s", u.Role, u.Status, c.wantRole, c.wantStat)
			}
		})
	}
}
