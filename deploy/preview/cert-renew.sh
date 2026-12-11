#!/bin/sh
set -eu
[ "$(printenv RENEWED_LINEAGE)" = /etc/letsencrypt/live/abax-preview ] || exit 0
nginx -t
systemctl reload nginx
docker compose -p abax-preview -f /etc/abax-preview/compose.yaml restart livekit
