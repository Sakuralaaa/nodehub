#!/usr/bin/env bash
# NodeHub agent installer.
#   curl -fsSL https://panel.example.com/agent/install.sh | sudo bash -s -- \
#        --panel https://panel.example.com --node-id 1 --secret nhs_xxx
#
# What it does (and does NOT do):
#   * downloads the static agent binary from your panel to /usr/local/bin/nodehub-agent
#   * writes /etc/nodehub-agent/config.json (kept if it already exists) and a systemd unit
#   * detects your xray / hysteria config paths from their systemd units
#   * runs `nodehub-agent migrate` in DRY-RUN mode: nothing in xray/hysteria is changed yet.
#     Review the proposal it prints, then run the --apply command it shows you.
#   * never touches the Komari agent or any other service.
set -euo pipefail

PANEL="" NODE_ID="" SECRET="" INSECURE=false XRAY=true HY2=true HOT=true
while [ $# -gt 0 ]; do
  case "$1" in
    --panel) PANEL="${2%/}"; shift 2 ;;
    --node-id) NODE_ID="$2"; shift 2 ;;
    --secret) SECRET="$2"; shift 2 ;;
    --insecure) INSECURE=true; shift ;;
    --no-xray) XRAY=false; shift ;;
    --no-hysteria) HY2=false; shift ;;
    --restart-mode) HOT=false; shift ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done
[ -n "$PANEL" ] && [ -n "$NODE_ID" ] && [ -n "$SECRET" ] || { echo "usage: install.sh --panel URL --node-id N --secret S" >&2; exit 2; }
[ "$(id -u)" = 0 ] || { echo "please run as root" >&2; exit 1; }

case "$(uname -m)" in
  x86_64|amd64) ARCH=amd64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  *) echo "unsupported arch $(uname -m)" >&2; exit 1 ;;
esac
CURL=(curl -fsSL --retry 3)
$INSECURE && CURL+=(-k)

echo "==> downloading nodehub-agent ($ARCH) from $PANEL"
TMP=$(mktemp)
"${CURL[@]}" -o "$TMP" "$PANEL/agent/download/nodehub-agent-linux-$ARCH"
install -m 0755 "$TMP" /usr/local/bin/nodehub-agent
rm -f "$TMP"
/usr/local/bin/nodehub-agent version

unit_arg() { # extract "-c/-config/--config <path>" from a systemd unit's ExecStart
  systemctl cat "$1" 2>/dev/null | grep -E '^ExecStart=' | tail -1 | \
    grep -oE '(-c|-config|--config)[ =]+[^ ]+' | head -1 | sed -E 's/^(-c|-config|--config)[ =]+//'
}
unit_bin() { systemctl cat "$1" 2>/dev/null | grep -E '^ExecStart=' | tail -1 | sed -E 's/^ExecStart=[-@+!]*//' | awk '{print $1}'; }

XRAY_CFG=$(unit_arg xray || true); XRAY_CFG=${XRAY_CFG:-/usr/local/etc/xray/config.json}
XRAY_BIN=$(unit_bin xray || true); XRAY_BIN=${XRAY_BIN:-/usr/local/bin/xray}
HY_CFG=$(unit_arg hysteria-server || true); HY_CFG=${HY_CFG:-/etc/hysteria/config.yaml}
HY_BIN=$(unit_bin hysteria-server || true); HY_BIN=${HY_BIN:-/usr/local/bin/hysteria}
[ -f "$XRAY_CFG" ] || { echo "!! xray config not found at $XRAY_CFG — disabling xray management"; XRAY=false; }
[ -f "$HY_CFG" ] || { echo "!! hysteria config not found at $HY_CFG — disabling hysteria management"; HY2=false; }
echo "==> xray: $XRAY ($XRAY_BIN, $XRAY_CFG)   hysteria2: $HY2 ($HY_BIN, $HY_CFG)"

mkdir -p /etc/nodehub-agent /var/lib/nodehub-agent
chmod 700 /etc/nodehub-agent /var/lib/nodehub-agent
CONF=/etc/nodehub-agent/config.json
if [ -f "$CONF" ]; then
  echo "==> keeping existing $CONF (updating panel/node/secret only)"
  python3 - "$CONF" "$PANEL" "$NODE_ID" "$SECRET" <<'PY' 2>/dev/null || sed -i "s#\"secret\": \"[^\"]*\"#\"secret\": \"$SECRET\"#" "$CONF"
import json, sys
p, panel, nid, sec = sys.argv[1:]
c = json.load(open(p)); c.update(panel_url=panel, node_id=int(nid), secret=sec)
json.dump(c, open(p, "w"), indent=2)
PY
else
  cat > "$CONF" <<EOF
{
  "panel_url": "$PANEL",
  "node_id": $NODE_ID,
  "secret": "$SECRET",
  "interval_seconds": 60,
  "insecure_skip_verify": $INSECURE,
  "state_file": "/var/lib/nodehub-agent/state.json",
  "backup_dir": "/etc/nodehub-agent/backups",
  "xray": {
    "enabled": $XRAY,
    "bin": "$XRAY_BIN",
    "config": "$XRAY_CFG",
    "template": "/etc/nodehub-agent/xray.template.json",
    "api": "127.0.0.1:10085",
    "service": "xray",
    "hot_reload": $HOT
  },
  "hysteria2": {
    "enabled": $HY2,
    "bin": "$HY_BIN",
    "config": "$HY_CFG",
    "service": "hysteria-server",
    "auth_listen": "127.0.0.1:18980",
    "traffic_api": "127.0.0.1:18981"
  }
}
EOF
fi
chmod 600 "$CONF"

cat > /etc/systemd/system/nodehub-agent.service <<'EOF'
[Unit]
Description=NodeHub agent (user sync + traffic stats for Xray / Hysteria2)
After=network-online.target
Wants=network-online.target
Before=hysteria-server.service

[Service]
Type=simple
ExecStart=/usr/local/bin/nodehub-agent run -c /etc/nodehub-agent/config.json
Restart=always
RestartSec=5
# needs root: rewrites xray/hysteria configs and restarts their units
User=root
NoNewPrivileges=true
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload 2>/dev/null || echo "!! systemctl not available — unit written, reload systemd manually"

echo
echo "==> migration preview (DRY-RUN, nothing changed):"
/usr/local/bin/nodehub-agent migrate -c "$CONF" || true
cat <<EOF

When the preview looks right:
  nodehub-agent migrate -c $CONF --apply
  systemctl enable --now nodehub-agent
  systemctl restart hysteria-server
  nodehub-agent check -c $CONF
EOF
