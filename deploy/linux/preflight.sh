#!/bin/sh
set -eu
umask 077
cd /opt/dsh-media-workbench
exec /usr/bin/node scripts/preflight.mjs "$@"
