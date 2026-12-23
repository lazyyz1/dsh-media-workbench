#!/bin/sh
# DEPRECATED SHIM: The platform repository (dsh-sales-workbench/deploy/linux/office-media-disable)
# owns /usr/local/sbin/office-media-disable (0755 root:root) and the persistent state file
# /etc/dsh-office-media/state. Media releases must NEVER overwrite /usr/local/sbin/office-media-disable.
# This script only delegates to the platform-owned adapter if invoked locally.
set -eu
umask 022
[ "$(id -u)" = 0 ] || exit 64
[ -x /usr/local/sbin/office-media-disable ] || { echo 'Platform adapter /usr/local/sbin/office-media-disable missing' >&2; exit 1; }
exec /usr/local/sbin/office-media-disable
