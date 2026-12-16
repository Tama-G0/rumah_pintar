# Pasang Rumah Pintar di PC server sendiri

Panduan dari PC kosong sampai dashboard bisa dibuka lewat domain sendiri, misalnya `https://rumah.domainanda.com`.
Perkiraan waktu: 45–90 menit.

## Yang perlu disiapkan
| Kebutuhan | Saran |
|---|---|
| PC server | Mini PC / laptop lama / Raspberry Pi 4–5 (RAM 4 GB). RAM 2 GB cukup tanpa CCTV. |
| Penyimpanan | SSD 64 GB atau lebih (riwayat sensor dan backup terus bertambah). |
| Jaringan | Kabel LAN ke router. Internet rumah biasa (tidak perlu IP publik). |
| Listrik | UPS kecil sangat disarankan, terutama jika ada pompa hidroponik. |
| Domain | Domain Anda, dikelola lewat akun Cloudflare gratis. |
| Flashdisk | 8 GB untuk installer Ubuntu. |

## 1. Instal Ubuntu Server
1. Unduh **Ubuntu Server 24.04 LTS** dari ubuntu.com/download/server (untuk Raspberry Pi: pakai *Raspberry Pi Imager*, pilih Ubuntu Server 24.04 64-bit atau Raspberry Pi OS Lite 64-bit).
2. Tulis ke flashdisk dengan **balenaEtcher** atau **Rufus**, lalu boot PC dari flashdisk.
3. Saat instalasi:
   - pilih bahasa English, keyboard sesuai,
   - jaringan: biarkan DHCP dulu,
   - centang **Install OpenSSH server** (supaya PC bisa diatur dari laptop lain),
   - buat user, misalnya `tama`.
4. Setelah selesai dan reboot, login lalu jalankan:
   ```bash
   sudo apt update && sudo apt upgrade -y
   sudo timedatectl set-timezone Asia/Jakarta
   ip -4 addr   # catat IP PC, misal 192.168.1.10
   ```
5. Supaya PC tetap menyala saat layar laptop ditutup (jika server berupa laptop):
   `sudo sed -i 's/#HandleLidSwitch=.*/HandleLidSwitch=ignore/' /etc/systemd/logind.conf && sudo systemctl restart systemd-logind`

