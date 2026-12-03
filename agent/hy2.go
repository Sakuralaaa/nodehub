package main

import (
	"bytes"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os/exec"
	"strings"
	"sync"
	"time"
)

// Hy2Auth serves Hysteria2's HTTP auth backend (auth.type: http) and talks to its trafficStats API.
type Hy2Auth struct {
	c       Hy2Conf
	mu      sync.RWMutex
	users   map[string]string // password -> id
	ready   bool
	http    *http.Client
	version string
}

func NewHy2Auth(c Hy2Conf) *Hy2Auth {
	return &Hy2Auth{c: c, users: map[string]string{}, http: &http.Client{Timeout: 5 * time.Second}}
}

func (h *Hy2Auth) SetUsers(u map[string]string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if u == nil {
		u = map[string]string{}
	}
	h.users = u
	h.ready = true
}

// Authenticate returns the client id for a password. Legacy passwords map to "legacy".
func (h *Hy2Auth) Authenticate(auth string) (string, bool) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	if id, ok := h.users[auth]; ok && auth != "" {
		return id, true
	}
	for _, p := range h.c.LegacyPasswords {
		if p != "" && subtle.ConstantTimeCompare([]byte(p), []byte(auth)) == 1 {
			return "legacy", true
		}
	}
	return "", false
}

func (h *Hy2Auth) handler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		Addr string `json:"addr"`
		Auth string `json:"auth"`
		Tx   int64  `json:"tx"`
	}
	_ = json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&req)
	id, ok := h.Authenticate(req.Auth)
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"ok": ok, "id": id})
}

func (h *Hy2Auth) Serve() {
	mux := http.NewServeMux()
	mux.HandleFunc("/auth", h.handler)
	mux.HandleFunc("/", h.handler)
	srv := &http.Server{Addr: h.c.AuthListen, Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	log.Printf("hysteria2 auth backend listening on http://%s/auth", h.c.AuthListen)
	if !strings.HasPrefix(h.c.AuthListen, "127.") && !strings.HasPrefix(h.c.AuthListen, "[::1]") &&
		!strings.HasPrefix(h.c.AuthListen, "localhost") {
		log.Printf("WARNING: auth backend is not bound to loopback (%s)", h.c.AuthListen)
	}
	if err := srv.ListenAndServe(); err != nil {
		log.Fatalf("hy2 auth listener: %v", err)
	}
}

func (h *Hy2Auth) api(method, path string, body []byte, out any) error {
	req, err := http.NewRequest(method, "http://"+h.c.TrafficAPI+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	if h.c.TrafficSecret != "" {
		req.Header.Set("Authorization", h.c.TrafficSecret)
	}
	resp, err := h.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("%s %s: HTTP %d", method, path, resp.StatusCode)
	}
	if out != nil {
		return json.NewDecoder(resp.Body).Decode(out)
	}
	return nil
}

// Traffic returns per-id deltas since last call. Hysteria reports from the client's point of view:
// tx = bytes the client sent (upload), rx = bytes the client received (download). Verified against v2.14.0.
func (h *Hy2Auth) Traffic() (map[string]Traffic, error) {
	var raw map[string]struct {
		Tx int64 `json:"tx"`
		Rx int64 `json:"rx"`
	}
	if err := h.api("GET", "/traffic?clear=1", nil, &raw); err != nil {
		return nil, err
	}
	out := map[string]Traffic{}
	for id, t := range raw {
		out[id] = Traffic{Up: t.Tx, Down: t.Rx}
	}
	return out, nil
}

func (h *Hy2Auth) Online() ([]string, error) {
	var raw map[string]int
	if err := h.api("GET", "/online", nil, &raw); err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(raw))
	for id := range raw {
		ids = append(ids, id)
	}
	return ids, nil
}

func (h *Hy2Auth) Kick(ids []string) {
	b, _ := json.Marshal(ids)
	if err := h.api("POST", "/kick", b, nil); err != nil {
		log.Printf("hysteria2 kick: %v", err)
	}
}

func (h *Hy2Auth) Version() string {
	if h.version != "" {
		return h.version
	}
	out, err := exec.Command(h.c.Bin, "version").CombinedOutput()
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(string(out), "\n") {
		f := strings.Fields(line)
		if len(f) >= 2 && strings.EqualFold(f[0], "Version:") {
			h.version = strings.TrimPrefix(f[1], "v")
			return h.version
		}
	}
	return ""
}
