// nodehub-agent: per-VPS agent for NodeHub.
//
//   - pulls the desired client list from the panel and applies it to Xray (config render + hot add/remove
//     through `xray api adu/rmu`, falling back to a restart) and to Hysteria2 (HTTP auth backend served here)
//   - reads per-user traffic from the Xray stats API and Hysteria2 trafficStats API and pushes deltas
//   - kicks users the panel says are over quota / expired
//   - `migrate` adds stats/api/auth hooks to existing configs (dry-run by default, with backups)
//
// Standard library only; build with CGO_ENABLED=0 for a static binary.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"
)

var version = "1.0.0"

type XrayConf struct {
	Enabled     bool     `json:"enabled"`
	Bin         string   `json:"bin"`
	Config      string   `json:"config"`   // live config xray.service reads
	Template    string   `json:"template"` // migrated base config (agent renders clients into it)
	API         string   `json:"api"`      // 127.0.0.1:10085
	Service     string   `json:"service"`
	ManagedTags []string `json:"managed_tags"` // empty = every tag the panel sends
	HotReload   bool     `json:"hot_reload"`   // use `xray api adu/rmu` instead of restarts when possible
}

type Hy2Conf struct {
	Enabled         bool     `json:"enabled"`
	Bin             string   `json:"bin"`
	Config          string   `json:"config"`
	Service         string   `json:"service"`
	AuthListen      string   `json:"auth_listen"` // 127.0.0.1:18980 (hysteria → agent)
	TrafficAPI      string   `json:"traffic_api"` // 127.0.0.1:18981 (agent → hysteria)
	TrafficSecret   string   `json:"traffic_secret"`
	LegacyPasswords []string `json:"legacy_passwords"` // pre-migration passwords that keep working (id "legacy")
}

type Config struct {
	PanelURL           string   `json:"panel_url"`
	NodeID             int      `json:"node_id"`
	Secret             string   `json:"secret"`
	IntervalSeconds    int      `json:"interval_seconds"`
	InsecureSkipVerify bool     `json:"insecure_skip_verify"`
	StateFile          string   `json:"state_file"`
	BackupDir          string   `json:"backup_dir"`
	Xray               XrayConf `json:"xray"`
	Hysteria2          Hy2Conf  `json:"hysteria2"`
}

func loadConfig(path string) (*Config, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	c := &Config{IntervalSeconds: 60}
	if err := json.Unmarshal(b, c); err != nil {
		return nil, fmt.Errorf("parse %s: %w", path, err)
	}
	def := func(p *string, v string) {
		if *p == "" {
			*p = v
		}
	}
	dir := filepath.Dir(path)
	def(&c.StateFile, "/var/lib/nodehub-agent/state.json")
	def(&c.BackupDir, filepath.Join(dir, "backups"))
	def(&c.Xray.Bin, "/usr/local/bin/xray")
	def(&c.Xray.Config, "/usr/local/etc/xray/config.json")
	def(&c.Xray.Template, filepath.Join(dir, "xray.template.json"))
	def(&c.Xray.API, "127.0.0.1:10085")
	def(&c.Xray.Service, "xray")
	def(&c.Hysteria2.Bin, "/usr/local/bin/hysteria")
	def(&c.Hysteria2.Config, "/etc/hysteria/config.yaml")
	def(&c.Hysteria2.Service, "hysteria-server")
	def(&c.Hysteria2.AuthListen, "127.0.0.1:18980")
	def(&c.Hysteria2.TrafficAPI, "127.0.0.1:18981")
	if c.IntervalSeconds < 10 {
		c.IntervalSeconds = 10
	}
	if c.PanelURL == "" || c.NodeID == 0 || c.Secret == "" {
		return nil, fmt.Errorf("config needs panel_url, node_id and secret")
	}
	return c, nil
}

func usage() {
	fmt.Fprintf(os.Stderr, `nodehub-agent %s

Usage:
  nodehub-agent run       -c /etc/nodehub-agent/config.json
  nodehub-agent migrate   -c /etc/nodehub-agent/config.json [--apply] [--drop-legacy]
  nodehub-agent rollback  -c /etc/nodehub-agent/config.json --backup <dir>
  nodehub-agent check     -c /etc/nodehub-agent/config.json   (connectivity + permissions self-test)
  nodehub-agent version
`, version)
}

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}
	cmd := os.Args[1]
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	cfgPath := fs.String("c", "/etc/nodehub-agent/config.json", "config file")
	apply := fs.Bool("apply", false, "migrate: actually write files and restart services (default is dry-run)")
	dropLegacy := fs.Bool("drop-legacy", false, "migrate: remove pre-existing clients/passwords instead of keeping them")
	backup := fs.String("backup", "", "rollback: backup directory to restore")
	_ = fs.Parse(os.Args[2:])
	log.SetFlags(log.LstdFlags | log.Lmsgprefix)
	log.SetPrefix("[agent] ")

	switch cmd {
	case "version", "-v", "--version":
		fmt.Println(version)
		return
	case "run", "migrate", "rollback", "check":
	default:
		usage()
		os.Exit(2)
	}
	cfg, err := loadConfig(*cfgPath)
	if err != nil {
		log.Fatalf("config: %v", err)
	}
	switch cmd {
	case "migrate":
		if err := Migrate(cfg, *apply, !*dropLegacy, *cfgPath); err != nil {
			log.Fatalf("migrate: %v", err)
		}
	case "rollback":
		if err := Rollback(cfg, *backup); err != nil {
			log.Fatalf("rollback: %v", err)
		}
	case "check":
		os.Exit(Check(cfg))
	case "run":
		a := NewAgent(cfg)
		stop := make(chan os.Signal, 1)
		signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
		go func() { <-stop; log.Println("shutting down"); a.Shutdown(); os.Exit(0) }()
		a.Run(time.Duration(cfg.IntervalSeconds) * time.Second)
	}
}
