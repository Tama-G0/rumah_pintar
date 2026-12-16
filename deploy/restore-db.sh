#!/usr/bin/env bash
# Pulihkan database dari file backup harian.
#   bash deploy/restore-db.sh backups/rumah-20261216-0200.sql.gz
set -euo pipefail
cd "$(dirname "$0")/.."
file="${1:?pakai: bash deploy/restore-db.sh backups/rumah-YYYYMMDD-HHMM.sql.gz}"
[ -f "$file" ] || { echo "file tidak ditemukan: $file"; exit 1; }
DC="docker compose -f docker-compose.prod.yml"
docker info >/dev/null 2>&1 || DC="sudo $DC"

read -r -p "Semua data sekarang akan diganti dengan isi $file. Lanjutkan? [y/N] " ok
[[ "$ok" =~ ^[Yy] ]] || exit 0
$DC stop app
gunzip -c "$file" | $DC exec -T db psql -q -U rumah -d rumah
$DC start app
echo "Database dipulihkan dari $file"
