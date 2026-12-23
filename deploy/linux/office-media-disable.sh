#!/bin/sh
# Site-owned gateway adapter template: install to /usr/local/sbin/office-media-disable (0755 root:root)
# Disables the external media plugin on the office gateway, reloads safely, and verifies denial.
set -eu
umask 077
[ "$(id -u)" = 0 ] || exit 64

ENV_FILE="${OFFICE_MEDIA_ENV_FILE:-/etc/dsh-sales-workbench/office-media.env}"
OFFICE_HEALTH_URL="${OFFICE_HEALTH_URL:-http://127.0.0.1:18790/office/api/health}"
OFFICE_MEDIA_URL="${OFFICE_MEDIA_URL:-http://127.0.0.1:18790/media}"

if [ -f "$ENV_FILE" ]; then
  tmp="${ENV_FILE}.tmp.$$"
  awk 'BEGIN{done=0} /^OFFICE_MEDIA_ENABLED=/{print "OFFICE_MEDIA_ENABLED=false"; done=1; next} {print} END{if(!done) print "OFFICE_MEDIA_ENABLED=false"}' "$ENV_FILE" > "$tmp"
  mv -f "$tmp" "$ENV_FILE"
fi

if systemctl is-active --quiet dsh-office-gateway.service; then
  systemctl reload-or-restart dsh-office-gateway.service
fi

if command -v curl >/dev/null 2>&1; then
  # Verify sales/office gateway stays healthy while /media is denied (403/404/503)
  curl -fsS --max-time 3 "$OFFICE_HEALTH_URL" >/dev/null
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$OFFICE_MEDIA_URL" || printf '000')
  case "$code" in
    403|404|503) exit 0 ;;
    *) echo "Unexpected /media status after disable: $code" >&2; exit 1 ;;
  esac
fi
