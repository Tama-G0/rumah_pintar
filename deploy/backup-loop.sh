#!/bin/bash
# Dijalankan oleh container db-backup: backup PostgreSQL setiap hari jam 02:00 ke /backups.
set -u
umask 077
KEEP_DAYS="${KEEP_DAYS:-14}"
echo "backup harian aktif: jam 02:00, disimpan ${KEEP_DAYS} hari di folder backups/"

backup_now() {
  local f="/backups/rumah-$(date +%Y%m%d-%H%M).sql.gz"
  if pg_dump --clean --if-exists | gzip > "$f.tmp"; then
    mv "$f.tmp" "$f"
    echo "backup selesai: $f"
  else
    rm -f "$f.tmp"
    echo "backup GAGAL"
  fi
  find /backups -name 'rumah-*.sql.gz' -mtime +"$KEEP_DAYS" -delete
}

if [ "${1:-}" = "now" ]; then
  backup_now
  exit 0
fi

while true; do
  now=$(date +%s)
  next=$(date -d 'today 02:00' +%s)
  if [ "$next" -le "$now" ]; then next=$(date -d 'tomorrow 02:00' +%s); fi
  sleep $((next - now))
  backup_now
done
