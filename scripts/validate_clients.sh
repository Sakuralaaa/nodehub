#!/usr/bin/env bash
# Validate generated subscriptions with real clients:  mihomo -t  and  sing-box check.
# Usage: MIHOMO=/path/mihomo SINGBOX=/path/sing-box NODEHUB_URL=http://127.0.0.1:8000 NODEHUB_TOKEN=nhk_... \
#        bash scripts/validate_clients.sh
set -euo pipefail
: "${NODEHUB_URL:?}" "${NODEHUB_TOKEN:?}"
MIHOMO=${MIHOMO:-mihomo}; SINGBOX=${SINGBOX:-sing-box}
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
tokens=$(curl -fsS -H "Authorization: Bearer $NODEHUB_TOKEN" "$NODEHUB_URL/api/v1/users" | python3 -c 'import sys,json;[print(u["username"],u["token"]) for u in json.load(sys.stdin)]')
fail=0
while read -r name tok; do
  curl -fsS "$NODEHUB_URL/sub/$tok?target=clash" -o "$W/$name.yaml"
  curl -fsS "$NODEHUB_URL/sub/$tok?target=singbox" -o "$W/$name.json"
  # strict: mihomo also logs non-fatal config problems at level=error — treat those as failures too
  if "$MIHOMO" -d "$W" -f "$W/$name.yaml" -t > "$W/$name.log" 2>&1 && ! grep -q 'level=error' "$W/$name.log"; then m=ok
  else m=FAIL; fail=1; grep 'level=error' "$W/$name.log" | head -3 >&2 || true; fi
  if "$SINGBOX" check -c "$W/$name.json" >/dev/null 2>&1; then s=ok; else s=FAIL; fail=1; fi
  printf '%-16s mihomo:%-5s sing-box:%s\n' "$name" "$m" "$s"
done <<< "$tokens"
exit $fail
