package main

import (
	"bytes"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"
)

var userEmailRe = regexp.MustCompile(`^u\d+$`)

type Traffic struct {
	Up   int64 `json:"up"`
	Down int64 `json:"down"`
}

type PanelInbound struct {
	Tag      string           `json:"tag"`
	Protocol string           `json:"protocol"`
	Clients  []map[string]any `json:"clients"`
}

type PanelConfig struct {
	Revision       string `json:"revision"`
	ReportInterval int    `json:"report_interval"`
	Xray           struct {
		Inbounds []PanelInbound `json:"inbounds"`
	} `json:"xray"`
	Hysteria2 struct {
		Users map[string]string `json:"users"` // password -> id
	} `json:"hysteria2"`
}

// State survives restarts so unreported traffic is never lost.
type State struct {
	Revision string              `json:"revision"`
	Pending  map[string]Traffic  `json:"pending"` // email -> unreported delta
	Total    Traffic             `json:"total"`   // unreported node total
	Applied  map[string][]string `json:"applied"` // tag -> emails currently applied to xray
}

type Agent struct {
	cfg        *Config
	http       *http.Client
	mu         sync.Mutex
	st         State
	hy2        *Hy2Auth
	xray       *Xray
	online     []string
	geo        GeoProbe
	geoLastRun time.Time
	geoRunning bool
}

func NewAgent(cfg *Config) *Agent {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	if cfg.InsecureSkipVerify {
		tr.TLSClientConfig = &tls.Config{InsecureSkipVerify: true} //nolint:gosec // opt-in for self-signed panels
	}
	a := &Agent{cfg: cfg, http: &http.Client{Timeout: 20 * time.Second, Transport: tr}}
	a.loadState()
	if cfg.Xray.Enabled {
		a.xray = &Xray{c: cfg.Xray}
	}
	if cfg.Hysteria2.Enabled {
		a.hy2 = NewHy2Auth(cfg.Hysteria2)
	}
	return a
}

func (a *Agent) loadState() {
	a.st = State{Pending: map[string]Traffic{}, Applied: map[string][]string{}}
	if b, err := os.ReadFile(a.cfg.StateFile); err == nil {
		_ = json.Unmarshal(b, &a.st)
		if a.st.Pending == nil {
			a.st.Pending = map[string]Traffic{}
		}
		if a.st.Applied == nil {
			a.st.Applied = map[string][]string{}
		}
	}
}

func (a *Agent) saveState() {
	_ = os.MkdirAll(filepath.Dir(a.cfg.StateFile), 0o700)
	b, _ := json.Marshal(a.st)
	tmp := a.cfg.StateFile + ".tmp"
	if os.WriteFile(tmp, b, 0o600) == nil {
		_ = os.Rename(tmp, a.cfg.StateFile)
	}
}

func (a *Agent) request(method, path string, body any, out any) error {
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, strings.TrimRight(a.cfg.PanelURL, "/")+path, rd)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+a.cfg.Secret)
	req.Header.Set("X-Node-Id", fmt.Sprint(a.cfg.NodeID))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "nodehub-agent/"+version)
	resp, err := a.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 32<<20))
	if resp.StatusCode >= 300 {
		return fmt.Errorf("%s %s: HTTP %d: %s", method, path, resp.StatusCode, truncate(string(data), 200))
	}
	if out != nil {
		return json.Unmarshal(data, out)
	}
	return nil
}

func truncate(s string, n int) string {
	if len(s) > n {
		return s[:n] + "…"
	}
	return s
}

func (a *Agent) triggerGeo(force bool) {
	a.mu.Lock()
	if a.geoRunning || (!force && !a.geoLastRun.IsZero() && time.Since(a.geoLastRun) < geoProbeInterval) {
		a.mu.Unlock()
		return
	}
	a.geoRunning = true
	a.mu.Unlock()

	go func() {
		res := probeGeo()
		a.mu.Lock()
		a.geo = res
		a.geoLastRun = time.Now()
		a.geoRunning = false
		a.mu.Unlock()
		log.Printf("geo probe: google=%s meta=%s", res.GoogleRegion, res.MetaRegion)
	}()
}

func (a *Agent) Run(interval time.Duration) {
	log.Printf("nodehub-agent %s starting: panel=%s node=%d xray=%v hysteria2=%v", version, a.cfg.PanelURL,
		a.cfg.NodeID, a.cfg.Xray.Enabled, a.cfg.Hysteria2.Enabled)
	if a.hy2 != nil {
		go a.hy2.Serve()
	}
	a.sync(true)
	a.triggerGeo(true)
	t := time.NewTicker(interval)
	for range t.C {
		a.tick()
	}
}

func (a *Agent) Shutdown() {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.saveState()
}

func (a *Agent) sync(force bool) {
	var pc PanelConfig
	if err := a.request("GET", "/api/agent/v1/config", nil, &pc); err != nil {
		log.Printf("pull config: %v", err)
		return
	}
	a.apply(&pc, force)
}

func (a *Agent) apply(pc *PanelConfig, force bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.hy2 != nil {
		a.hy2.SetUsers(pc.Hysteria2.Users)
	}
	if !force && pc.Revision == a.st.Revision {
		return
	}
	if a.xray != nil {
		prev := a.st.Applied
		if a.st.Revision == "" {
			prev = nil // nothing applied yet in this state → full render + restart
		}
		applied, err := a.xray.Apply(pc.Xray.Inbounds, prev, force)
		if err != nil {
			log.Printf("xray apply failed (will retry): %v", err)
			return
		}
		a.st.Applied = applied
	}
	a.st.Revision = pc.Revision
	a.saveState()
	log.Printf("applied config revision %s", pc.Revision)
}

