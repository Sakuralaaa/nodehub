package main

import (
	"encoding/json"
	"fmt"
	"log"
	"os"
	"os/exec"
	"sort"
	"strconv"
	"strings"
	"time"
)

type Xray struct {
	c       XrayConf
	version string
	verAt   time.Time
}

func (x *Xray) Version() string {
	if x.version != "" && time.Since(x.verAt) < time.Hour {
		return x.version
	}
	out, err := exec.Command(x.c.Bin, "version").Output()
	if err == nil {
		f := strings.Fields(string(out))
		if len(f) >= 2 {
			x.version = f[1]
			x.verAt = time.Now()
		}
	}
	return x.version
}

func (x *Xray) managed(tag string) bool {
	if len(x.c.ManagedTags) == 0 {
		return true
	}
	for _, t := range x.c.ManagedTags {
		if t == tag {
			return true
		}
	}
	return false
}

// RenderConfig merges panel clients into the template. Clients already in the template (legacy, pre-migration)
// are kept unless their email collides with a panel-managed one.
func RenderConfig(template []byte, inbounds []PanelInbound, managed func(string) bool) ([]byte, error) {
	var cfg map[string]any
	if err := json.Unmarshal(template, &cfg); err != nil {
		return nil, fmt.Errorf("template: %w", err)
	}
	want := map[string]PanelInbound{}
	for _, ib := range inbounds {
		if managed(ib.Tag) {
			want[ib.Tag] = ib
		}
	}
	ibs, _ := cfg["inbounds"].([]any)
	for _, raw := range ibs {
		ib, ok := raw.(map[string]any)
		if !ok {
			continue
		}
		tag, _ := ib["tag"].(string)
		p, ok := want[tag]
		if !ok {
			continue
		}
		settings, _ := ib["settings"].(map[string]any)
		if settings == nil {
			settings = map[string]any{}
			ib["settings"] = settings
		}
		var clients []any
		if old, ok := settings["clients"].([]any); ok {
			for _, c := range old {
				if m, ok := c.(map[string]any); ok {
					if e, _ := m["email"].(string); userEmailRe.MatchString(e) {
						continue // stale panel client in template
					}
				}
				clients = append(clients, c)
			}
		}
		for _, c := range p.Clients {
			clients = append(clients, c)
		}
		if clients == nil {
			clients = []any{}
		}
		settings["clients"] = clients
	}
	return json.MarshalIndent(cfg, "", "  ")
}

func (x *Xray) Apply(inbounds []PanelInbound, applied map[string][]string, force bool) (map[string][]string, error) {
	tpl, err := os.ReadFile(x.c.Template)
	if err != nil {
		return applied, fmt.Errorf("read template %s (run `nodehub-agent migrate --apply` first): %w", x.c.Template, err)
	}
	out, err := RenderConfig(tpl, inbounds, x.managed)
	if err != nil {
		return applied, err
	}
	newApplied := map[string][]string{}
	byTag := map[string]PanelInbound{}
	for _, ib := range inbounds {
		if !x.managed(ib.Tag) {
			continue
		}
		byTag[ib.Tag] = ib
		newApplied[ib.Tag] = []string{}
		for _, c := range ib.Clients {
			if e, _ := c["email"].(string); e != "" {
				newApplied[ib.Tag] = append(newApplied[ib.Tag], e)
			}
		}
		sort.Strings(newApplied[ib.Tag])
	}
	old, _ := os.ReadFile(x.c.Config)
	if string(old) == string(out) && !force {
		return newApplied, nil
	}
	tmp := x.c.Config + ".nodehub.test.json"
	if err := os.WriteFile(tmp, out, 0o600); err != nil {
		return applied, err
	}
	msg, err := exec.Command(x.c.Bin, "run", "-test", "-c", tmp).CombinedOutput()
	_ = os.Remove(tmp)
	if err != nil {
		return applied, fmt.Errorf("xray -test rejected rendered config: %v: %s", err, truncate(string(msg), 400))
	}
	if err := writePreserving(x.c.Config, out, 0o644); err != nil {
		return applied, err
	}

	// Try hot update through HandlerService; fall back to a restart.
	if x.c.HotReload && !force && applied != nil {
		if err := x.hotUpdate(byTag, applied, newApplied); err == nil {
			return newApplied, nil
		} else {
			log.Printf("hot update failed, restarting xray: %v", err)
		}
	}
	if err := restartService(x.c.Service); err != nil {
		return applied, err
	}
	return newApplied, nil
}

func diff(a, b []string) (onlyA []string) {
	set := map[string]bool{}
	for _, s := range b {
		set[s] = true
	}
	for _, s := range a {
		if !set[s] {
			onlyA = append(onlyA, s)
		}
	}
	return
}

