#!/bin/sh
# Production operators only. Never source gateway or sales configuration here.
set -eu
umask 077
[ "${1:-}" = "--disable-media" ] && [ "$#" = 1 ] && [ "$(id -u)" = 0 ] || exit 64
deadline=$(($(date +%s) + 30))
status=0
remaining() {
  left=$((deadline - $(date +%s)))
  [ "$left" -gt 0 ] && printf '%s' "$left" || printf '1'
}

# Step 1: Immediate local kill-switch flip (takes effect within 1s even before service stop)
CONTROL_FILE="${MEDIA_CONTROL_FILE:-/var/lib/dsh-media/runtime-control.json}"
if [ -d "$(dirname "$CONTROL_FILE")" ]; then
  tmp="${CONTROL_FILE}.tmp.$$"
  printf '{"MEDIA_MASTER_ENABLED":false,"MEDIA_UPLOAD_ENABLED":false,"MEDIA_PROCESS_ENABLED":false,"MEDIA_AI_ENABLED":false,"MEDIA_FEISHU_WRITE_ENABLED":false,"MEDIA_HAITUN_ENABLED":false}\n' > "$tmp" && mv -f "$tmp" "$CONTROL_FILE" || status=1
fi

# Step 2: Invoke the platform-owned adapter (/usr/local/sbin/office-media-disable, installed from
# dsh-sales-workbench/deploy/linux/office-media-disable) to atomically persist disabled state and verify.
# Do not let a broken or missing adapter prevent local containment.
if ! timeout -k 1 "$(remaining)" /usr/local/sbin/office-media-disable; then
  echo 'Gateway denial unconfirmed. Escalate to office on-call.' >&2
  status=1
fi

# Step 3: Stop media units within the shared 30s deadline.
timeout -k 1 "$(remaining)" systemctl stop dsh-media-worker.service dsh-media-api.service dsh-media-backup.timer || status=1
for unit in dsh-media-worker.service dsh-media-api.service dsh-media-backup.timer; do
  [ "$(timeout 1 systemctl show "$unit" -p ActiveState --value)" = inactive ] || status=1
done

# Step 4: Verify local media API port is no longer listening.
if command -v curl >/dev/null 2>&1; then
  if curl -fsS --max-time 2 "http://127.0.0.1:${MEDIA_PORT:-3460}/healthz" >/dev/null 2>&1; then
    echo 'Media API still reachable on loopback.' >&2
    status=1
  fi
fi

[ "$(date +%s)" -le "$deadline" ] || status=1
exit "$status"
