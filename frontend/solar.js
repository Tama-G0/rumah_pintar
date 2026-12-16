// Perhitungan posisi matahari: terbit, terbenam, dan jadwal sholat.
// Metode mengikuti Kemenag RI: Subuh 20°, Isya 18°, Ashar mazhab Syafi'i,
// ditambah ihtiyat 2 menit (3 menit untuk Dzuhur dan Maghrib). Hasil bisa berbeda 1-2 menit dari jadwal resmi.
// Rumus yang sama juga ada di backend (backend/src/solar.rs).
const SOLAR = (() => {
  const rad = (d) => (d * Math.PI) / 180, deg = (r) => (r * 180) / Math.PI;
  const fix = (a, b) => a - b * Math.floor(a / b);

  function sun(jd) {
    const D = jd - 2451545.0;
    const g = fix(357.529 + 0.98560028 * D, 360);
    const q = fix(280.459 + 0.98564736 * D, 360);
    const L = fix(q + 1.915 * Math.sin(rad(g)) + 0.02 * Math.sin(rad(2 * g)), 360);
    const e = 23.439 - 0.00000036 * D;
    const RA = fix(deg(Math.atan2(Math.cos(rad(e)) * Math.sin(rad(L)), Math.cos(rad(L)))) / 15, 24);
    const decl = deg(Math.asin(Math.sin(rad(e)) * Math.sin(rad(L))));
    let eqt = q / 15 - RA;
    eqt = eqt - 24 * Math.round(eqt / 24);
    return { decl, eqt };
  }

  // Waktu (jam desimal) ketika matahari berada pada ketinggian `alt` derajat.
  function hourAngle(alt, lat, decl) {
    const v = (Math.sin(rad(alt)) - Math.sin(rad(lat)) * Math.sin(rad(decl))) / (Math.cos(rad(lat)) * Math.cos(rad(decl)));
    return deg(Math.acos(Math.max(-1, Math.min(1, v)))) / 15;
  }

  // date: objek Date (tanggal lokal), tz: selisih jam dari UTC (WIB = 7).
  function compute(date, lat, lng, tz) {
    const y = date.getFullYear(), m = date.getMonth() + 1, d = date.getDate();
    const A = Math.floor((14 - m) / 12), Y = y + 4800 - A, M = m + 12 * A - 3;
    const jdn = d + Math.floor((153 * M + 2) / 5) + 365 * Y + Math.floor(Y / 4) - Math.floor(Y / 100) + Math.floor(Y / 400) - 32045;
    const jd = jdn - 0.5 + 0.5 - lng / 360; // sekitar tengah hari lokal
    const { decl, eqt } = sun(jd);
    const dhuhr = 12 + tz - lng / 15 - eqt;
    const asrAlt = deg(Math.atan(1 / (1 + Math.tan(rad(Math.abs(lat - decl))))));
    const ih = 2 / 60;
    const t = {
      fajr: dhuhr - hourAngle(-20, lat, decl) + ih,
      sunrise: dhuhr - hourAngle(-0.833, lat, decl) - ih,
      dhuhr: dhuhr + ih + 1 / 60,
      asr: dhuhr + hourAngle(asrAlt, lat, decl) + ih,
      sunset: dhuhr + hourAngle(-0.833, lat, decl),
      maghrib: dhuhr + hourAngle(-0.833, lat, decl) + ih + 1 / 60,
      isha: dhuhr + hourAngle(-18, lat, decl) + ih,
    };
    // ubah ke menit sejak tengah malam (dibulatkan ke atas seperti jadwal Kemenag)
    return Object.fromEntries(Object.entries(t).map(([k, h]) => [k, Math.ceil(h * 60 - 0.0001)]));
  }

  const hm = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  return { compute, hm };
})();