func (x *Xray) hotUpdate(byTag map[string]PanelInbound, oldA, newA map[string][]string) error {
	tags := map[string]bool{}
	for t := range oldA {
		tags[t] = true
	}
	for t := range newA {
		tags[t] = true
	}
	for tag := range tags {
		if rm := diff(oldA[tag], newA[tag]); len(rm) > 0 {
			args := append([]string{"api", "rmu", "-s", x.c.API, "-tag=" + tag}, rm...)
			msg, err := exec.Command(x.c.Bin, args...).CombinedOutput()
			// "not found" is fine (already gone); any other failure falls back to a restart
			if err != nil || (!strings.Contains(string(msg), "Removed") && !strings.Contains(string(msg), "not found")) {
				return fmt.Errorf("rmu %s: %v %s", tag, err, truncate(string(msg), 300))
			}
		}
		add := diff(newA[tag], oldA[tag])
		if len(add) == 0 {
			continue
		}
		addSet := map[string]bool{}
		for _, e := range add {
			addSet[e] = true
		}
		ib := byTag[tag]
		var clients []map[string]any
		for _, c := range ib.Clients {
			if e, _ := c["email"].(string); addSet[e] {
				clients = append(clients, c)
			}
		}
		settings := map[string]any{"clients": clients}
		if ib.Protocol == "vless" {
			settings["decryption"] = "none"
		}
		// adu builds a full inbound from this snippet, so it needs a (dummy) listen/port; only users are used
		doc := map[string]any{"inbounds": []any{map[string]any{"tag": tag, "protocol": ib.Protocol,
			"listen": "127.0.0.1", "port": 1, "settings": settings}}}
		f, err := os.CreateTemp("", "nodehub-adu-*.json")
		if err != nil {
			return err
		}
		_ = json.NewEncoder(f).Encode(doc)
		f.Close()
		msg, err := exec.Command(x.c.Bin, "api", "adu", "-s", x.c.API, f.Name()).CombinedOutput()
		os.Remove(f.Name())
		// `xray api adu` exits 0 even when it fails; trust the summary line instead
		if err != nil || !strings.Contains(string(msg), fmt.Sprintf("Added %d user", len(clients))) {
			return fmt.Errorf("adu %s: %v %s", tag, err, truncate(string(msg), 300))
		}
	}
	return nil
}

// KickConnections: Xray cannot drop a single user's live connections; removing the user blocks new ones.
// With hot reload enabled we restart once so long-lived connections of kicked users are closed too.
func (x *Xray) KickConnections(emails []string) {
	if x.c.HotReload {
		if err := restartService(x.c.Service); err != nil {
			log.Printf("restart xray for kick: %v", err)
		}
	}
}

func (x *Xray) QueryStats() (map[string]Traffic, Traffic, error) { return x.queryStats(true) }

func (x *Xray) queryStats(reset bool) (map[string]Traffic, Traffic, error) {
	args := []string{"api", "statsquery", "-s", x.c.API, "-pattern", ""}
	if reset {
		args = append(args, "-reset")
	}
	out, err := exec.Command(x.c.Bin, args...).Output()
	if err != nil {
		return nil, Traffic{}, fmt.Errorf("statsquery: %w", err)
	}
	return ParseStats(out)
}

// ParseStats parses `xray api statsquery` JSON. Values may be numbers or strings (protojson int64).
func ParseStats(out []byte) (map[string]Traffic, Traffic, error) {
	var resp struct {
		Stat []struct {
			Name  string          `json:"name"`
			Value json.RawMessage `json:"value"`
		} `json:"stat"`
	}
	users := map[string]Traffic{}
	var total Traffic
	if len(strings.TrimSpace(string(out))) == 0 {
		return users, total, nil
	}
	if err := json.Unmarshal(out, &resp); err != nil {
		return nil, total, fmt.Errorf("parse stats: %w", err)
	}
	for _, s := range resp.Stat {
		v, _ := strconv.ParseInt(strings.Trim(string(s.Value), `"`), 10, 64)
		p := strings.Split(s.Name, ">>>")
		if len(p) != 4 || p[2] != "traffic" {
			continue
		}
		switch p[0] {
		case "user":
			t := users[p[1]]
			if p[3] == "uplink" {
				t.Up += v
			} else {
				t.Down += v
			}
			users[p[1]] = t
		case "inbound":
			if p[1] == "api" || strings.HasPrefix(p[1], "nodehub-api") {
				continue
			}
			if p[3] == "uplink" {
				total.Up += v
			} else {
				total.Down += v
			}
		}
	}
	return users, total, nil
}

func restartService(name string) error {
	if name == "" || name == "none" { // "none": services are managed externally (containers, tests)
		return nil
	}
	if msg, err := exec.Command("systemctl", "restart", name).CombinedOutput(); err != nil {
		return fmt.Errorf("systemctl restart %s: %v %s", name, err, truncate(string(msg), 200))
	}
	return nil
}

func serviceActive(name string) bool {
	if name == "none" {
		return true
	}
	return exec.Command("systemctl", "is-active", "--quiet", name).Run() == nil
}

func findXrayConfig(hint string) string {
	for _, p := range []string{hint, "/usr/local/etc/xray/config.json", "/etc/xray/config.json",
		"/usr/local/etc/xray/config.jsonc"} {
		if p != "" {
			if _, err := os.Stat(p); err == nil {
				return p
			}
		}
	}
	return hint
}
