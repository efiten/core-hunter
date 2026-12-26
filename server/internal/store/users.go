package store

import (
	"database/sql"
	"errors"
	"strings"
	"time"
)

type User struct {
	ID           int64
	Username     string
	Email        string
	PasswordHash string
	Role         string
	Status       string
	CreatedAt    string
	LastLoginAt  string
}

func nowRFC3339() string { return time.Now().UTC().Format(time.RFC3339) }

func nz(s sql.NullString) string {
	if s.Valid {
		return s.String
	}
	return ""
}

func (s *Store) CreateUser(username, email, passwordHash, role, status string) (int64, error) {
	var em any
	if email == "" {
		em = nil
	} else {
		em = email
	}
	res, err := s.db.Exec(
		`INSERT INTO users(username,email,password_hash,role,status,created_at) VALUES(?,?,?,?,?,?)`,
		username, em, passwordHash, role, status, nowRFC3339())
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func scanUser(row *sql.Row) (*User, error) {
	var u User
	var email, last sql.NullString
	err := row.Scan(&u.ID, &u.Username, &email, &u.PasswordHash, &u.Role, &u.Status, &u.CreatedAt, &last)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	u.Email, u.LastLoginAt = nz(email), nz(last)
	return &u, nil
}

const userCols = `id,username,email,password_hash,role,status,created_at,last_login_at`

func (s *Store) UserByUsername(username string) (*User, error) {
	return scanUser(s.db.QueryRow(`SELECT `+userCols+` FROM users WHERE username=?`, username))
}
func (s *Store) UserByID(id int64) (*User, error) {
	return scanUser(s.db.QueryRow(`SELECT `+userCols+` FROM users WHERE id=?`, id))
}
func (s *Store) UserByEmail(email string) (*User, error) {
	if email == "" {
		return nil, nil
	}
	return scanUser(s.db.QueryRow(`SELECT `+userCols+` FROM users WHERE email=?`, email))
}

// SetRoleStatusEndSessions is SetRoleStatus that also ends the user's sessions,
// or changes nothing: a caller that is told it failed can repeat it whole.
func (s *Store) SetRoleStatusEndSessions(id int64, role, status string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`UPDATE users SET role=?, status=? WHERE id=?`, role, status, id); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id=?`, id); err != nil {
		return err
	}
	return tx.Commit()
}
func (s *Store) SetRoleStatus(id int64, role, status string) error {
	_, err := s.db.Exec(`UPDATE users SET role=?, status=? WHERE id=?`, role, status, id)
	return err
}
func (s *Store) SetLastLogin(id int64, at string) error {
	_, err := s.db.Exec(`UPDATE users SET last_login_at=? WHERE id=?`, at, id)
	return err
}
func (s *Store) ListUsers() ([]User, error) {
	rows, err := s.db.Query(`SELECT ` + userCols + ` FROM users ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []User
	for rows.Next() {
		var u User
		var email, last sql.NullString
		if err := rows.Scan(&u.ID, &u.Username, &email, &u.PasswordHash, &u.Role, &u.Status, &u.CreatedAt, &last); err != nil {
			return nil, err
		}
		u.Email, u.LastLoginAt = nz(email), nz(last)
		out = append(out, u)
	}
	return out, rows.Err()
}
func (s *Store) CountActiveAdmins() (int, error) {
	var n int
	err := s.db.QueryRow(`SELECT count(*) FROM users WHERE role='admin' AND status='active'`).Scan(&n)
	return n, err
}

// ErrCompanionTaken: the pubkey is already linked to another user. A link is
// never moved: the companion pubkey is public, so moving it would hand that
// companion's full history to whoever claimed it last.
var ErrCompanionTaken = errors.New("companion linked to another user")

// MaxCompanions per account. A companion is a key pair, which costs nothing to
// make up, and a link is never removed.
const MaxCompanions = 20

var ErrTooManyCompanions = errors.New("account has the maximum number of companions")

