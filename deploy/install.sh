#!/usr/bin/env bash
# Pasang Rumah Pintar di PC server (Ubuntu / Debian / Raspberry Pi OS 64-bit).
# Jalankan dari folder repo:  bash deploy/install.sh
set -euo pipefail
cd "$(dirname "$0")/.."

COMPOSE="docker compose -f docker-compose.prod.yml"
say() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
ask() { local q="$1" def="${2:-}" ans; read -r -p "$q " ans || true; echo "${ans:-$def}"; }
rand() { od -An -tx1 -N12 /dev/urandom | tr -d ' \n'; }

# 1. Docker
if ! command -v docker >/dev/null 2>&1; then
  say "Memasang Docker"
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true
  echo "Docker terpasang. Jika perintah docker berikutnya ditolak, logout lalu login lagi, kemudian jalankan skrip ini sekali lagi."
fi
if ! docker info >/dev/null 2>&1; then
  if sudo docker info >/dev/null 2>&1; then COMPOSE="sudo $COMPOSE"; DOCKER="sudo docker"; else echo "Docker belum berjalan. Coba: sudo systemctl start docker"; exit 1; fi
fi
DOCKER="${DOCKER:-docker}"

# 2. File .env
if [ ! -f .env ]; then
  say "Membuat file .env dengan password acak"
  token=$(ask "Token Cloudflare Tunnel (kosongkan jika belum punya domain/tunnel):" "")
  zigbee=$(ask "Pakai dongle Zigbee? [y/N]:" "n")
  cctv=$(ask "Pakai CCTV lewat go2rtc? [y/N]:" "n")
  profiles=()
  [ -n "$token" ] && profiles+=(tunnel)
  [[ "$zigbee" =~ ^[Yy] ]] && profiles+=(zigbee)
  [[ "$cctv" =~ ^[Yy] ]] && profiles+=(cctv)
  {
    echo "POSTGRES_PASSWORD=$(rand)"
    echo "MQTT_USER=rumah"
    echo "MQTT_PASSWORD=$(rand)"
    echo "CLOUDFLARE_TUNNEL_TOKEN=$token"
    echo "COMPOSE_PROFILES=$(IFS=,; echo "${profiles[*]:-}")"
    echo "TIMEZONE=Asia/Jakarta"
    echo "BACKUP_KEEP_DAYS=14"
    echo "APP_PORT=8080"
    echo "ZIGBEE_PORT=/dev/ttyUSB0"
  } > .env
  chmod 600 .env
else
  say "Memakai file .env yang sudah ada"
fi
set -a; . ./.env; set +a

# 3. Password MQTT
say "Menyiapkan login MQTT"
$DOCKER run --rm -v "$PWD/mosquitto/prod:/mosquitto/config" eclipse-mosquitto:2 sh -c \
  "mosquitto_passwd -b -c /mosquitto/config/passwd '$MQTT_USER' '$MQTT_PASSWORD' && chown mosquitto:mosquitto /mosquitto/config/passwd && chmod 0700 /mosquitto/config/passwd"
mkdir -p backups

# 4. Jalankan
say "Membangun dan menjalankan aplikasi (build pertama bisa 5-15 menit)"
$COMPOSE up -d --build

ip=$(hostname -I 2>/dev/null | awk '{print $1}')
say "Selesai!"
cat <<EOF
  Dashboard di jaringan rumah : http://${ip:-IP-PC}:${APP_PORT:-8080}
  Buka alamat itu, lalu buat akun admin.

  Isi di firmware ESP32:
    MQTT_HOST = "${ip:-IP-PC}"
    MQTT_USER = "${MQTT_USER}"
    MQTT_PASS = "${MQTT_PASSWORD}"
  (password ini tersimpan di file .env)

  Fitur aktif: ${COMPOSE_PROFILES:-tanpa tunnel/zigbee/cctv}
  Backup database harian: folder backups/
  Cek status   : $COMPOSE ps
  Lihat log    : $COMPOSE logs -f app
EOF
