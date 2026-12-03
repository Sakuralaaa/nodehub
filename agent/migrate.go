package main

import (
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// DiscoveredInbound is reported to the panel so endpoints appear without manual entry.
type DiscoveredInbound struct {
	Tag         string `json:"tag"`
	Protocol    string `json:"protocol"`
	Listen      string `json:"listen,omitempty"`
	Port        int    `json:"port"`
	Transport   string `json:"transport,omitempty"`
	Security    string `json:"security,omitempty"`
	SNI         string `json:"sni,omitempty"`
	Path        string `json:"path,omitempty"`
	WSHost      string `json:"ws_host,omitempty"`
	ServiceName string `json:"service_name,omitempty"`
	ALPN        string `json:"alpn,omitempty"`
	Flow        string `json:"flow,omitempty"`
	RealityPBK  string `json:"reality_pbk,omitempty"`
	RealitySID  string `json:"reality_sid,omitempty"`
	Fingerprint string `json:"fingerprint,omitempty"`
	Obfs        string `json:"obfs,omitempty"`
	ObfsPass    string `json:"obfs_password,omitempty"`
	Clients     int    `json:"-"`
}

var managedProtocols = map[string]bool{"vless": true, "vmess": true, "trojan": true}

func stripJSONComments(b []byte) []byte {
	var out []string
	for _, line := range strings.Split(string(b), "\n") {
		t := strings.TrimSpace(line)
		if strings.HasPrefix(t, "//") || strings.HasPrefix(t, "#") {
			continue
		}
		out = append(out, line)
	}
	return []byte(strings.Join(out, "\n"))
}

func m(v any) map[string]any {
	r, _ := v.(map[string]any)
	return r
}

func s(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case float64:
		return strconv.Itoa(int(t))
	}
	return ""
}

func realityPublicKey(priv string) string {
	raw, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(priv, "="))
	if err != nil || len(raw) != 32 {
		return ""
	}
	k, err := ecdh.X25519().NewPrivateKey(raw)
	if err != nil {
		return ""
	}
	return base64.RawURLEncoding.EncodeToString(k.PublicKey().Bytes())
}