// LinkCompanion reports whether the link is new.
func (s *Store) LinkCompanion(userID int64, pubkey string) (bool, error) {
	res, err := s.db.Exec(
		`INSERT INTO companions(pubkey,user_id,linked_at)
		 SELECT ?1,?2,?3 WHERE (SELECT count(*) FROM companions WHERE user_id=?2) < ?4
		 ON CONFLICT(pubkey) DO NOTHING`,
		pubkey, userID, nowRFC3339(), MaxCompanions)
	if err != nil {
		return false, err
	}
	if n, err := res.RowsAffected(); err != nil || n > 0 {
		return n > 0, err
	}
	owner, err := s.UserIDForCompanion(pubkey)
	switch {
	case err != nil:
		return false, err
	case owner == 0:
		return false, ErrTooManyCompanions
	case owner != userID:
		return false, ErrCompanionTaken
	}
	return false, nil
}
func (s *Store) CompanionsFor(userID int64) ([]string, error) {
	rows, err := s.db.Query(`SELECT pubkey FROM companions WHERE user_id=? ORDER BY linked_at`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}
func (s *Store) UserIDForCompanion(pubkey string) (int64, error) {
	var id int64
	err := s.db.QueryRow(`SELECT user_id FROM companions WHERE pubkey=?`, pubkey).Scan(&id)
	if err == sql.ErrNoRows {
		return 0, nil
	}
	return id, err
}

type Session struct {
	TokenHash string
	UserID    int64
	Remember  bool
	ExpiresAt string
	CreatedAt string
	IP        string
}

// ErrPasswordChanged: the password was replaced after the caller checked it.
var ErrPasswordChanged = errors.New("password changed since it was checked")

// CreateSession takes the password hash the caller checked. ResetPassword ends
// the sessions that exist, so one that a slower login adds after it must not
// be stored. One statement, so no reset fits in between.
func (s *Store) CreateSession(tokenHash string, userID int64, passwordHash string, remember bool, expiresAt, ip string) error {
	res, err := s.db.Exec(
		`INSERT INTO sessions(token_hash,user_id,remember,expires_at,created_at,ip)
		 SELECT ?,id,?,?,?,? FROM users WHERE id=? AND password_hash=?`,
		tokenHash, remember, expiresAt, nowRFC3339(), ip, userID, passwordHash)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil || n > 0 {
		return err
	}
	return ErrPasswordChanged
}
func (s *Store) SessionByTokenHash(tokenHash string) (*Session, error) {
	var se Session
	var ip sql.NullString
	err := s.db.QueryRow(
		`SELECT token_hash,user_id,remember,expires_at,created_at,ip FROM sessions WHERE token_hash=?`,
		tokenHash).Scan(&se.TokenHash, &se.UserID, &se.Remember, &se.ExpiresAt, &se.CreatedAt, &ip)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	se.IP = nz(ip)
	return &se, nil
}
func (s *Store) TouchSession(tokenHash, expiresAt string) error {
	_, err := s.db.Exec(`UPDATE sessions SET expires_at=? WHERE token_hash=?`, expiresAt, tokenHash)
	return err
}
func (s *Store) DeleteSession(tokenHash string) error {
	_, err := s.db.Exec(`DELETE FROM sessions WHERE token_hash=?`, tokenHash)
	return err
}

type Token struct {
	TokenHash string
	UserID    int64
	Purpose   string
	ExpiresAt string
	UsedAt    string
}

func (s *Store) CreateToken(tokenHash string, userID int64, purpose, expiresAt string) error {
	_, err := s.db.Exec(
		`INSERT INTO tokens(token_hash,user_id,purpose,expires_at) VALUES(?,?,?,?)`,
		tokenHash, userID, purpose, expiresAt)
	return err
}

// CreateMailToken stores a token that is mailed to an address, unless one that
// expires after recentAfter was already stored for it, used or not. An address
// is not verified, so all accounts that name it count together. The oldest
// active one is held back only by its own tokens: it is the likely owner, and
// an account added later must not stop its mail. One statement, so parallel
// requests cannot both pass.
func (s *Store) CreateMailToken(tokenHash string, userID int64, purpose, email, expiresAt, recentAfter string) (bool, error) {
	res, err := s.db.Exec(
		`INSERT INTO tokens(token_hash,user_id,purpose,expires_at)
		 SELECT ?1,?2,?3,?4 WHERE NOT EXISTS (
		   SELECT 1 FROM tokens t JOIN users u ON u.id=t.user_id
		   WHERE t.purpose=?3 AND t.expires_at>?5 AND lower(u.email)=lower(?6)
		     AND (t.user_id=?2 OR ?2<>COALESCE((SELECT min(id) FROM users WHERE lower(email)=lower(?6) AND status='active'),0)))`,
		tokenHash, userID, purpose, expiresAt, recentAfter, email)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

func (s *Store) DeleteToken(tokenHash string) error {
	_, err := s.db.Exec(`DELETE FROM tokens WHERE token_hash=?`, tokenHash)
	return err
}

// usableToken: unused, unexpired and mailed for setting a password.
const usableToken = `token_hash=? AND purpose IN ('reset','set_password') AND used_at IS NULL AND expires_at>?`

func (s *Store) TokenUsable(tokenHash, now string) (bool, error) {
	var n int
	err := s.db.QueryRow(`SELECT count(*) FROM tokens WHERE `+usableToken, tokenHash, now).Scan(&n)
	return n > 0, err
}

// ResetPassword uses up a mailed token: it sets the password, ends the user's
// sessions and other links, and activates a pending account that was invited.
// The invite of an account that stays pending is kept, also when an admin
// activates that account later. All of it or
// nothing, so that a link whose reset failed still works. It returns the user,
// or 0 when the token is not usable.
func (s *Store) ResetPassword(tokenHash, now, passwordHash string) (int64, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var id int64
	var purpose string
	err = tx.QueryRow(`UPDATE tokens SET used_at=? WHERE `+usableToken+` RETURNING user_id,purpose`, now, tokenHash, now).Scan(&id, &purpose)
	if err == sql.ErrNoRows {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	// only a set_password token activates a pending invited account; a
	// reset-purpose token must never flip status on its own
	if _, err := tx.Exec(`UPDATE users SET password_hash=?,
		status=CASE WHEN status='pending' AND ?='set_password' THEN 'active' ELSE status END WHERE id=?`, passwordHash, purpose, id); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id=?`, id); err != nil {
		return 0, err
	}
	// used, not deleted: CreateMailToken counts them for its limit
	if _, err := tx.Exec(`UPDATE tokens SET used_at=? WHERE user_id=? AND used_at IS NULL
		AND (purpose='reset' OR (SELECT status FROM users WHERE id=?)<>'pending')`, now, id, id); err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

type AuditEvent struct {
	ID      int64
	At      string
	Actor   string
	Action  string
	Target  string
	IP      string
	Details string
}

// noAccount selects the audit rows anyone can add without an account. An
// endpoint that writes another such row belongs in here.
const noAccount = `((actor_user_id IS NULL AND action='login_fail') OR action='reset_request')`

// anonAuditKeep is how many of those rows are kept, per action.
var anonAuditKeep = 10000

func clip(s string, n int) string {
	if len(s) > n {
		return strings.ToValidUTF8(s[:n], "")
	}
	return s
}

func (s *Store) AddAudit(actorUserID int64, action, target, ip, details string) error {
	var actor any
	if actorUserID == 0 {
		actor = nil
	} else {
		actor = actorUserID
	}
	_, err := s.db.Exec(
		`INSERT INTO audit_log(at,actor_user_id,action,target,ip,details) VALUES(?,?,?,?,?,?)`,
		nowRFC3339(), actor, action, clip(target, 128), clip(ip, 64), clip(details, 256))
	if err == nil && (action == "login_fail" || action == "reset_request") {
		_, err = s.db.Exec(`DELETE FROM audit_log WHERE `+noAccount+` AND action=? AND id <=
			(SELECT id FROM audit_log WHERE `+noAccount+` AND action=? ORDER BY id DESC LIMIT 1 OFFSET ?)`,
			action, action, anonAuditKeep)
	}
	return err
}

// ListAudit returns the newest events, of which at most half are rows anyone
// can add without an account: more of those must not hide what the others did.
func (s *Store) ListAudit(limit int) ([]AuditEvent, error) {
	if limit <= 0 {
		limit = 100
	}
	rows, err := s.db.Query(
		`SELECT a.id,a.at,COALESCE(u.username,''),a.action,COALESCE(a.target,''),
		        COALESCE(a.ip,''),COALESCE(a.details,'')
		 FROM audit_log a LEFT JOIN users u ON u.id=a.actor_user_id
		 WHERE a.id NOT IN (SELECT id FROM audit_log WHERE `+noAccount+`)
		    OR a.id IN (SELECT id FROM audit_log WHERE `+noAccount+` ORDER BY id DESC LIMIT ?)
		 ORDER BY a.id DESC LIMIT ?`, (limit+1)/2, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AuditEvent
	for rows.Next() {
		var e AuditEvent
		if err := rows.Scan(&e.ID, &e.At, &e.Actor, &e.Action, &e.Target, &e.IP, &e.Details); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}
