# Firmware ESP32 untuk Rumah Pintar

Tiga contoh firmware Arduino yang langsung terhubung ke aplikasi lewat MQTT (broker Mosquitto dari `docker-compose.yml`).

| Folder | Fungsi | Komponen |
|---|---|---|
| `esp32-relay` | Saklar lampu / stop kontak, 1-4 relay + tombol fisik | ESP32, modul relay 5V (aktif LOW) |
| `esp32-dht22` | Suhu dan kelembapan | ESP32, DHT22 / AM2302 |
| `esp32-pzem` | Tegangan, arus, daya (W), energi (kWh) | ESP32, PZEM-004T v3.0 + CT |
| `esp32-hidroponik` | Kebun NFT: pH, TDS, suhu air, level tandon, aliran pompa, relay pompa dan isi ulang | ESP32, PH-4502C, modul TDS, DS18B20, JSN-SR04T, YF-S201, relay 2 channel |

## 1. Siapkan Arduino IDE
1. Pasang [Arduino IDE 2](https://www.arduino.cc/en/software).
2. *File → Preferences → Additional boards manager URLs*, isi:
   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`
3. *Tools → Board → Boards Manager*, cari **esp32** (Espressif Systems), lalu Install.
4. *Tools → Manage Libraries*, pasang library sesuai sketch:
   - semua: **PubSubClient** (Nick O'Leary)
   - DHT22: **DHT sensor library** dan **Adafruit Unified Sensor** (Adafruit)
   - PZEM: **PZEM-004T-v30** (Jakub Mandula)
   - Hidroponik: **OneWire** dan **DallasTemperature** (Miles Burton)
5. Pilih board **ESP32 Dev Module** dan port USB-nya.

## 2. Ubah pengaturan di bagian atas sketch
```cpp
const char* WIFI_SSID     = "NAMA_WIFI";
const char* WIFI_PASSWORD = "PASSWORD_WIFI";
const char* MQTT_HOST     = "192.168.1.10";   // IP PC yang menjalankan docker compose
```
Cara melihat IP PC: Windows `ipconfig`, Linux/Mac `ip addr` atau `ifconfig`. Lalu upload. Setelah upload pertama, update berikutnya bisa lewat WiFi (OTA): pilih port jaringan di *Tools → Port*.

Buka *Serial Monitor* (115200) untuk melihat apakah WiFi dan MQTT sudah `OK`.

## 3. Tambahkan ke dashboard
Buka **Perangkat → Tambah perangkat**.

**Relay** (contoh prefix `rumah/ruang_tamu/lampu`):
- Jenis `switch`, Preset **ESP32/ESP8266 custom (MQTT)**, isi prefix, lalu klik *Isi otomatis*.
- Hasilnya: topic perintah `rumah/ruang_tamu/lampu/set`, topic status `rumah/ruang_tamu/lampu/state`, payload ON `1`, OFF `0`.

**DHT22** (prefix `rumah/kamar/sensor`), buat dua perangkat:
- `Suhu Kamar`: jenis `sensor`, preset ESP32 custom, prefix `rumah/kamar/sensor`, lalu ubah *Path nilai* menjadi `temperature` dan satuan `°C`.
- `Kelembapan Kamar`: sama, *Path nilai* `humidity`, satuan `%`.

**PZEM-004T** (prefix `rumah/listrik`):
- `Daya Listrik`: sensor, topic status `rumah/listrik/state`, path `power`, satuan `W`.
- `Meter kWh`: sensor, topic status `rumah/listrik/state`, path `energy`, satuan `kWh`. Pilih perangkat ini di halaman **Energi** untuk laporan paling akurat.
- Opsional: `Tegangan` (path `voltage`, satuan `V`) dan `Arus` (path `current`, satuan `A`).

## Kebun hidroponik NFT (`esp32-hidroponik`)
1. Upload sketch, lalu buka menu **Hidroponik → + Kebun**. Pilih tanaman, isi prefix `rumah/kebun`, tekan **Buat perangkat dari ESP32 kebun**, lalu **Simpan**. Batas peringatan pH, TDS, suhu air, tandon, dan aliran pompa langsung terpasang.
2. **Kalibrasi pH** (wajib, ulangi tiap 2–4 minggu): celupkan probe ke buffer 6.86, tunggu 1 menit, catat `ph_mv` di Serial Monitor, isi `PH_MV_HIGH`. Bilas, ulangi dengan buffer 4.01 untuk `PH_MV_LOW`. Upload lagi.
3. **Kalibrasi TDS**: bandingkan dengan TDS meter pena di air nutrisi yang sama, lalu atur `TDS_FACTOR` (misal pena 800, ESP32 740 → faktor 800/740 = 1.08).
4. **Tandon**: ukur jarak sensor ke permukaan air saat tandon kosong dan penuh, isi `TANK_EMPTY_CM` dan `TANK_FULL_CM`.

Pengaman yang berjalan di ESP32 sendiri (tetap jalan walau WiFi/PC mati): pompa langsung menyala saat ESP32 hidup, pompa menyala lagi otomatis 30 menit setelah dimatikan, dan isi ulang tandon berhenti saat penuh atau setelah 10 menit.

**Rangkaian**
| Komponen | Pin ESP32 | Catatan |
|---|---|---|
| PH-4502C `Po` | GPIO 35 | Keluaran modul bisa sampai 5V: pakai pembagi tegangan 10k (atas) + 20k (bawah), `PH_DIVIDER = 1.5`. VCC 5V. |
| Modul TDS `A` | GPIO 34 | VCC 3V3. Jangan celupkan probe pH dan TDS terlalu berdekatan. |
| DS18B20 (kuning) | GPIO 4 | Resistor 4,7k dari data ke 3V3. |
| JSN-SR04T `TRIG` / `ECHO` | GPIO 5 / GPIO 18 | VCC 5V. ECHO lewat pembagi tegangan 1k + 2k. |
| YF-S201 (kuning) | GPIO 27 | Merah 5V, hitam GND. Sinyal lewat pembagi tegangan 10k + 20k. Pasang di pipa keluar pompa. |
| Relay pompa / isi ulang | GPIO 26 / GPIO 25 | Relay aktif LOW. Isi ulang bisa pompa kecil dari ember air baku atau solenoid valve 12V dari air PAM. |

> Pompa celup 220V tetap listrik berbahaya di dekat air: pakai kotak tahan air dan stop kontak dengan pengaman bocor arus (ELCB/RCBO) bila memungkinkan.

## Rangkaian singkat
**Relay** (`esp32-relay`): relay 1 IN → GPIO 26, relay 2 IN → GPIO 27, VCC → 5V (VIN), GND → GND. Tombol opsional: GPIO 32 / 33 ke GND (memakai pull-up internal).

**DHT22**: VCC → 3V3, GND → GND, DATA → GPIO 4.

**PZEM-004T v3**: 5V → VIN, GND → GND, TX → GPIO 16, RX → GPIO 17. CT dijepit di kabel **fase**.

> ⚠️ **Keamanan listrik**: relay dan PZEM terhubung ke listrik 220V. Selalu matikan MCB saat merakit, pakai kotak tertutup, dan minta bantuan teknisi listrik bila ragu.

## Format MQTT (kalau ingin membuat firmware sendiri)
| Topic | Arah | Isi |
|---|---|---|
| `<prefix>/set` | dashboard → ESP32 | `1` / `0` (juga menerima `ON` / `OFF` / `TOGGLE`) |
| `<prefix>/state` | ESP32 → dashboard | relay: `1` / `0`; sensor: JSON |
| `rumah/<nama>/status` | ESP32 → broker | `online` / `offline` (Last Will) |