// PatchXray adds stats/api/policy, tags every managed inbound and gives legacy clients an email.
// It never touches ports, certificates, Reality keys, fallbacks or routing of the existing inbounds.
func PatchXray(raw []byte, apiAddr string, keepLegacy bool) ([]byte, []DiscoveredInbound, []string, error) {
	var cfg map[string]any
	if err := json.Unmarshal(stripJSONComments(raw), &cfg); err != nil {
		return nil, nil, nil, fmt.Errorf("xray config is not valid JSON: %w", err)
	}
	var notes []string
	if _, ok := cfg["stats"]; !ok {
		cfg["stats"] = map[string]any{}
		notes = append(notes, "+ stats: {}")
	}
	api := m(cfg["api"])
	freshAPI := api == nil
	if api == nil {
		api = map[string]any{"tag": "nodehub-api", "listen": apiAddr}
		cfg["api"] = api
		notes = append(notes, "+ api.listen "+apiAddr+" (HandlerService, StatsService)")
	}
	svcs := map[string]bool{}
	var list []any
	if l, ok := api["services"].([]any); ok {
		list = l
		for _, x := range l {
			svcs[s(x)] = true
		}
	}
	for _, need := range []string{"HandlerService", "StatsService"} {
		if !svcs[need] {
			list = append(list, need)
			if !freshAPI {
				notes = append(notes, "+ api.services "+need)
			}
		}
	}
	api["services"] = list
	if _, ok := api["listen"]; !ok {
		// legacy style api via dokodemo inbound + routing rule: keep it, just make sure the inbound exists
		tag := s(api["tag"])
		found := false
		for _, ib := range anyList(cfg["inbounds"]) {
			if s(m(ib)["tag"]) == tag {
				found = true
			}
		}
		if !found {
			api["listen"] = apiAddr
			notes = append(notes, "+ api.listen "+apiAddr)
		}
	}
	policy := m(cfg["policy"])
	if policy == nil {
		policy = map[string]any{}
		cfg["policy"] = policy
	}
	levels := m(policy["levels"])
	if levels == nil {
		levels = map[string]any{}
		policy["levels"] = levels
	}
	l0 := m(levels["0"])
	if l0 == nil {
		l0 = map[string]any{}
		levels["0"] = l0
	}
	if l0["statsUserUplink"] != true || l0["statsUserDownlink"] != true {
		notes = append(notes, "+ policy.levels.0.statsUserUplink/Downlink = true")
	}
	l0["statsUserUplink"], l0["statsUserDownlink"] = true, true
	sys := m(policy["system"])
	if sys == nil {
		sys = map[string]any{}
		policy["system"] = sys
	}
	sys["statsInboundUplink"], sys["statsInboundDownlink"] = true, true

	var disc []DiscoveredInbound
	for i, rawIb := range anyList(cfg["inbounds"]) {
		ib := m(rawIb)
		if ib == nil {
			continue
		}
		proto := s(ib["protocol"])
		port, _ := strconv.Atoi(s(ib["port"]))
		if !managedProtocols[proto] {
			continue
		}
		tag := s(ib["tag"])
		if tag == "" {
			tag = fmt.Sprintf("nh-%s-%d", proto, port)
			if port == 0 {
				tag = fmt.Sprintf("nh-%s-%d", proto, i)
			}
			ib["tag"] = tag
			notes = append(notes, fmt.Sprintf("+ inbound #%d (%s:%d) tagged %q", i, proto, port, tag))
		}
		settings := m(ib["settings"])
		if settings == nil {
			settings = map[string]any{}
			ib["settings"] = settings
		}
		d := DiscoveredInbound{Tag: tag, Protocol: proto, Port: port, Listen: s(ib["listen"])}
		clients := anyList(settings["clients"])
		if keepLegacy {
			for j, c := range clients {
				cm := m(c)
				if cm == nil {
					continue
				}
				if d.Flow == "" {
					d.Flow = s(cm["flow"])
				}
				if s(cm["email"]) == "" {
					cm["email"] = fmt.Sprintf("legacy-%s-%d", tag, j)
				}
			}
			notes = append(notes, fmt.Sprintf("= inbound %q: keeping %d existing client(s) as legacy", tag, len(clients)))
		} else {
			for _, c := range clients {
				if d.Flow == "" {
					d.Flow = s(m(c)["flow"])
				}
			}
			settings["clients"] = []any{}
			notes = append(notes, fmt.Sprintf("- inbound %q: dropping %d existing client(s)", tag, len(clients)))
		}
		d.Clients = len(clients)
		ss := m(ib["streamSettings"])
		net := s(ss["network"])
		switch net {
		case "", "raw", "tcp":
			net = "tcp"
		case "splithttp":
			net = "xhttp"
		}
		d.Transport = net
		d.Security = s(ss["security"])
		if d.Security == "" {
			d.Security = "none"
		}
		if t := m(ss["tlsSettings"]); t != nil {
			d.SNI = s(t["serverName"])
			if a := anyList(t["alpn"]); len(a) > 0 {
				var al []string
				for _, x := range a {
					al = append(al, s(x))
				}
				d.ALPN = strings.Join(al, ",")
			}
		}
		if r := m(ss["realitySettings"]); r != nil {
			if n := anyList(r["serverNames"]); len(n) > 0 {
				d.SNI = s(n[0])
			}
			for _, sid := range anyList(r["shortIds"]) {
				if s(sid) != "" {
					d.RealitySID = s(sid)
					break
				}
			}
			d.RealityPBK = realityPublicKey(s(r["privateKey"]))
			d.Fingerprint = "chrome"
		}
		for _, k := range []string{"wsSettings", "httpupgradeSettings", "xhttpSettings", "splithttpSettings"} {
			if w := m(ss[k]); w != nil {
				d.Path = s(w["path"])
				d.WSHost = s(w["host"])
				if d.WSHost == "" {
					d.WSHost = s(m(w["headers"])["Host"])
				}
			}
		}
		if g := m(ss["grpcSettings"]); g != nil {
			d.ServiceName = s(g["serviceName"])
		}
		disc = append(disc, d)
	}
	out, err := json.MarshalIndent(cfg, "", "  ")
	return out, disc, notes, err
}

func anyList(v any) []any {
	l, _ := v.([]any)
	return l
}

// ---------------------------------------------------------------- hysteria2 YAML (line based, no deps)

type yamlBlock struct {
	key   string
	lines []string
}

var topKeyRe = regexp.MustCompile(`^([A-Za-z_][\w-]*):(\s.*)?$`)

