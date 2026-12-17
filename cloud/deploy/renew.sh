#!/bin/sh
set -eu
if [ "$RENEWED_LINEAGE" = /etc/letsencrypt/live/icon-themes.dunn.fun ]; then
    nginx -t && systemctl reload nginx
fi
