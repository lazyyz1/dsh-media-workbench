#!/bin/sh
# Tier-1 ZERO-RESTART hot cutoff adapter: install to /usr/local/sbin/office-media-disable (0755 root:root)
# Immediately disables /media routing, evicts active gateway media sessions, and halts outbox writes
# WITHOUT restarting dsh-sales-core or dsh-office-gateway (0s interruption to Sales!).
set -eu
umask 022
[ "$(id -u)" = 0 ] || exit 64

KILL_FILE="${OFFICE_MEDIA_KILL_FILE:-/run/dsh-office/media-disabled}"
OFFICE_HEALTH_URL="${OFFICE_HEALTH_URL:-http://127.0.0.1:3083/office-healthz}"
OFFICE_MEDIA_URL="${OFFICE_MEDIA_URL:-http://127.0.0.1:3083/media}"

# 1. Flip Tier-1 hot kill-switch file (takes effect within <=800ms in Core & Gateway, ZERO restart)
mkdir -p "$(dirname "$KILL_FILE")"
tmp="${KILL_FILE}.tmp.$$"
printf 'disabled\n' > "$tmp"
chmod 0644 "$tmp"
mv -f "$tmp" "$KILL_FILE"

# Wait 1s for 800ms cache TTL to roll over cleanly
sleep 1

# 2. Verify Sales/Office gateway remains healthy (200) while /media is denied (403/404/503)
if command -v curl >/dev/null 2>&1; then
  curl -fsS --max-time 3 "$OFFICE_HEALTH_URL" >/dev/null
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$OFFICE_MEDIA_URL" || printf '000')
  case "$code" in
    403|404|503) exit 0 ;;
    *) echo "Unexpected /media status after Tier-1 kill: $code" >&2; exit 1 ;;
  esac
fi
