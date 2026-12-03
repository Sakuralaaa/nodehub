#!/bin/sh
# Make the bind-mounted data dir writable, then drop root and run the panel as uid 10001.
set -e
mkdir -p "${NODEHUB_DATA_DIR:-/data}"
chown -R nodehub:nodehub "${NODEHUB_DATA_DIR:-/data}" 2>/dev/null || true
if [ "$(id -u)" = 0 ]; then
  exec setpriv --reuid=nodehub --regid=nodehub --init-groups "$@"
fi
exec "$@"
