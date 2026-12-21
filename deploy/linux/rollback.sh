#!/bin/sh
# Production operators only. Never source gateway or sales configuration here.
set -eu
umask 077
[ "${1:-}" = "--disable-media" ] && [ "$#" = 1 ] && [ "$(id -u)" = 0 ] || exit 64
deadline=$(($(date +%s) + 30))
status=0
# The site-owned adapter must persist the flag, drain/reload and verify denial.
# Do not let a broken or missing adapter prevent local containment.
if ! OFFICE_MEDIA_ENABLED=false timeout -k 1 10 /usr/local/sbin/office-media-disable; then
  echo 'Gateway denial unconfirmed. Escalate to office on-call.' >&2
  status=1
fi
timeout -k 1 15 systemctl stop dsh-media-worker.service dsh-media-api.service dsh-media-backup.timer || status=1
for unit in dsh-media-worker.service dsh-media-api.service dsh-media-backup.timer; do
  [ "$(timeout 1 systemctl show "$unit" -p ActiveState --value)" = inactive ] || status=1
done
[ "$(date +%s)" -le "$deadline" ] || status=1
exit "$status"