func splitTop(text string) []yamlBlock {
	var blocks []yamlBlock
	cur := yamlBlock{}
	for _, line := range strings.Split(strings.TrimRight(text, "\n"), "\n") {
		if mm := topKeyRe.FindStringSubmatch(line); mm != nil {
			blocks = append(blocks, cur)
			cur = yamlBlock{key: mm[1]}
		}
		cur.lines = append(cur.lines, line)
	}
	return append(blocks, cur)
}

func joinTop(blocks []yamlBlock) string {
	var out []string
	for _, b := range blocks {
		out = append(out, b.lines...)
	}
	return strings.Join(out, "\n") + "\n"
}

func yamlScalar(line string) string {
	_, v, ok := strings.Cut(line, ":")
	if !ok {
		return ""
	}
	v = strings.TrimSpace(v)
	if i := strings.Index(v, " #"); i >= 0 {
		v = strings.TrimSpace(v[:i])
	}
	return strings.Trim(v, `"'`)
}

type Hy2Info struct {
	Port      int
	Domain    string
	Obfs      string
	ObfsPass  string
	Passwords []string
	AuthType  string
}

func InspectHy2(text string) Hy2Info {
	info := Hy2Info{Port: 443}
	for _, b := range splitTop(text) {
		switch b.key {
		case "listen":
			v := yamlScalar(b.lines[0])
			if i := strings.LastIndex(v, ":"); i >= 0 {
				if p, err := strconv.Atoi(v[i+1:]); err == nil {
					info.Port = p
				}
			}
		case "acme":
			for i, l := range b.lines {
				if strings.Contains(l, "domains:") {
					for _, d := range b.lines[i+1:] {
						t := strings.TrimSpace(d)
						if strings.HasPrefix(t, "- ") {
							info.Domain = strings.Trim(strings.TrimSpace(t[2:]), `"'`)
							break
						}
					}
				}
			}
		case "auth":
			inUserpass := false
			for _, l := range b.lines[1:] {
				t := strings.TrimSpace(l)
				switch {
				case strings.HasPrefix(t, "type:"):
					info.AuthType = yamlScalar(t)
				case strings.HasPrefix(t, "password:"):
					info.Passwords = append(info.Passwords, yamlScalar(t))
				case strings.HasPrefix(t, "userpass:"):
					inUserpass = true
				case inUserpass && strings.Contains(t, ":") && !strings.HasPrefix(t, "#"):
					info.Passwords = append(info.Passwords, yamlScalar(t))
				}
			}
		case "obfs":
			for _, l := range b.lines[1:] {
				t := strings.TrimSpace(l)
				if strings.HasPrefix(t, "type:") {
					info.Obfs = yamlScalar(t)
				}
				if strings.HasPrefix(t, "password:") {
					info.ObfsPass = yamlScalar(t)
				}
			}
		}
	}
	return info
}

// PatchHy2 replaces the auth block with the agent's HTTP backend and enables trafficStats.
func PatchHy2(text, authListen, trafficListen, trafficSecret string) string {
	blocks := splitTop(text)
	authBlock := yamlBlock{key: "auth", lines: []string{
		"auth: # managed by nodehub-agent (original kept in backup)",
		"  type: http",
		"  http:",
		"    url: http://" + authListen + "/auth",
		"",
	}}
	tsBlock := yamlBlock{key: "trafficStats", lines: []string{
		"trafficStats: # managed by nodehub-agent",
		"  listen: " + trafficListen,
		"  secret: " + trafficSecret,
		"",
	}}
	var out []yamlBlock
	seenAuth, seenTS := false, false
	for _, b := range blocks {
		switch b.key {
		case "auth":
			out = append(out, authBlock)
			seenAuth = true
		case "trafficStats":
			out = append(out, tsBlock)
			seenTS = true
		default:
			out = append(out, b)
		}
	}
	if !seenAuth {
		out = append(out, authBlock)
	}
	if !seenTS {
		out = append(out, tsBlock)
	}
	return joinTop(out)
}

// ---------------------------------------------------------------- migrate / rollback

func copyFile(src, dst string) error {
	b, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	_ = os.MkdirAll(filepath.Dir(dst), 0o700)
	if _, err := os.Stat(dst); err == nil {
		return writePreserving(dst, b, 0o600)
	}
	return os.WriteFile(dst, b, 0o600)
}

func randHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func Migrate(cfg *Config, apply, keepLegacy bool, cfgPath string) error {
	ts := time.Now().Format("20060102-150405")
	bdir := filepath.Join(cfg.BackupDir, ts)
	mode := "DRY-RUN (nothing on the system is changed; add --apply to execute)"
	if apply {
		mode = "APPLY"
	}
	fmt.Printf("== nodehub-agent migrate — %s\n== backup/proposal dir: %s\n\n", mode, bdir)
	if err := os.MkdirAll(bdir, 0o700); err != nil {
		return err
	}
	var discovered []DiscoveredInbound
	report := map[string]any{"agent_version": version}

	var xrayPatched []byte
	if cfg.Xray.Enabled {
		cfg.Xray.Config = findXrayConfig(cfg.Xray.Config)
		raw, err := os.ReadFile(cfg.Xray.Config)
		if err != nil {
			return fmt.Errorf("read xray config: %w", err)
		}
		if err := copyFile(cfg.Xray.Config, filepath.Join(bdir, "xray.config.json.orig")); err != nil {
			return err
		}
		patched, disc, notes, err := PatchXray(raw, cfg.Xray.API, keepLegacy)
		if err != nil {
			return err
		}
		xrayPatched = patched
		discovered = append(discovered, disc...)
		_ = os.WriteFile(filepath.Join(bdir, "xray.template.proposed.json"), patched, 0o600)
		fmt.Printf("[xray] %s\n", cfg.Xray.Config)
		for _, n := range notes {
			fmt.Println("   ", n)
		}
		for _, d := range disc {
			fmt.Printf("    · %-28s %-7s %-5d %-6s %-8s sni=%s path=%s clients=%d\n", d.Tag, d.Protocol, d.Port,
				d.Transport, d.Security, d.SNI, d.Path, d.Clients)
			if isLoopback(d.Listen) {
				fmt.Printf("      ! listens on %s — probably behind Nginx/Caddy. It is registered DISABLED; set the public\n"+
					"        port/TLS/SNI of this endpoint in the panel, then enable it.\n", d.Listen)
			}
		}
		tmp := filepath.Join(bdir, "xray.test.json")
		_ = os.WriteFile(tmp, patched, 0o600)
		if msg, err := exec.Command(cfg.Xray.Bin, "run", "-test", "-c", tmp).CombinedOutput(); err != nil {
			fmt.Printf("    ! xray -test failed on the proposed config: %v\n%s\n", err, truncate(string(msg), 600))
			if apply {
				return fmt.Errorf("aborting: proposed xray config does not validate")
			}
		} else {
			fmt.Println("    ✓ xray -test OK on proposed config")
		}
		_ = os.Remove(tmp)
		x := &Xray{c: cfg.Xray}
		report["xray_version"] = x.Version()
	}

	var hy2Patched string
	if cfg.Hysteria2.Enabled {
		raw, err := os.ReadFile(cfg.Hysteria2.Config)
		if err != nil {
			return fmt.Errorf("read hysteria config: %w", err)
		}
		if err := copyFile(cfg.Hysteria2.Config, filepath.Join(bdir, "hysteria.config.yaml.orig")); err != nil {
			return err
		}
		info := InspectHy2(string(raw))
		if cfg.Hysteria2.TrafficSecret == "" {
			cfg.Hysteria2.TrafficSecret = randHex(16)
		}
		hy2Patched = PatchHy2(string(raw), cfg.Hysteria2.AuthListen, cfg.Hysteria2.TrafficAPI, cfg.Hysteria2.TrafficSecret)
		_ = os.WriteFile(filepath.Join(bdir, "hysteria.config.proposed.yaml"), []byte(hy2Patched), 0o600)
		fmt.Printf("\n[hysteria2] %s (port %d, domain %q, auth type %q, %d existing password(s))\n",
			cfg.Hysteria2.Config, info.Port, info.Domain, info.AuthType, len(info.Passwords))
		fmt.Printf("    ~ auth → http://%s/auth (served by this agent)\n", cfg.Hysteria2.AuthListen)
		fmt.Printf("    + trafficStats on %s (secret stored in agent config)\n", cfg.Hysteria2.TrafficAPI)
		if keepLegacy && len(info.Passwords) > 0 {
			cfg.Hysteria2.LegacyPasswords = info.Passwords
			fmt.Println("    = existing password(s) keep working as id \"legacy\" until you run with --drop-legacy")
		}
		discovered = append(discovered, DiscoveredInbound{Tag: "hysteria2", Protocol: "hysteria2", Port: info.Port,
			SNI: info.Domain, Obfs: info.Obfs, ObfsPass: info.ObfsPass})
		h := NewHy2Auth(cfg.Hysteria2)
		report["hy2_version"] = h.Version()
	}

	if !apply {
		fmt.Printf("\nProposed files written to %s — review them, then run:\n  nodehub-agent migrate -c %s --apply\n",
			bdir, cfgPath)
		return nil
	}

	// ---- apply
	if cfg.Xray.Enabled {
		if err := os.WriteFile(cfg.Xray.Template, xrayPatched, 0o600); err != nil {
			return err
		}
		if err := writePreserving(cfg.Xray.Config, xrayPatched, 0o644); err != nil {
			return err
		}
		if err := restartService(cfg.Xray.Service); err != nil {
			_ = copyFile(filepath.Join(bdir, "xray.config.json.orig"), cfg.Xray.Config)
			_ = restartService(cfg.Xray.Service)
			return fmt.Errorf("xray restart failed, original restored: %w", err)
		}
		fmt.Println("✓ xray config migrated and restarted")
	}
	if cfg.Hysteria2.Enabled {
		if err := writePreserving(cfg.Hysteria2.Config, []byte(hy2Patched), 0o644); err != nil {
			return err
		}
		fmt.Println("✓ hysteria config migrated (restart happens after the agent auth backend is up)")
	}
	// persist generated secrets / legacy passwords into the agent config
	b, _ := json.MarshalIndent(cfg, "", "  ")
	if err := os.WriteFile(cfgPath, b, 0o600); err != nil {
		return err
	}
	a := NewAgent(cfg)
	if err := a.request("POST", "/api/agent/v1/discover", map[string]any{"inbounds": discovered,
		"xray_version": report["xray_version"], "hy2_version": report["hy2_version"],
		"agent_version": version}, nil); err != nil {
		log.Printf("could not register discovered inbounds with the panel: %v", err)
	} else {
		fmt.Printf("✓ registered %d inbound(s) with the panel\n", len(discovered))
	}
	fmt.Printf(`
Next:
  systemctl enable --now nodehub-agent
  systemctl restart %s         # picks up HTTP auth (agent must be running first)
  nodehub-agent check -c %s
Rollback any time:
  nodehub-agent rollback -c %s --backup %s
`, cfg.Hysteria2.Service, cfgPath, cfgPath, bdir)
	return nil
}

