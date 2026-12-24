package admin

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"net"
	"net/http"
	"sync"
	"time"
)

const cookieName = "measurements_admin"

type userKey struct{}

func contextWithUser(ctx context.Context, user string) context.Context {
	return context.WithValue(ctx, userKey{}, user)
}

func userFrom(r *http.Request) string {
	user, _ := r.Context().Value(userKey{}).(string)
	return user
}

type session struct {
	user    string
	expires time.Time
}

type authState struct {
	mu       sync.Mutex
	sessions map[string]session
	fails    map[string][]time.Time
}

func newAuth() *authState {
	return &authState{sessions: map[string]session{}, fails: map[string][]time.Time{}}
}

func (a *authState) create(user string, ttl time.Duration) (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	token := hex.EncodeToString(buf)
	a.mu.Lock()
	a.sessions[token] = session{user: user, expires: time.Now().Add(ttl)}
	a.mu.Unlock()
	return token, nil
}

func (a *authState) lookup(token string) (session, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	s, ok := a.sessions[token]
	if !ok {
		return s, false
	}
	if time.Now().After(s.expires) {
		delete(a.sessions, token)
		return s, false
	}
	return s, true
}

func (a *authState) remove(token string) {
	a.mu.Lock()
	delete(a.sessions, token)
	a.mu.Unlock()
}

func (a *authState) blocked(ip string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	cutoff := time.Now().Add(-5 * time.Minute)
	list := a.fails[ip]
	kept := list[:0]
	for _, t := range list {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	a.fails[ip] = kept
	return len(kept) >= 5
}

func (a *authState) fail(ip string) {
	a.mu.Lock()
	a.fails[ip] = append(a.fails[ip], time.Now())
	a.mu.Unlock()
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{"error": map[string]string{"code": code, "message": message}})
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	defer r.Body.Close()
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	if err := dec.Decode(dst); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid_request", "invalid JSON body")
		return false
	}
	return true
}

func (s *Server) enabled() bool { return s.cfg.Username != "" && s.cfg.Password != "" }

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	user := ""
	authenticated := false
	if c, err := r.Cookie(cookieName); err == nil {
		if sess, ok := s.auth.lookup(c.Value); ok {
			user, authenticated = sess.user, true
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled": s.enabled(), "authenticated": authenticated, "username": user,
	})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	if !s.enabled() {
		writeErr(w, http.StatusServiceUnavailable, "admin_disabled", "admin account is not configured; set ADMIN_USER and ADMIN_PASSWORD")
		return
	}
	ip := r.RemoteAddr
	if host, _, err := net.SplitHostPort(ip); err == nil {
		ip = host
	}
	if s.auth.blocked(ip) {
		writeErr(w, http.StatusTooManyRequests, "rate_limited", "too many failed login attempts; try again later")
		return
	}
	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	userOK := subtle.ConstantTimeCompare([]byte(body.Username), []byte(s.cfg.Username)) == 1
	passOK := subtle.ConstantTimeCompare([]byte(body.Password), []byte(s.cfg.Password)) == 1
	if !userOK || !passOK {
		s.auth.fail(ip)
		writeErr(w, http.StatusUnauthorized, "unauthorized", "invalid username or password")
		return
	}
	token, err := s.auth.create(s.cfg.Username, s.cfg.SessionTTL)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", "could not create session")
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name: cookieName, Value: token, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode,
		Secure: r.TLS != nil, Expires: time.Now().Add(s.cfg.SessionTTL),
	})
	s.audit(s.cfg.Username, "login", "")
	writeJSON(w, http.StatusOK, map[string]any{"username": s.cfg.Username})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("X-Admin-Request") != "1" {
		writeErr(w, http.StatusForbidden, "csrf_failed", "missing X-Admin-Request header")
		return
	}
	if c, err := r.Cookie(cookieName); err == nil {
		s.auth.remove(c.Value)
	}
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: "", Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: -1})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.enabled() {
			writeErr(w, http.StatusServiceUnavailable, "admin_disabled", "admin account is not configured")
			return
		}
		c, err := r.Cookie(cookieName)
		if err != nil {
			writeErr(w, http.StatusUnauthorized, "unauthorized", "login required")
			return
		}
		sess, ok := s.auth.lookup(c.Value)
		if !ok {
			writeErr(w, http.StatusUnauthorized, "unauthorized", "session expired; login required")
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Header.Get("X-Admin-Request") != "1" {
			writeErr(w, http.StatusForbidden, "csrf_failed", "missing X-Admin-Request header")
			return
		}
		r = r.WithContext(contextWithUser(r.Context(), sess.user))
		next(w, r)
	}
}
