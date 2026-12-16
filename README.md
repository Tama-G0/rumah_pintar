# 🏠 Rumah Pintar

Aplikasi home automation buatan sendiri: dashboard web **drag and drop**, backend **Rust**, database **PostgreSQL**, dan dukungan banyak jenis perangkat.

## Fitur
- **Tampilan bergaya Mushroom**: kartu dengan ikon bulat berwarna, slider lebar untuk dimmer, chips ringkasan, judul, dan grafik. Tersedia tema terang dan gelap. Desainnya terinspirasi [lovelace-mushroom](https://github.com/piitaya/lovelace-mushroom) (Apache 2.0); kodenya ditulis ulang tanpa Home Assistant. Ikon dari [Material Design Icons](https://pictogrammers.com/library/mdi/).
- **Dashboard drag and drop**: klik *Edit dashboard*, seret kartu (Saklar, Dimmer, Sensor, Grafik, Judul) dari panel kiri, geser untuk memindah, tarik pojok kanan bawah untuk mengubah ukuran. Layout tersimpan otomatis.
- **Banyak jenis perangkat** lewat driver:
  | Driver | Cocok untuk | Preset di form |
  |---|---|---|
  | `virtual` | Uji coba tanpa hardware (sensor bergerak acak) | – |
  | `mqtt` | ESP32/ESP8266 custom, Tasmota, ESPHome, Zigbee (lewat Zigbee2MQTT) | Tasmota, ESPHome, Zigbee2MQTT, ESP32 custom |
  | `http` | Shelly, ESPHome REST, perangkat apa pun yang punya URL | Shelly Gen1 |
- **Realtime**: perubahan status dikirim ke browser lewat WebSocket.
- **Riwayat sensor** disimpan di PostgreSQL untuk grafik.
- **Mode demo**: kalau tidak ada backend (misalnya di GitHub Pages), semua data disimpan di browser.

## Struktur
```
frontend/   HTML + CSS + JavaScript murni (tanpa build step), icons.js berisi ikon MDI
backend/    Rust (Axum, sqlx, rumqttc)
  migrations/  skema PostgreSQL
  src/drivers/ virtual, mqtt, http  ← tambahkan driver baru di sini
docker-compose.yml  PostgreSQL + Mosquitto (MQTT) + aplikasi
```

## 1. Coba di GitHub Pages (mode demo)
1. Buat repo **public** di GitHub, lalu push isi folder ini ke branch `main`.
2. Buka **Settings → Pages**, pada *Source* pilih **GitHub Actions**.
3. Workflow `Deploy demo ke GitHub Pages` akan jalan otomatis. Alamatnya: `https://<username>.github.io/<nama-repo>/`.

Di mode demo, perangkat MQTT/HTTP hanya disimulasikan (belum mengendalikan alat sungguhan), karena browser di GitHub Pages tidak bisa menjangkau jaringan rumah.

## 2. Jalankan di PC (mode penuh)
Paling mudah dengan Docker:
```bash
docker compose up -d
# buka http://localhost:8080
```
Ini menyalakan PostgreSQL, broker MQTT Mosquitto (port 1883), dan aplikasi. Arahkan perangkat ESP32/Tasmota/Zigbee2MQTT ke broker MQTT di IP PC Anda, port 1883.

Tanpa Docker:
```bash
# butuh Rust (https://rustup.rs) dan PostgreSQL
createdb rumah
cd backend
DATABASE_URL=postgres://user:pass@localhost/rumah MQTT_HOST=localhost cargo run --release
```

### Variabel lingkungan backend
| Nama | Default | Keterangan |
|---|---|---|
| `DATABASE_URL` | `postgres://rumah:rumah@localhost:5432/rumah` | koneksi PostgreSQL |
| `PORT` | `8080` | port web |
| `STATIC_DIR` | `../frontend` | folder frontend yang disajikan |
| `MQTT_HOST`, `MQTT_PORT` | – , `1883` | aktifkan driver MQTT |
| `MQTT_USER`, `MQTT_PASSWORD` | – | jika broker memakai login |
| `HTTP_POLL_SECONDS` | `10` | interval polling perangkat HTTP |

## Contoh konfigurasi perangkat
**Tasmota** (topic `lampu_teras`): `command_topic=cmnd/lampu_teras/POWER`, `state_topic=stat/lampu_teras/POWER`.

**Zigbee2MQTT** (nama `sensor_kamar`, sensor suhu): `state_topic=zigbee2mqtt/sensor_kamar`, `value_path=temperature`.

**ESP32 custom**: firmware subscribe ke `rumah/lampu/set` (payload `1`/`0`) dan publish status ke `rumah/lampu/state`.

**Shelly Gen1** (IP `192.168.1.20`): `command_url=http://192.168.1.20/relay/0?turn={{value}}`, `payload_on=on`, `payload_off=off`, `state_url=http://192.168.1.20/relay/0`, `value_path=ison`.

## API singkat
| Method | Path | Keterangan |
|---|---|---|
| GET/POST | `/api/devices` | daftar / tambah perangkat |
| GET/PUT/DELETE | `/api/devices/{id}` | detail / ubah / hapus |
| POST | `/api/devices/{id}/command` | body `{"on":true}` atau `{"level":70}` |
| GET | `/api/devices/{id}/history` | 200 data terakhir |
| GET/PUT | `/api/dashboard` | layout dashboard |
| GET | `/api/ws` | WebSocket event realtime |

## Rencana berikutnya
Otomasi (misal: jika suhu > 30 °C nyalakan kipas), login pengguna, beberapa halaman dashboard, dan driver tambahan.