func Rollback(cfg *Config, dir string) error {
	if dir == "" {
		return fmt.Errorf("--backup <dir> is required (see %s)", cfg.BackupDir)
	}
	if _, err := os.Stat(filepath.Join(dir, "xray.config.json.orig")); err == nil && cfg.Xray.Enabled {
		if err := copyFile(filepath.Join(dir, "xray.config.json.orig"), findXrayConfig(cfg.Xray.Config)); err != nil {
			return err
		}
		_ = os.Chmod(findXrayConfig(cfg.Xray.Config), 0o644)
		_ = os.Remove(cfg.Xray.Template)
		if err := restartService(cfg.Xray.Service); err != nil {
			return err
		}
		fmt.Println("✓ xray config restored")
	}
	if _, err := os.Stat(filepath.Join(dir, "hysteria.config.yaml.orig")); err == nil && cfg.Hysteria2.Enabled {
		if err := copyFile(filepath.Join(dir, "hysteria.config.yaml.orig"), cfg.Hysteria2.Config); err != nil {
			return err
		}
		if err := restartService(cfg.Hysteria2.Service); err != nil {
			return err
		}
		fmt.Println("✓ hysteria config restored")
	}
	fmt.Println("Stop the agent with: systemctl disable --now nodehub-agent")
	return nil
}

// writePreserving writes data to path keeping the existing file's mode and owner (xray often runs as
// nobody and hysteria as the hysteria user, so a root-only 0600 file would break them).
func writePreserving(path string, data []byte, defMode os.FileMode) error {
	mode, uid, gid := defMode, -1, -1
	if st, err := os.Stat(path); err == nil {
		mode = st.Mode().Perm()
		uid, gid = fileOwner(st)
	}
	tmp := path + ".nodehub.tmp"
	if err := os.WriteFile(tmp, data, mode); err != nil {
		return err
	}
	_ = os.Chmod(tmp, mode)
	if uid >= 0 {
		_ = os.Chown(tmp, uid, gid)
	}
	return os.Rename(tmp, path)
}

func isLoopback(listen string) bool {
	return strings.HasPrefix(listen, "127.") || listen == "::1" || listen == "localhost" || strings.HasPrefix(listen, "/") ||
		strings.HasPrefix(listen, "@")
}