## 2. Beri IP tetap di router
Buka halaman admin router (biasanya http://192.168.1.1), cari menu **DHCP / LAN / Address Reservation**, lalu kunci IP PC (misal `192.168.1.10`) ke MAC address-nya.
IP ini dipakai ESP32, Zigbee2MQTT, dan kamera untuk menghubungi server.

Mulai sini, PC bisa diatur dari laptop lain: `ssh tama@192.168.1.10`.

## 3. Pasang aplikasi
```bash
sudo apt install -y git
git clone https://github.com/Tama-G0/rumah_pintar.git
cd rumah_pintar
bash deploy/install.sh
```
Skrip ini:
- memasang Docker (jika belum ada),
- membuat file `.env` berisi password acak untuk database dan MQTT,
- bertanya token Cloudflare Tunnel (boleh dikosongkan dulu), Zigbee, dan CCTV,
- membuat login MQTT, lalu membangun dan menjalankan semua container.

Build pertama memakan 5–15 menit (Raspberry Pi bisa sampai 30 menit). Jika muncul pesan izin Docker ditolak, logout, login lagi, lalu jalankan `bash deploy/install.sh` sekali lagi.

Setelah selesai, buka `http://192.168.1.10:8080` dari HP/laptop di WiFi rumah dan **buat akun admin**. Pakai password yang kuat karena dashboard ini nanti bisa dibuka dari internet.

Di akhir, skrip menampilkan `MQTT_HOST`, `MQTT_USER`, dan `MQTT_PASS` untuk diisi di semua firmware ESP32 (lalu upload ulang firmware).

### Pindahkan isi dari mode demo (opsional)
Di GitHub Pages: **Pengaturan → Backup dan restore → Unduh backup**. Di server: **Pengaturan → Pulihkan dari file**.

## 4. Domain lewat Cloudflare Tunnel
Kebanyakan internet rumah di Indonesia berada di belakang CGNAT (tanpa IP publik), sehingga port forwarding tidak bisa. Cloudflare Tunnel membuat koneksi keluar dari PC ke Cloudflare, jadi tidak perlu IP publik, tidak perlu membuka port router, dan langsung HTTPS.

1. **Daftarkan domain ke Cloudflare**: buat akun di dash.cloudflare.com → *Add a domain* → pilih paket **Free** → Cloudflare memberi 2 nameserver. Ganti nameserver di tempat Anda membeli domain (Niagahoster, Rumahweb, dll.) dengan 2 nameserver itu. Tunggu sampai status domain **Active** (beberapa menit sampai 24 jam).
2. **Buat tunnel**: buka **Zero Trust** (one.dash.cloudflare.com) → **Networks → Tunnels** → **Create a tunnel** → pilih **Cloudflared** → beri nama, misal `rumah-pintar`.
3. Pada langkah instal connector, pilih **Docker**. Salin token panjang setelah `--token` (diawali `eyJ...`). Tidak perlu menjalankan perintah yang ditampilkan.
4. **Arahkan domain**: di tunnel tersebut, tambahkan *public hostname* / *published application route*:
   - Subdomain: `rumah`, Domain: `domainanda.com`
   - Service: **HTTP**, URL: `app:8080`
5. **Pasang token di server**:
   ```bash
   cd ~/rumah_pintar
   nano .env
   # isi:  CLOUDFLARE_TUNNEL_TOKEN=eyJ...
   # dan tambahkan tunnel ke COMPOSE_PROFILES, misal:  COMPOSE_PROFILES=tunnel
   #   (jika juga memakai Zigbee/CCTV: COMPOSE_PROFILES=tunnel,zigbee,cctv)
   docker compose -f docker-compose.prod.yml up -d
   ```
6. Di halaman tunnel, status berubah menjadi **Healthy**. Buka `https://rumah.domainanda.com` lalu login.

### Lapisan pengaman tambahan (sangat disarankan)
Zero Trust → **Access → Applications → Add an application → Self-hosted**, isi domain `rumah.domainanda.com`, buat policy **Allow** dengan *Emails* berisi email Anda (dan keluarga). Sebelum halaman login aplikasi muncul, Cloudflare meminta kode yang dikirim ke email tersebut, jadi orang lain bahkan tidak bisa melihat halaman login.

## 5. Zigbee dan CCTV (opsional)
- **Zigbee**: colokkan dongle, cek port dengan `ls -l /dev/serial/by-id/`, isi `ZIGBEE_PORT` di `.env`, ubah `adapter` di `zigbee2mqtt/configuration.yaml` (zstack untuk ZBDongle-P, ember untuk ZBDongle-E), tambahkan `zigbee` ke `COMPOSE_PROFILES`, lalu `docker compose -f docker-compose.prod.yml up -d`.
- **CCTV**: atur kamera di `go2rtc/go2rtc.yaml`, tambahkan `cctv` ke `COMPOSE_PROFILES`, lalu jalankan perintah yang sama. Di aplikasi, alamat go2rtc adalah `http://192.168.1.10:1984`. Catatan: stream CCTV lewat domain hanya bisa jika go2rtc juga diarahkan lewat tunnel (subdomain terpisah, misal `cctv.domainanda.com` → `http://go2rtc:1984`, dan lindungi dengan Cloudflare Access).

## 6. Perawatan
| Tugas | Perintah |
|---|---|
| Cek status | `docker compose -f docker-compose.prod.yml ps` |
| Lihat log | `docker compose -f docker-compose.prod.yml logs -f app` |
| Perbarui ke versi terbaru | `bash deploy/update.sh` (otomatis backup dulu) |
| Backup sekarang | `docker compose -f docker-compose.prod.yml exec db-backup bash /backup-loop.sh now` |
| Pulihkan database | `bash deploy/restore-db.sh backups/rumah-YYYYMMDD-HHMM.sql.gz` |
| Restart semua | `docker compose -f docker-compose.prod.yml restart` |

- Backup database otomatis setiap hari jam 02:00 di folder `backups/`, disimpan 14 hari (ubah `BACKUP_KEEP_DAYS`). **Salin folder itu ke tempat lain** (flashdisk, Google Drive) sesekali, karena jika SSD rusak backup ikut hilang.
- Semua container menyala otomatis setelah PC restart atau listrik padam.
- Update keamanan Ubuntu: `sudo apt update && sudo apt upgrade -y` sebulan sekali.

## Keamanan: ringkasnya
- Yang dibuka ke internet **hanya** dashboard lewat Cloudflare Tunnel. Jangan forward port 1883, 5432, 8080, 1984, atau 8081 di router.
- MQTT wajib login (dibuat otomatis oleh skrip). Simpan file `.env` baik-baik dan jangan diunggah ke GitHub (sudah diabaikan oleh `.gitignore`).
- Pakai password admin yang kuat dan aktifkan Cloudflare Access.

## Masalah umum
| Gejala | Solusi |
|---|---|
| `permission denied ... docker.sock` | Logout lalu login lagi (user baru masuk grup docker), atau pakai `sudo`. |
| ESP32 tidak terhubung MQTT | Cek `MQTT_HOST` = IP PC, `MQTT_USER`/`MQTT_PASS` sesuai `.env`, dan PC serta ESP32 di jaringan yang sama. |
| Tunnel *Down* | `docker compose -f docker-compose.prod.yml logs cloudflared`; pastikan token benar dan `tunnel` ada di `COMPOSE_PROFILES`. |
| Domain membuka halaman error 502 | Service di tunnel harus `http://app:8080` (bukan localhost). |
| Lupa password admin | `docker compose -f docker-compose.prod.yml exec db psql -U rumah -c "DELETE FROM users;"` lalu buka dashboard untuk membuat akun baru. |
