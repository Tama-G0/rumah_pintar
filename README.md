# 🏠 Rumah Pintar

Aplikasi home automation buatan sendiri: dashboard web **drag and drop**, backend **Rust**, database **PostgreSQL**, dan dukungan banyak jenis perangkat.

## Fitur
- **Tampilan bergaya Mushroom**: kartu dengan ikon bulat berwarna, slider lebar untuk dimmer, chips ringkasan, judul, dan grafik. Tersedia tema terang dan gelap. Desainnya terinspirasi [lovelace-mushroom](https://github.com/piitaya/lovelace-mushroom) (Apache 2.0); kodenya ditulis ulang tanpa Home Assistant. Ikon dari [Material Design Icons](https://pictogrammers.com/library/mdi/). Pemutar HLS memakai [hls.js](https://github.com/video-dev/hls.js) (Apache 2.0).
- **Dashboard drag and drop**: klik *Edit dashboard*, seret kartu (Saklar, Dimmer, Sensor, Grafik, Judul) dari panel kiri, geser untuk memindah, tarik pojok kanan bawah untuk mengubah ukuran. Layout tersimpan otomatis.
- **Banyak jenis perangkat** lewat driver:
  | Driver | Cocok untuk | Preset di form |
  |---|---|---|
  | `virtual` | Uji coba tanpa hardware (sensor bergerak acak) | – |
  | `mqtt` | ESP32/ESP8266 custom, Tasmota, ESPHome, Zigbee (lewat Zigbee2MQTT) | Tasmota, ESPHome, Zigbee2MQTT, ESP32 custom |
  | `http` | Shelly, ESPHome REST, perangkat apa pun yang punya URL | Shelly Gen1 |
  | `stream` | Kamera CCTV (jenis `camera`) | go2rtc (RTSP), ESP32-CAM, snapshot JPG |
- **CCTV realtime**: kartu kamera dengan mode `demo`, `mjpeg` (misal ESP32-CAM), `snapshot`, `hls`, dan `go2rtc` untuk kamera RTSP (Hikvision, Dahua, Tapo, Ezviz, dll) dengan latensi rendah lewat WebRTC. Ada tombol layar penuh.
- **Realtime**: perubahan status dikirim ke browser lewat WebSocket.
- **Riwayat sensor** disimpan di PostgreSQL untuk grafik.
- **Mode demo**: kalau tidak ada backend (misalnya di GitHub Pages), semua data disimpan di browser.

## Fitur lanjutan
- **Otomasi**: aturan "jika ... maka ...". Trigger: status perangkat (misal suhu > 30 °C) atau jam tertentu per hari. Aksi: kendalikan perangkat, jalankan scene, kirim notifikasi (bisa dengan foto CCTV), atau tunggu beberapa detik.
- **Scene**: kumpulan aksi sekali ketuk (Tidur, Pergi, Pulang). Bisa dipasang sebagai kartu di dashboard.
- **Beberapa halaman dashboard**: tab di atas (Beranda, Keamanan, dll). Di mode edit, tekan + untuk menambah halaman dan ikon pensil untuk mengubah atau menghapusnya.
- **Login**: akun admin dibuat saat pertama kali membuka aplikasi di PC. Password di-hash Argon2, sesi berlaku 30 hari.
- **Notifikasi Telegram**: atur token bot dan chat id di Pengaturan.
- **Energi**: kWh per hari dan perkiraan biaya (Rp) dari sensor daya (W) atau meter kumulatif (kWh). Tarif bisa diubah.
- **Log kejadian**: siapa menyalakan apa, otomasi yang berjalan, login, dan lain-lain.
- **Cuaca dan jadwal sholat**: kartu cuaca (Open-Meteo, tanpa API key) dan jadwal sholat metode Kemenag (Subuh 20°, Isya 18°, Ashar Syafi'i, ihtiyat 2 menit) dengan hitung mundur ke sholat berikutnya. Lokasi rumah diatur di Pengaturan.
- **Trigger matahari dan sholat**: otomasi saat matahari terbit/terbenam atau waktu sholat, bisa dengan selisih menit (misal 15 menit sebelum Maghrib).
- **Syarat otomasi**: otomasi hanya jalan jika rentang jam cocok (boleh lewat tengah malam), mode rumah cocok, atau status perangkat lain cocok.
- **Mode rumah**: Di rumah, Pergi, Tidur, Liburan. Ganti dari kartu dashboard atau menu samping; bisa dipakai sebagai trigger, syarat, dan aksi otomasi.
- **Backup dan restore**: unduh semua perangkat, dashboard, otomasi, scene, dan pengaturan ke satu file JSON, lalu pulihkan di PC lain (Pengaturan → Backup dan restore). Backup dari mode demo bisa dipulihkan di PC.
- **Peringatan otomatis**: notifikasi saat perangkat offline (lewat topic status/LWT, atau tidak ada data selama N menit), saat online lagi, dan saat nilai sensor di atas/di bawah batas. Atur di dialog perangkat bagian *Peringatan*.
- **Token listrik dan batas biaya**: untuk listrik prabayar, tombol *Isi token* (kWh dari struk atau nominal Rupiah, ditambahkan ke sisa saldo) dan *Samakan dengan meteran*, lalu sisa kWh dan perkiraan hari dihitung dari sensor. Untuk pascabayar, batas biaya per bulan dengan peringatan di 80% (bisa diubah) dan 100%.
- **Zigbee**: halaman Zigbee menampilkan perangkat dari Zigbee2MQTT, tombol pairing, ganti nama, dan tambah ke dashboard sekali klik (saklar, sensor angka, sensor pintu/gerak/kebocoran).
- **Hidroponik (NFT)**: halaman khusus kebun dengan status pompa dan aliran, pH, TDS, suhu air, level tandon, saran tindakan, profil tanaman (selada, pakcoy, sawi, kangkung, bayam, atau kustom) yang mengisi batas peringatan otomatis, serta jurnal kebun (semai, pindah tanam, nutrisi, ukur, kuras, panen) dengan hitungan HST dan perkiraan panen. Firmware siap pakai di `firmware/esp32-hidroponik`.
- **Firmware ESP32**: contoh siap pakai di folder [`firmware/`](firmware/) untuk relay, DHT22, dan PZEM-004T.
- **PWA**: bisa dipasang di HP seperti aplikasi (Android: menu Instal aplikasi, iPhone: Tambahkan ke Layar Utama).

## Struktur
```
frontend/   HTML + CSS + JavaScript murni (tanpa build step), icons.js berisi ikon MDI
backend/    Rust (Axum, sqlx, rumqttc)
  migrations/  skema PostgreSQL
  src/drivers/ virtual, mqtt, http  ← tambahkan driver baru di sini
firmware/   contoh firmware ESP32 (Arduino) untuk MQTT
docker-compose.yml  PostgreSQL + Mosquitto (MQTT) + aplikasi
```

## 1. Coba di GitHub Pages (mode demo)
1. Buat repo **public** di GitHub, lalu push isi folder ini ke branch `main`.
2. Buka **Settings → Pages**, pada *Source* pilih **GitHub Actions**.
3. Workflow `Deploy demo ke GitHub Pages` akan jalan otomatis. Alamatnya: `https://<username>.github.io/<nama-repo>/`.

Di mode demo, perangkat MQTT/HTTP hanya disimulasikan (belum mengendalikan alat sungguhan), karena browser di GitHub Pages tidak bisa menjangkau jaringan rumah.

## 2. Jalankan di PC (mode penuh)

> **Untuk PC server yang menyala 24 jam dengan domain sendiri**, ikuti [DEPLOY.md](DEPLOY.md): skrip `deploy/install.sh`, `docker-compose.prod.yml` (password database dan MQTT, Cloudflare Tunnel, backup harian), dan perawatan.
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
| `TIMEZONE` | `Asia/Jakarta` | zona waktu untuk otomasi jam dan laporan energi |
| `AUTH_DISABLED` | – | isi `true` untuk mematikan login (hanya untuk uji coba lokal) |

## CCTV
Browser tidak bisa memutar RTSP secara langsung, jadi kamera RTSP dilewatkan ke **go2rtc** (sudah ada di `docker-compose.yml`):
1. Tulis kamera di `go2rtc/go2rtc.yaml`, misal `teras: rtsp://admin:PASSWORD@192.168.1.64:554/Streaming/Channels/101`.
2. `docker compose up -d`, lalu cek di `http://localhost:1984`.
3. Di dashboard: **Perangkat → Tambah**, preset **CCTV RTSP lewat go2rtc**, isi nama stream `teras`, klik *Isi otomatis*, simpan, lalu seret kartu **CCTV** ke dashboard.

Kamera yang sudah menyediakan MJPEG (misal ESP32-CAM `http://IP:81/stream`) atau HLS (`.m3u8`) bisa langsung dipakai tanpa go2rtc.

Catatan: di GitHub Pages (https) browser memblokir kamera lokal `http://`, jadi di sana hanya kamera demo atau URL `https://` yang tampil. Kamera lokal tampil saat aplikasi dijalankan di PC.

## Zigbee (opsional)
1. Beli dongle USB Zigbee, misalnya Sonoff ZBDongle-P (chip CC2652, `adapter: zstack`) atau ZBDongle-E (chip EFR32, `adapter: ember`).
2. Colokkan ke PC dan cek port-nya (`ls /dev/serial/by-id/`). Sesuaikan `devices:` di `docker-compose.yml` dan `serial:` di `zigbee2mqtt/configuration.yaml`.
3. Jalankan `docker compose --profile zigbee up -d`. Halaman bawaan Zigbee2MQTT ada di http://localhost:8081.
4. Di Rumah Pintar buka menu **Zigbee**, tekan **Mulai pairing**, lalu reset perangkat Zigbee sampai lampunya berkedip.
5. Ganti nama perangkat bila perlu, pilih dashboard di kanan atas, lalu tekan **Tambahkan**.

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
| GET/POST, PUT/DELETE | `/api/dashboards`, `/api/dashboards/{id}` | halaman dashboard |
| GET/POST, PUT/DELETE | `/api/automations`, `/api/automations/{id}` | otomasi (`POST .../run` untuk uji) |
| GET/POST, PUT/DELETE | `/api/scenes`, `/api/scenes/{id}` | scene (`POST .../run` untuk menjalankan) |
| GET | `/api/energy/{id}?days=30` | kWh dan biaya per hari |
| GET | `/api/logs?limit=200&kind=` | log kejadian |
| GET/PUT | `/api/settings` | Telegram, tarif listrik, lokasi rumah |
| GET | `/api/energy/summary` | biaya bulan ini, batas, dan sisa token |
| PUT | `/api/energy/config` | `{"plan":"prepaid","budget":300000,"warn_pct":80,"low_kwh":20,"meter_id":".."}` |
| POST | `/api/energy/topup`, `/api/energy/calibrate` | `{"kwh":66.7}` atau `{"rupiah":100000}` |
| GET / POST | `/api/backup`, `/api/restore` | unduh / pulihkan backup JSON |
| GET/PUT | `/api/hydro` | pengaturan kebun hidroponik |
| GET/POST, DELETE | `/api/hydro/journal`, `/api/hydro/journal/{id}` | jurnal kebun |
| GET | `/api/zigbee` | status Zigbee2MQTT dan daftar perangkat |
| POST | `/api/zigbee/permit_join`, `/api/zigbee/rename`, `/api/zigbee/remove` | pairing, ganti nama, keluarkan perangkat |
| GET/PUT | `/api/mode` | mode rumah, body `{"mode":"away"}` (home/away/night/vacation) |
| POST | `/api/auth/setup`, `/api/auth/login`, `/api/auth/logout` | akun dan sesi |
| GET | `/api/ws` | WebSocket event realtime |

## Keamanan
Jika dashboard ingin dibuka dari luar rumah, jangan buka port 8080 langsung ke internet. Pakai VPN seperti Tailscale atau WireGuard, atau Cloudflare Tunnel dengan HTTPS.