func (a *Agent) collect() {
	if a.xray != nil {
		users, total, err := a.xray.QueryStats()
		if err != nil {
			log.Printf("xray stats: %v", err)
		}
		for e, t := range users {
			if !userEmailRe.MatchString(e) {
				continue
			}
			p := a.st.Pending[e]
			p.Up += t.Up
			p.Down += t.Down
			a.st.Pending[e] = p
		}
		a.st.Total.Up += total.Up
		a.st.Total.Down += total.Down
	}
	a.online = nil
	if a.hy2 != nil {
		users, err := a.hy2.Traffic()
		if err != nil {
			log.Printf("hysteria2 traffic: %v", err)
		}
		for id, t := range users {
			a.st.Total.Up += t.Up
			a.st.Total.Down += t.Down
			if !userEmailRe.MatchString(id) {
				continue
			}
			p := a.st.Pending[id]
			p.Up += t.Up
			p.Down += t.Down
			a.st.Pending[id] = p
		}
		if on, err := a.hy2.Online(); err == nil {
			a.online = on
		}
	}
	a.saveState()
}

func (a *Agent) tick() {
	a.triggerGeo(false)
	a.mu.Lock()
	a.collect()
	report := map[string]any{
		"users":         a.st.Pending,
		"total":         a.st.Total,
		"online":        a.online,
		"agent_version": version,
		"system":        systemInfo(a),
	}
	if a.geo.CheckedAt != "" {
		report["geo"] = a.geo
	}
	if a.xray != nil {
		report["xray_version"] = a.xray.Version()
	}
	if a.hy2 != nil {
		report["hy2_version"] = a.hy2.Version()
	}
	a.mu.Unlock()

	var resp struct {
		Kick     []string `json:"kick"`
		Revision string   `json:"revision"`
		CheckGeo bool     `json:"check_geo"`
	}
	if err := a.request("POST", "/api/agent/v1/report", report, &resp); err != nil {
		log.Printf("report failed, keeping deltas for next round: %v", err)
		return
	}
	if resp.CheckGeo {
		a.triggerGeo(true)
	}
	a.mu.Lock()
	a.st.Pending = map[string]Traffic{}
	a.st.Total = Traffic{}
	a.saveState()
	rev := a.st.Revision
	a.mu.Unlock()
	if len(resp.Kick) > 0 {
		log.Printf("kicking %d user(s): %s", len(resp.Kick), strings.Join(resp.Kick, ","))
		if a.hy2 != nil {
			a.hy2.Kick(resp.Kick)
		}
	}
	if resp.Revision != rev {
		a.sync(false)
		if a.xray != nil && len(resp.Kick) > 0 {
			a.xray.KickConnections(resp.Kick)
		}
	}
}

func systemInfo(a *Agent) map[string]any {
	info := map[string]any{"os": osRelease(), "arch": runtime.GOARCH}
	if h, err := os.Hostname(); err == nil {
		info["hostname"] = h
	}
	if b, err := os.ReadFile("/proc/loadavg"); err == nil {
		var l1, l5, l15 float64
		fmt.Sscanf(string(b), "%f %f %f", &l1, &l5, &l15)
		info["load"] = []float64{l1, l5, l15}
	}
	if b, err := os.ReadFile("/proc/uptime"); err == nil {
		var up float64
		fmt.Sscanf(string(b), "%f", &up)
		info["uptime"] = int64(up)
	}
	if a.xray != nil {
		info["xray_running"] = serviceActive(a.cfg.Xray.Service)
	}
	if a.hy2 != nil {
		info["hy2_running"] = serviceActive(a.cfg.Hysteria2.Service)
	}
	info["online"] = len(a.online)
	return info
}

func osRelease() string {
	b, err := os.ReadFile("/etc/os-release")
	if err != nil {
		return runtime.GOOS
	}
	for _, line := range strings.Split(string(b), "\n") {
		if strings.HasPrefix(line, "PRETTY_NAME=") {
			return strings.Trim(strings.TrimPrefix(line, "PRETTY_NAME="), `"`)
		}
	}
	return runtime.GOOS
}

// Check runs a self-test: panel reachability, xray api, hysteria traffic api.
func Check(cfg *Config) int {
	a := NewAgent(cfg)
	ok := true
	var pc PanelConfig
	if err := a.request("GET", "/api/agent/v1/config", nil, &pc); err != nil {
		fmt.Println("✗ panel:", err)
		ok = false
	} else {
		n := 0
		for _, ib := range pc.Xray.Inbounds {
			n += len(ib.Clients)
		}
		fmt.Printf("✓ panel reachable, revision %s, %d xray client(s), %d hy2 user(s)\n", pc.Revision, n,
			len(pc.Hysteria2.Users))
	}
	if a.xray != nil {
		fmt.Println("  xray version:", a.xray.Version())
		if _, _, err := a.xray.queryStats(false); err != nil {
			fmt.Println("✗ xray stats api:", err)
			ok = false
		} else {
			fmt.Println("✓ xray stats api reachable at", cfg.Xray.API)
		}
	}
	if a.hy2 != nil {
		fmt.Println("  hysteria version:", a.hy2.Version())
		if _, err := a.hy2.Online(); err != nil {
			fmt.Println("✗ hysteria trafficStats api:", err)
			ok = false
		} else {
			fmt.Println("✓ hysteria trafficStats api reachable at", cfg.Hysteria2.TrafficAPI)
		}
	}
	geo := probeGeo()
	fmt.Printf("  geo probe: google=%s meta=%s\n", geo.GoogleRegion, geo.MetaRegion)
	if ok {
		return 0
	}
	return 1
}
