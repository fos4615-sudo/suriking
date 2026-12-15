#!/usr/bin/env bash
# Daily copy of the encrypted ledger folder. The ledger is already AES-256 encrypted; keep the password elsewhere.
set -euo pipefail
SRC=/opt/fosej/fosej-mall/data
DST=/var/backups/fosej
mkdir -p "$DST"; chmod 700 "$DST"
tar czf "$DST/fosej-data-$(date +%Y%m%d-%H%M).tgz" -C "$(dirname "$SRC")" data
find "$DST" -name 'fosej-data-*.tgz' -mtime +14 -delete
