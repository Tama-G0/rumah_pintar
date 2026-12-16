// Kartu cuaca (data Open-Meteo, gratis tanpa API key), jadwal sholat, dan mode rumah.
const WEATHER_CODES = {
  0: ["Cerah", "weatherSunny"], 1: ["Cerah berawan", "weatherPartlyCloudy"], 2: ["Berawan sebagian", "weatherPartlyCloudy"], 3: ["Berawan", "weatherCloudy"],
  45: ["Berkabut", "weatherFog"], 48: ["Berkabut", "weatherFog"],
  51: ["Gerimis ringan", "weatherRainy"], 53: ["Gerimis", "weatherRainy"], 55: ["Gerimis lebat", "weatherRainy"],
  61: ["Hujan ringan", "weatherRainy"], 63: ["Hujan", "weatherRainy"], 65: ["Hujan lebat", "weatherPouring"],
  80: ["Hujan lokal", "weatherRainy"], 81: ["Hujan lokal", "weatherPouring"], 82: ["Hujan sangat lebat", "weatherPouring"],
  95: ["Badai petir", "weatherLightningRainy"], 96: ["Badai petir", "weatherLightningRainy"], 99: ["Badai petir", "weatherLightningRainy"],
};
const weatherInfo = (code, isDay = 1) => {
  const w = WEATHER_CODES[code] || ["Tidak diketahui", "weatherCloudy"];
  if (!isDay && (code === 0 || code === 1)) return [w[0].replace("Cerah", "Cerah (malam)"), code === 0 ? "weatherNight" : "weatherNightPartlyCloudy"];
  return w;
};

const weatherState = { data: null, at: 0, key: "", loading: null, error: null };

function homeLocation() { return app.settings?.location || DEFAULT_LOCATION; }

async function loadWeather(force = false) {
  const loc = homeLocation();
  const key = `${loc.lat},${loc.lng}`;
  if (!force && weatherState.key === key && Date.now() - weatherState.at < 10 * 60 * 1000 && weatherState.data) return weatherState.data;
  if (weatherState.loading) return weatherState.loading;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lng}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=5&timezone=auto`;
  weatherState.loading = fetch(url)
    .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }).then((j) => { if (!j?.current || !j?.daily) throw new Error("data cuaca tidak lengkap"); return j; })
    .then((d) => { Object.assign(weatherState, { data: d, at: Date.now(), key, error: null }); return d; })
    .catch((e) => { weatherState.error = e.message; return null; })
    .finally(() => { weatherState.loading = null; });
  return weatherState.loading;
}

function renderWeather(item) {
  const d = weatherState.data;
  const loc = homeLocation();
  if (!d) {
    if (!weatherState.loading) loadWeather().then(() => refreshType("weather"));
    return `<div class="m-state"><div class="m-shape">${svgIcon("weatherPartlyCloudy")}</div><div class="m-info"><div class="m-primary">Cuaca ${esc(loc.city || "")}</div>
      <div class="m-secondary">${weatherState.error ? "Gagal memuat cuaca (" + esc(weatherState.error) + ")" : "Memuat…"}</div></div></div>`;
  }
  const c = d.current;
  const [label, icon] = weatherInfo(c.weather_code, c.is_day);
  const days = d.daily.time.slice(0, 5).map((t, i) => {
    const [l, ic] = weatherInfo(d.daily.weather_code[i]);
    const name = i === 0 ? "Hari ini" : new Date(t).toLocaleDateString("id-ID", { weekday: "short" });
    return `<div class="wx-day" title="${esc(l)}"><span>${name}</span>${svgIcon(ic)}<b>${Math.round(d.daily.temperature_2m_max[i])}°</b><small>${Math.round(d.daily.temperature_2m_min[i])}°</small></div>`;
  }).join("");
  return `<div class="m-state"><div class="m-shape active" style="--rgb:${COLORS[c.is_day ? "amber" : "indigo"]}">${svgIcon(icon)}</div>
      <div class="m-info"><div class="m-primary">${esc(item.title || "Cuaca " + (loc.city || ""))} · ${Math.round(c.temperature_2m)}°C</div>
      <div class="m-secondary">${esc(label)} · terasa ${Math.round(c.apparent_temperature)}° · lembap ${c.relative_humidity_2m}% · angin ${Math.round(c.wind_speed_10m)} km/j</div></div></div>
    <div class="wx-days">${days}</div>`;
}

function todayTimes() {
  const loc = homeLocation();
  const now = new Date();
  return SOLAR.compute(now, loc.lat, loc.lng, -now.getTimezoneOffset() / 60);
}

function renderPrayer(item) {
  const t = todayTimes();
  const now = new Date();
  const m = now.getHours() * 60 + now.getMinutes();
  const order = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"];
  const next = order.find((k) => k !== "sunrise" && t[k] > m) || "fajr";
  const diff = (t[next] - m + 1440) % 1440;
  const left = diff >= 60 ? `${Math.floor(diff / 60)} jam ${diff % 60} menit` : `${diff} menit`;
  return `<div class="m-state"><div class="m-shape active" style="--rgb:${COLORS.green}">${svgIcon("mosque")}</div>
      <div class="m-info"><div class="m-primary">${esc(item.title || "Jadwal sholat " + (homeLocation().city || ""))}</div>
      <div class="m-secondary">${PRAYER_NAMES[next]} ${SOLAR.hm(t[next])}, ${left} lagi</div></div></div>
    <div class="pray-row">${order.map((k) => `<div class="pray ${k === next ? "next" : ""} ${k === "sunrise" ? "minor" : ""}"><span>${PRAYER_NAMES[k]}</span><b>${SOLAR.hm(t[k])}</b></div>`).join("")}</div>`;
}

function renderModeCard() {
  const cur = app.mode || "home";
  return `<div class="mode-row">${Object.entries(HOME_MODES).map(([k, [label, icon, color]]) =>
    `<button class="mode-btn ${k === cur ? "active" : ""}" data-act="set-mode" data-mode="${k}" style="--rgb:${COLORS[color]}">${svgIcon(icon)}<span>${label}</span></button>`).join("")}</div>`;
}

function refreshType(type) {
  if (app.view !== "dash") return;
  for (const item of app.layout) {
    if (item.type !== type) continue;
    const card = grid.querySelector(`.card[data-id="${item.id}"]`);
    if (card) card.querySelector(".body").innerHTML = renderBody(item);
  }
}

// Perbarui hitung mundur sholat tiap menit dan cuaca tiap 10 menit.
setInterval(() => refreshType("prayer"), 30 * 1000);
setInterval(() => loadWeather(true).then(() => refreshType("weather")), 10 * 60 * 1000);
