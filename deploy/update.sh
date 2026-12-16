#!/usr/bin/env bash
# Perbarui Rumah Pintar ke versi terbaru dari GitHub.  bash deploy/update.sh
set -euo pipefail
cd "$(dirname "$0")/.."
DC="docker compose -f docker-compose.prod.yml"
docker info >/dev/null 2>&1 || DC="sudo $DC"

echo "==> Backup database sebelum update"
$DC exec -T db-backup bash /backup-loop.sh now || echo "(backup dilewati)"
echo "==> Mengambil versi terbaru"
git pull --ff-only
echo "==> Membangun ulang dan menjalankan"
$DC up -d --build
$DC ps
