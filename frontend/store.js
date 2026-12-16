// Lapisan data. Ada dua implementasi dengan antarmuka yang sama:
// - ApiStore  : bicara dengan backend Rust (REST + WebSocket).
// - DemoStore : semua disimpan di localStorage browser (untuk GitHub Pages),
//               termasuk mesin otomasi sederhana supaya fitur bisa dicoba.

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const nowIso = () => new Date().toISOString();
const DEFAULT_TARIFF = 1444.7; // Rp/kWh, PLN rumah tangga 1.300 VA ke atas
const DEFAULT_LOCATION = { lat: -6.2088, lng: 106.8456, city: "Jakarta" };
const HOME_MODES = { home: ["Di rumah", "homeAccount", "green"], away: ["Pergi", "door", "red"], night: ["Tidur", "weatherNight", "indigo"], vacation: ["Liburan", "airplane", "orange"] };
const PRAYER_NAMES = { fajr: "Subuh", sunrise: "Terbit", dhuhr: "Dzuhur", asr: "Ashar", maghrib: "Maghrib", isha: "Isya", sunset: "Terbenam" };

function inTimeRange(from, to, date = new Date()) {
  const p = (t) => { const [h, m] = String(t || "").split(":").map(Number); return h * 60 + m; };
  const f = p(from), t = p(to), m = date.getHours() * 60 + date.getMinutes();
  if (isNaN(f) || isNaN(t)) return true;
  return f > t ? m >= f || m < t : m >= f && m < t;
}

function initialState(kind, config) {
  if (kind === "switch" || kind === "binary_sensor") return { on: false };
  if (kind === "dimmer") return { on: false, level: 0 };
  if (kind === "camera") return {};
  return { value: null, unit: config.unit || "" };
}

const BACKUP_FORMAT = "rumah-pintar-backup";
// Rentang simulasi sensor Zigbee di mode demo, berdasarkan nama nilai.
const DEMO_RANGES = { ph: [5.8, 6.4], tds: [600, 820], water_temp: [25, 28], level: [50, 95], flow: [2.6, 3.3], temperature: [24, 32], humidity: [50, 80], battery: [80, 100], illuminance: [50, 400], illuminance_lux: [50, 400], power: [0, 150], voltage: [215, 228], energy: [10, 12], pressure: [1005, 1015], co2: [400, 900] };

// Perangkat Zigbee pura-pura untuk mode demo (format sama dengan zigbee2mqtt/bridge/devices).
function demoZigbeeDevices() {
  const bin = (name, label, on, off, access = 1) => ({ type: "binary", name, property: name, label, value_on: on, value_off: off, access });
  const num = (name, label, unit, access = 1) => ({ type: "numeric", name, property: name, label, unit, access });
  return [
    { ieee_address: "0x00158d0004a1b2c3", friendly_name: "sensor_pintu_depan", type: "EndDevice", power_source: "Battery", supported: true, interview_state: "SUCCESSFUL",
      definition: { model: "MCCGQ11LM", vendor: "Aqara", description: "Door and window contact sensor", exposes: [bin("contact", "Contact", false, true), num("battery", "Battery", "%"), num("linkquality", "Linkquality", "lqi")] } },
    { ieee_address: "0x00158d0005c4d5e6", friendly_name: "suhu_kamar", type: "EndDevice", power_source: "Battery", supported: true, interview_state: "SUCCESSFUL",
      definition: { model: "WSDCGQ11LM", vendor: "Aqara", description: "Temperature, humidity and pressure sensor", exposes: [num("temperature", "Temperature", "°C"), num("humidity", "Humidity", "%"), num("pressure", "Pressure", "hPa"), num("battery", "Battery", "%")] } },
    { ieee_address: "0xa4c1380001f2e3d4", friendly_name: "0xa4c1380001f2e3d4", type: "Router", power_source: "Mains (single phase)", supported: true, interview_state: "SUCCESSFUL",
      definition: { model: "TS011F_plug_1", vendor: "Tuya", description: "Smart plug (with power monitoring)", exposes: [
        { type: "switch", features: [bin("state", "State", "ON", "OFF", 7)] }, num("power", "Power", "W"), num("energy", "Energy", "kWh"), num("voltage", "Voltage", "V")] } },
  ];
}
const DEMO_NEW_ZIGBEE = { ieee_address: "0x54ef4410007a8b9c", friendly_name: "0x54ef4410007a8b9c", type: "EndDevice", power_source: "Battery", supported: true, interview_state: "SUCCESSFUL",
  definition: { model: "RTCGQ11LM", vendor: "Aqara", description: "Human body movement and illuminance sensor", exposes: [
    { type: "binary", name: "occupancy", property: "occupancy", value_on: true, value_off: false, access: 1 },
    { type: "numeric", name: "illuminance", property: "illuminance", unit: "lx", access: 1 },
    { type: "numeric", name: "battery", property: "battery", unit: "%", access: 1 }] } };

// ---------- Logika bersama (dipakai mesin otomasi demo) ----------
function compareValues(actual, op, expected) {
  const a = typeof actual === "boolean" ? Number(actual) : parseFloat(actual);
  const b = typeof expected === "boolean" ? Number(expected) : parseFloat(expected);
  if (!isNaN(a) && !isNaN(b)) {
    return { ">": a > b, ">=": a >= b, "<": a < b, "<=": a <= b, "!=": a !== b }[op] ?? a === b;
  }
  const eq = String(actual).toLowerCase() === String(expected).toLowerCase();
  return op === "!=" ? !eq : eq;
}

// Angka acak yang stabil per (seed, hari) supaya grafik energi demo tidak berubah tiap reload.
function seededRandom(str) {
  let h = 2166136261;
  for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 10000) / 10000;
}

// Kartu bagian atas Beranda: judul, chips, mode rumah, cuaca, dan jadwal sholat.
function homeTopCards() {
  return [
    { id: uid(), type: "label", title: "Selamat datang 👋", subtitle: "Rumah Pintar", x: 0, y: 0, w: 12, h: 1 },
    { id: uid(), type: "chips", x: 0, y: 1, w: 12, h: 1 },
    { id: uid(), type: "mode", x: 0, y: 2, w: 12, h: 1 },
    { id: uid(), type: "weather", x: 0, y: 3, w: 6, h: 2 },
    { id: uid(), type: "prayer", x: 6, y: 3, w: 6, h: 2 },
  ];
}

class DemoStore {
  constructor() {
    this.mode = "demo";
    this.listeners = new Set();
    this.key = "rumah-pintar-demo-v2";
    const saved = JSON.parse(localStorage.getItem(this.key) || "null");
    this.data = saved || this.seed();
    this.migrate();
    this.hist = {};
    this.autoLast = {};
    // Isi riwayat awal supaya grafik langsung terlihat.
    for (const d of this.data.devices.filter((x) => x.kind === "sensor")) {
      const min = d.config.min ?? 20, max = d.config.max ?? 30;
      let v = d.state.value ?? (min + max) / 2;
      this.hist[d.id] = Array.from({ length: 40 }, (_, i) => {
        v = Math.min(max, Math.max(min, v + (Math.random() * 2 - 1) * (max - min) * 0.06));
        return { value: { value: Math.round(v * 10) / 10 }, recorded_at: new Date(Date.now() - (40 - i) * 3000).toISOString() };
      });
    }
    setInterval(() => this.tickSensors(), 3000);
    setInterval(() => this.tickTime(), 15000);
    setInterval(() => this.energySummary().then((s) => this.checkEnergyAlerts(s)), 60000);
  }

  seed() {
    const mk = (name, kind, driver, config = {}) => ({
      id: uid(), name, kind, driver, config, state: initialState(kind, config), created_at: nowIso(), updated_at: nowIso(),
    });
    const lampu = mk("Lampu Ruang Tamu", "switch", "virtual", { icon: "lightbulb" });
    const tv = mk("TV", "switch", "virtual", { icon: "television", color: "blue" });
    const kipas = mk("Kipas Kamar", "switch", "mqtt", { preset: "tasmota", icon: "fan", command_topic: "cmnd/kipas/POWER", state_topic: "stat/kipas/POWER" });
    const dimmer = mk("Lampu Kamar", "dimmer", "virtual", { icon: "lightbulbGroup" });
    const teras = mk("Lampu Teras", "switch", "virtual", { icon: "lightbulb" });
    const suhu = mk("Suhu Ruang Tamu", "sensor", "virtual", { unit: "°C", min: 24, max: 32 });
    const lembab = mk("Kelembapan", "sensor", "virtual", { unit: "%", min: 50, max: 80 });
    const daya = mk("Pemakaian Listrik", "sensor", "virtual", { unit: "W", min: 120, max: 900 });
    const cam = mk("CCTV Teras", "camera", "stream", { stream: "demo" });
    for (const s of [suhu, lembab, daya]) s.state.value = Math.round(((s.config.min + s.config.max) / 2) * 10) / 10;
    lampu.state.on = true; dimmer.state = { on: true, level: 60 };
    const all = [lampu, tv, kipas, dimmer, teras];
    const sTidur = { id: uid(), name: "Tidur", icon: "weatherNight", color: "indigo", actions: [
      ...all.filter((d) => d !== kipas).map((d) => ({ type: "command", device_id: d.id, command: { on: false } })),
      { type: "command", device_id: kipas.id, command: { on: true } }, { type: "mode", mode: "night" }] };
    const sPergi = { id: uid(), name: "Pergi", icon: "door", color: "red", actions: [
      ...all.map((d) => ({ type: "command", device_id: d.id, command: { on: false } })),
      { type: "mode", mode: "away" }, { type: "notify", message: "Mode Pergi aktif, semua perangkat dimatikan" }] };
    const sPulang = { id: uid(), name: "Pulang", icon: "home", color: "green", actions: [
      { type: "command", device_id: lampu.id, command: { on: true } },
      { type: "command", device_id: dimmer.id, command: { level: 70 } }, { type: "mode", mode: "home" }] };
    return {
      devices: [lampu, tv, kipas, dimmer, teras, suhu, lembab, daya, cam],
      camAdded: true,
      dashboards: [
        { id: "default", name: "Beranda", icon: "home", position: 0, layout: [
          ...homeTopCards(0),
          { id: uid(), type: "scene", sceneId: sPulang.id, x: 0, y: 5, w: 4, h: 1 },
          { id: uid(), type: "scene", sceneId: sTidur.id, x: 4, y: 5, w: 4, h: 1 },
          { id: uid(), type: "scene", sceneId: sPergi.id, x: 8, y: 5, w: 4, h: 1 },
          { id: uid(), type: "label", title: "Ruang Tamu", x: 0, y: 6, w: 12, h: 1 },
          { id: uid(), type: "switch", deviceId: lampu.id, x: 0, y: 7, w: 3, h: 1 },
          { id: uid(), type: "switch", deviceId: tv.id, x: 3, y: 7, w: 3, h: 1 },
          { id: uid(), type: "sensor", deviceId: suhu.id, x: 0, y: 8, w: 3, h: 1 },
          { id: uid(), type: "sensor", deviceId: lembab.id, x: 3, y: 8, w: 3, h: 1 },
          { id: uid(), type: "chart", deviceId: daya.id, x: 6, y: 7, w: 6, h: 3 },
          { id: uid(), type: "label", title: "Kamar", x: 0, y: 10, w: 12, h: 1 },
          { id: uid(), type: "dimmer", deviceId: dimmer.id, x: 0, y: 11, w: 6, h: 2 },
          { id: uid(), type: "switch", deviceId: kipas.id, x: 6, y: 11, w: 3, h: 1 },
        ] },
        { id: uid(), name: "Keamanan", icon: "cctv", position: 1, layout: [
          { id: uid(), type: "label", title: "Keamanan", subtitle: "CCTV dan lampu luar", x: 0, y: 0, w: 12, h: 1 },
          { id: uid(), type: "camera", deviceId: cam.id, x: 0, y: 1, w: 8, h: 5 },
          { id: uid(), type: "switch", deviceId: teras.id, x: 8, y: 1, w: 4, h: 1 },
          { id: uid(), type: "scene", sceneId: sPergi.id, x: 8, y: 2, w: 4, h: 1 },
        ] },
      ],
      scenes: [sPulang, sTidur, sPergi],
      automations: [
        { id: uid(), name: "Kipas menyala saat panas", enabled: true, last_run: null,
          trigger: { type: "state", device_id: suhu.id, field: "value", op: ">", value: 30 },
          actions: [{ type: "command", device_id: kipas.id, command: { on: true } },
            { type: "notify", message: "Suhu {{value}}, kipas dinyalakan" }] },
        { id: uid(), name: "Lampu teras saat Maghrib", enabled: true, last_run: null, conditions: [],
          trigger: { type: "prayer", prayer: "maghrib", offset: 0 },
          actions: [{ type: "command", device_id: teras.id, command: { on: true } }] },
        { id: uid(), name: "Matikan lampu teras saat matahari terbit", enabled: true, last_run: null, conditions: [],
          trigger: { type: "sun", event: "sunrise", offset: 15 },
          actions: [{ type: "command", device_id: teras.id, command: { on: false } }] },
        { id: uid(), name: "Peringatan lampu menyala saat Pergi", enabled: true, last_run: null,
          trigger: { type: "state", device_id: lampu.id, field: "on", op: "==", value: true },
          conditions: [{ type: "mode", mode: "away" }],
          actions: [{ type: "notify", message: "Lampu Ruang Tamu menyala padahal mode Pergi aktif" }] },
      ],
      logs: [],
      settings: { tariff: DEFAULT_TARIFF, telegram_chat_id: "", telegram_token: "", location: { ...DEFAULT_LOCATION }, home_mode: "home" },
      v3: true,
    };
  }

  // Ubah data demo versi lama ke format baru.
  migrate() {
    const d = this.data;
    if (!d.dashboards) {
      d.dashboards = [{ id: "default", name: "Beranda", icon: "home", position: 0, layout: d.layout || [] }];
      delete d.layout;
    }
    if (!d.devices.some((x) => x.kind === "camera") && !d.camAdded) {
      const cam = { id: uid(), name: "CCTV Teras", kind: "camera", driver: "stream", config: { stream: "demo" }, state: {}, created_at: nowIso(), updated_at: nowIso() };
      d.devices.push(cam);
      const l = d.dashboards[0].layout;
      l.push({ id: uid(), type: "camera", deviceId: cam.id, x: 0, y: l.reduce((m, i) => Math.max(m, i.y + i.h), 0), w: 6, h: 4 });
      d.camAdded = true;
    }
    d.scenes ||= [];
    d.automations ||= [];
    d.logs ||= [];
    d.settings ||= { tariff: DEFAULT_TARIFF, telegram_chat_id: "", telegram_token: "" };
    d.settings.location ||= { ...DEFAULT_LOCATION };
    d.settings.home_mode ||= "home";
    // Tambahkan kartu mode, cuaca, dan jadwal sholat ke data demo lama.
    if (!d.v3) {
      const l = d.dashboards[0].layout;
      const add = homeTopCards(0).filter((c) => c.type !== "label" && c.type !== "chips");
      const shift = 3;
      for (const c of l) if (c.y >= 2) c.y += shift;
      for (const c of add) l.push(c);
      d.v3 = true;
    }
    // Kebun hidroponik contoh.
    if (!d.v4) {
      const mk = (name, kind, config, state) => ({ id: uid(), name, kind, driver: "virtual", config, state: state || initialState(kind, config), created_at: nowIso(), updated_at: nowIso() });
      const pump = mk("Pompa NFT", "switch", { icon: "waterPump", color: "light-blue" }, { on: true });
      const refill = mk("Isi ulang tandon", "switch", { icon: "waterSync", color: "teal" });
      const s = (name, path, unit, icon, color, extra = {}) => { const r = DEMO_RANGES[path]; return mk(name, "sensor", { unit, icon, color, value_path: path, min: r[0], max: r[1], ...extra }, { value: Math.round(((r[0] + r[1]) / 2) * 10) / 10, unit }); };
      const devs = { ph: s("pH air", "ph", "pH", "ph", "purple"), tds: s("Nutrisi (TDS)", "tds", "ppm", "beaker", "green"), water_temp: s("Suhu air", "water_temp", "°C", "waterThermometer", "deep-orange"),
        level: s("Level tandon", "level", "%", "cupWater", "blue"), flow: s("Aliran pompa", "flow", "L/min", "waves", "cyan", { demo_follow: pump.id }), pump, refill };
      const msgs = { ph: ["pH terlalu rendah, tambahkan pH up sedikit demi sedikit", "pH terlalu tinggi, tambahkan pH down sedikit demi sedikit"], tds: ["nutrisi kurang, tambahkan nutrisi A dan B sama banyak", "nutrisi terlalu pekat, tambahkan air baku"],
        water_temp: ["air nutrisi terlalu dingin", "air nutrisi terlalu panas, beri peneduh di tandon dan talang"], level: ["tandon hampir kosong, segera isi air lalu cek TDS lagi"], flow: ["aliran pompa berhenti atau melemah! Cek pompa, selang, dan listrik sekarang"] };
      const lim = { ph: [5.5, 6.5], tds: [560, 840], water_temp: [18, 28], level: [30], flow: [1] };
      for (const [r, [mn, mx]] of Object.entries(lim)) Object.assign(devs[r].config, { alert_min: mn, ...(mx != null ? { alert_max: mx } : {}), alert_low_msg: msgs[r][0], ...(msgs[r][1] ? { alert_high_msg: msgs[r][1] } : {}) });
      d.devices.push(...Object.values(devs));
      const gid = uid();
      d.hydro = { gardens: [{ id: gid, name: "Kebun NFT", plant: "selada", ph: [5.5, 6.5], tds: [560, 840], water_temp: [18, 28], level_low: 30, flow_min: 1, prefix: "rumah/kebun",
        devices: Object.fromEntries(Object.entries(devs).map(([r, x]) => [r, x.id])) }] };
      const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();
      d.journal = [
        { id: uid(), garden_id: gid, ts: ago(1), kind: "nutrisi", note: "Tambah AB mix", data: { ml: 40, tds: 720, ph: 6.1 }, username: "demo" },
        { id: uid(), garden_id: gid, ts: ago(8), kind: "ganti_air", note: "Kuras tandon", data: { liter: 60, tds: 650, ph: 6.0 }, username: "demo" },
        { id: uid(), garden_id: gid, ts: ago(18), kind: "pindah_tanam", note: "Bibit selada ke netpot", data: { count: 48 }, username: "demo" },
        { id: uid(), garden_id: gid, ts: ago(32), kind: "semai", note: "Semai di rockwool", data: { count: 60 }, username: "demo" },
      ];
      d.v4 = true;
    }
    d.hydro ||= { gardens: [] };
    d.journal ||= [];
    this.save();
  }

  save() { localStorage.setItem(this.key, JSON.stringify(this.data)); }
  emit(ev) { this.listeners.forEach((fn) => fn(ev)); }
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  reset() { localStorage.removeItem(this.key); location.reload(); }

  log(kind, message, username = null, device_id = null) {
    const entry = { id: Date.now() + Math.random(), ts: nowIso(), kind, message, username, device_id };
    this.data.logs.unshift(entry);
    this.data.logs.length = Math.min(this.data.logs.length, 300);
    this.save();
    this.emit({ type: "log", entry });
  }

  // ----- Perangkat -----
  async listDevices() { return structuredClone(this.data.devices); }
  async createDevice(input) {
    const d = { id: uid(), ...input, config: input.config || {}, state: initialState(input.kind, input.config || {}), created_at: nowIso(), updated_at: nowIso() };
    this.data.devices.push(d); this.save(); this.emit({ type: "device_updated", device: d });
    this.log("device", `Perangkat "${d.name}" ditambahkan`, null, d.id);
    return d;
  }
  async updateDevice(id, input) {
    const d = this.data.devices.find((x) => x.id === id);
    Object.assign(d, input, { updated_at: nowIso() });
    this.save(); this.emit({ type: "device_updated", device: d });
    return d;
  }
  async deleteDevice(id) {
    this.data.devices = this.data.devices.filter((x) => x.id !== id);
    this.save(); this.emit({ type: "device_deleted", id });
  }
  applyState(id, patch) {
    const d = this.data.devices.find((x) => x.id === id);
    if (!d) return;
    const wasOn = d.state.on;
    Object.assign(d.state, patch); d.updated_at = nowIso();
    (this.hist[id] ||= []).push({ value: patch, recorded_at: d.updated_at });
    if (this.hist[id].length > 60) this.hist[id].shift();
    this.save(); this.emit({ type: "device_updated", device: structuredClone(d) });
    if (typeof d.state.on === "boolean" && wasOn !== d.state.on && d.kind !== "binary_sensor") this.log("state", `${d.name} ${d.state.on ? "menyala" : "mati"}`, null, d.id);
    if (d.kind === "sensor") this.checkAlert(d);
    this.checkStateAutomations(d);
    return d;
  }
  // Peringatan nilai tidak wajar (sama dengan backend/src/monitor.rs).
  checkAlert(d) {
    const v = d.state.value, max = parseFloat(d.config.alert_max), min = parseFloat(d.config.alert_min);
    if (typeof v !== "number") return;
    const lvl = !isNaN(max) && v > max ? "high" : !isNaN(min) && v < min ? "low" : null;
    this.alertLast ||= {};
    const prev = this.alertLast[d.id] ?? null;
    this.alertLast[d.id] = lvl;
    if (lvl === prev) return;
    const u = d.state.unit || d.config.unit || "";
    const custom = lvl === "high" ? d.config.alert_high_msg : lvl === "low" ? d.config.alert_low_msg : null;
    const msg = custom ? `🚨 ${d.name}: ${custom} (${v} ${u})` : lvl === "high" ? `🚨 ${d.name} terlalu tinggi: ${v} ${u} (batas ${max} ${u})`
      : lvl === "low" ? `🚨 ${d.name} terlalu rendah: ${v} ${u} (batas ${min} ${u})` : `✅ ${d.name} kembali normal: ${v} ${u}`;
    this.log("alert", msg.trim(), null, d.id);
    if (lvl) this.emit({ type: "notification", message: msg.trim() });
  }
  normalize(d, cmd) {
    const patch = {};
    if (typeof cmd.on === "boolean") patch.on = cmd.on;
    if (d.kind === "dimmer" && cmd.level != null) {
      patch.level = Math.max(0, Math.min(100, Math.round(cmd.level)));
      if (patch.on == null) patch.on = patch.level > 0;
    }
    return patch;
  }
  async command(id, cmd, user = "demo") {
    const d = this.data.devices.find((x) => x.id === id);
    if (!d || ["sensor", "binary_sensor", "camera"].includes(d.kind)) return d;
    const patch = this.normalize(d, cmd);
    if (user) this.log("command", patch.level != null ? `${d.name} diatur ke ${patch.level}%` : `${d.name} ${patch.on ? "dinyalakan" : "dimatikan"}`, user, d.id);
    // Di mode demo, perangkat MQTT/HTTP hanya disimulasikan.
    return this.applyState(id, patch);
  }
  async history(id) { return structuredClone(this.hist[id] || []); }

  tickSensors() {
    for (const d of this.data.devices) {
      if (d.kind === "binary_sensor") {
        if (Math.random() < 0.03) this.applyState(d.id, { on: !d.state.on });
        continue;
      }
      if (d.kind !== "sensor") continue;
      // Simulasi: sensor aliran ikut pompa (0 L/min saat pompa mati).
      const follow = d.config.demo_follow && this.data.devices.find((x) => x.id === d.config.demo_follow);
      if (follow && !follow.state.on) { if (d.state.value !== 0) this.applyState(d.id, { value: 0, unit: d.config.unit || "" }); continue; }
      const r = DEMO_RANGES[d.config.value_path] || [20, 30];
      const min = Number(d.config.min ?? r[0]), max = Number(d.config.max ?? r[1]);
      const cur = d.state.value || (min + max) / 2;
      const step = (max - min) * 0.05;
      const next = Math.round(Math.min(max, Math.max(min, cur + (Math.random() * 2 - 1) * step)) * 10) / 10;
      this.applyState(d.id, { value: next, unit: d.config.unit || "" });
    }
  }

  // ----- Halaman dashboard -----
  async listDashboards() { return structuredClone([...this.data.dashboards].sort((a, b) => a.position - b.position)); }
  async createDashboard({ name, icon }) {
    const d = { id: uid(), name, icon: icon || "home", position: this.data.dashboards.length, layout: [] };
    this.data.dashboards.push(d); this.save(); this.emit({ type: "dashboards_changed" });
    return structuredClone(d);
  }
  async updateDashboard(id, patch) {
    const d = this.data.dashboards.find((x) => x.id === id);
    if (!d) throw new Error("halaman tidak ditemukan");
    Object.assign(d, structuredClone(patch)); this.save();
    return structuredClone(d);
  }
  async deleteDashboard(id) {
    if (this.data.dashboards.length <= 1) throw new Error("minimal harus ada satu halaman");
    this.data.dashboards = this.data.dashboards.filter((x) => x.id !== id);
    this.save(); this.emit({ type: "dashboards_changed" });
  }

  // ----- Scene -----
  async listScenes() { return structuredClone(this.data.scenes); }
  async saveScene(sc) {
    if (!sc.name?.trim()) throw new Error("nama scene wajib diisi");
    if (sc.id) Object.assign(this.data.scenes.find((x) => x.id === sc.id), sc);
    else this.data.scenes.push((sc = { ...sc, id: uid() }));
    this.save(); return structuredClone(sc);
  }
  async deleteScene(id) { this.data.scenes = this.data.scenes.filter((x) => x.id !== id); this.save(); }
  async runScene(id, user = "demo") {
    const sc = this.data.scenes.find((x) => x.id === id);
    if (!sc) throw new Error("scene tidak ditemukan");
    this.log("scene", `Scene "${sc.name}" dijalankan`, user);
    await this.runActions(sc.actions, {}, 1);
  }

  // ----- Otomasi -----
  async listAutomations() { return structuredClone(this.data.automations); }
  async saveAutomation(a) {
    if (!a.name?.trim()) throw new Error("nama otomasi wajib diisi");
    if (!a.actions?.length) throw new Error("tambahkan minimal satu aksi");
    if (a.id) Object.assign(this.data.automations.find((x) => x.id === a.id), a);
    else this.data.automations.push((a = { ...a, id: uid(), last_run: null }));
    this.save(); return structuredClone(a);
  }
  async deleteAutomation(id) { this.data.automations = this.data.automations.filter((x) => x.id !== id); this.save(); }
  async runAutomation(id) {
    const a = this.data.automations.find((x) => x.id === id);
    this.log("automation", `Otomasi "${a.name}" diuji manual`, "demo");
    await this.runActions(a.actions, { device: "uji", value: "-" }, 0);
  }
  checkStateAutomations(d) {
    for (const a of this.data.automations) {
      if (!a.enabled || a.trigger.type !== "state" || a.trigger.device_id !== d.id) continue;
      const actual = d.state[a.trigger.field || "value"];
      const matched = compareValues(actual, a.trigger.op || "==", a.trigger.value);
      const prev = this.autoLast[a.id] ?? false;
      this.autoLast[a.id] = matched;
      if (matched && !prev) {
        const unit = d.state.unit || "";
        const value = typeof actual === "boolean" ? (actual ? "nyala" : "mati") : `${actual} ${unit}`.trim();
        this.fire(a, { device: d.name, value });
      }
    }
  }
  tickTime() {
    const now = new Date();
    const hm = now.toTimeString().slice(0, 5);
    const stamp = now.toDateString() + hm;
    const loc = this.data.settings.location || DEFAULT_LOCATION;
    const times = SOLAR.compute(now, loc.lat, loc.lng, -now.getTimezoneOffset() / 60);
    const minuteNow = now.getHours() * 60 + now.getMinutes();
    for (const a of this.data.automations) {
      if (!a.enabled || !["sun", "prayer"].includes(a.trigger.type)) continue;
      const names = a.trigger.type === "sun" ? [a.trigger.event || "sunset"] : a.trigger.prayer === "any" ? ["fajr", "dhuhr", "asr", "maghrib", "isha"] : [a.trigger.prayer || "maghrib"];
      const hit = names.find((n) => times[n] + (Number(a.trigger.offset) || 0) === minuteNow);
      if (hit && a._stamp !== stamp) { a._stamp = stamp; this.fire(a, { event: PRAYER_NAMES[hit] }); }
    }
    for (const a of this.data.automations) {
      if (!a.enabled || a.trigger.type !== "time" || a.trigger.at !== hm) continue;
      const days = a.trigger.days || [];
      if (days.length && !days.includes(now.getDay())) continue;
      if (a._stamp === stamp) continue;
      a._stamp = stamp;
      this.fire(a, {});
    }
  }
  conditionsOk(a) {
    return (a.conditions || []).every((c) => {
      if (c.type === "time_range") return inTimeRange(c.from, c.to);
      if (c.type === "mode") return this.data.settings.home_mode === c.mode;
      if (c.type === "state") {
        const d = this.data.devices.find((x) => x.id === c.device_id);
        return d ? compareValues(d.state[c.field || "value"], c.op || "==", c.value) : false;
      }
      return true;
    });
  }
  fire(a, ctx) {
    if (!this.conditionsOk(a)) return;
    a.last_run = nowIso(); this.save();
    this.log("automation", `Otomasi "${a.name}" berjalan`);
    this.runActions(a.actions, ctx, 0);
  }
  async runActions(actions, ctx, depth) {
    for (const act of actions || []) {
      if (act.type === "command") await this.command(act.device_id, act.command || {}, null);
      else if (act.type === "scene" && depth < 3) {
        const sc = this.data.scenes.find((x) => x.id === act.scene_id);
        if (sc) await this.runActions(sc.actions, ctx, depth + 1);
      } else if (act.type === "notify") {
        const msg = Object.entries(ctx).reduce((m, [k, v]) => m.replaceAll(`{{${k}}}`, v), act.message || "Notifikasi");
        this.emit({ type: "notification", message: msg });
        this.log("notify", `Notifikasi (demo, tidak dikirim ke Telegram): ${msg}`);
      } else if (act.type === "mode") {
        await this.setMode(act.mode, null);
      } else if (act.type === "delay") {
        await new Promise((r) => setTimeout(r, Math.min(3600, Number(act.seconds) || 1) * 1000));
      }
    }
  }

  // ----- Log, energi, pengaturan -----
  async logs(limit = 200, kind = "") { return structuredClone(this.data.logs.filter((l) => !kind || l.kind === kind).slice(0, limit)); }
  async energy(id, days = 30) {
    const d = this.data.devices.find((x) => x.id === id);
    const tariff = this.data.settings.tariff ?? DEFAULT_TARIFF;
    const avgW = ((d.config.min ?? 100) + (d.config.max ?? 500)) / 2;
    const list = [];
    for (let i = days - 1; i >= 0; i--) {
      const day = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      const factor = 0.6 + seededRandom(d.id + day) * 0.8;
      const kwh = i === 0 ? (avgW * new Date().getHours()) / 1000 * factor : (avgW * 24) / 1000 * factor;
      list.push({ day, kwh, cost: kwh * tariff });
    }
    const total = list.reduce((s, r) => s + r.kwh, 0);
    return { device: d.name, tariff, days: list, total_kwh: total, total_cost: total * tariff, simulated: true };
  }
  async getSettings() {
    const s = this.data.settings;
    return { tariff: s.tariff ?? DEFAULT_TARIFF, telegram_chat_id: s.telegram_chat_id || "", telegram_token_set: !!s.telegram_token, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, auth_enabled: false, location: s.location || DEFAULT_LOCATION, home_mode: s.home_mode || "home" };
  }
  async saveSettings(patch) { Object.assign(this.data.settings, patch); this.save(); this.log("settings", "Pengaturan diubah", "demo"); return this.getSettings(); }
  async testNotify() {
    this.emit({ type: "notification", message: "Tes notifikasi dari Rumah Pintar ✅" });
    this.log("notify", "Tes notifikasi (mode demo hanya tampil di layar)");
  }
  async authStatus() { return { enabled: false }; }

  // ----- Energi: batas biaya dan token prabayar -----
  energyConfig() {
    return { plan: "postpaid", budget: 0, warn_pct: 80, low_kwh: 20, meter_id: null, ...(this.data.settings.energy || {}) };
  }
  energyMeter(cfg) {
    const list = this.data.devices.filter((d) => d.kind === "sensor" && ["w", "kwh"].includes((d.config.unit || "").toLowerCase()));
    return list.find((d) => d.id === cfg.meter_id) || list[0];
  }
  // Pemakaian simulasi sejak waktu tertentu, memakai daya rata-rata sensor W.
  demoUsedSince(d, iso) {
    const avgW = ((d.config.min ?? 100) + (d.config.max ?? 500)) / 2;
    return Math.max(0, (Date.now() - new Date(iso).getTime()) / 3600000) * avgW / 1000;
  }
  async energySummary() {
    const cfg = this.energyConfig();
    const tariff = this.data.settings.tariff ?? DEFAULT_TARIFF;
    const d = this.energyMeter(cfg);
    if (!d) return { config: cfg, tariff, meter: null };
    const now = new Date();
    const dayOfMonth = now.getDate();
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const r = await this.energy(d.id, dayOfMonth);
    const monthKwh = r.total_kwh;
    const elapsed = dayOfMonth - 1 + (now.getHours() * 60 + now.getMinutes()) / 1440;
    const projected = (monthKwh / Math.max(elapsed, 0.04)) * daysInMonth;
    const week = await this.energy(d.id, 8);
    const avgDaily = week.days.slice(0, 7).reduce((s, x) => s + x.kwh, 0) / 7;
    const budget = Number(cfg.budget) || 0;
    let prepaid = null;
    const p = this.data.settings.prepaid;
    if (p && p.balance_kwh != null) {
      const used = this.demoUsedSince(d, p.at);
      const remaining = p.balance_kwh - used;
      prepaid = { balance_kwh: p.balance_kwh, at: p.at, used_kwh: used, remaining_kwh: remaining, remaining_rp: Math.max(0, remaining) * tariff, days_left: avgDaily > 0.01 ? Math.max(0, remaining) / avgDaily : null };
    }
    return { config: cfg, tariff, simulated: true, meter: { id: d.id, name: d.name, unit: d.config.unit, value: d.state.value },
      month: { label: now.toISOString().slice(0, 7), kwh: monthKwh, cost: monthKwh * tariff, projected_kwh: projected, projected_cost: projected * tariff, budget,
        pct: budget > 0 ? (monthKwh * tariff / budget) * 100 : null, projected_pct: budget > 0 ? (projected * tariff / budget) * 100 : null, days_in_month: daysInMonth, elapsed_days: elapsed },
      avg_daily_kwh: avgDaily, prepaid };
  }
  async saveEnergyConfig(patch) {
    this.data.settings.energy = { ...this.energyConfig(), ...patch };
    this.save(); this.log("energy", "Pengaturan energi diubah", "demo");
    const s = await this.energySummary();
    this.checkEnergyAlerts(s);
    return s;
  }
  setBalance(kwh) {
    this.data.settings.prepaid = { balance_kwh: kwh, at: nowIso() };
    this.data.settings.energy_alerts = { ...(this.data.settings.energy_alerts || {}), low_warned: false };
    this.save();
  }
  async topupToken({ kwh, rupiah }) {
    const tariff = this.data.settings.tariff ?? DEFAULT_TARIFF;
    const add = kwh > 0 ? kwh : rupiah > 0 ? rupiah / tariff : 0;
    if (!add) throw new Error("isi jumlah kWh atau nominal Rupiah");
    const s = await this.energySummary();
    const balance = Math.max(0, s.prepaid?.remaining_kwh ?? 0) + add;
    this.setBalance(balance);
    this.log("energy", `Token listrik diisi ${add.toFixed(1)} kWh, saldo sekarang ${balance.toFixed(1)} kWh`, "demo");
    return this.energySummary();
  }
  async calibrateToken(kwh) {
    if (!(kwh >= 0)) throw new Error("isi sisa kWh di meteran");
    this.setBalance(kwh);
    this.log("energy", `Saldo token disamakan dengan meteran: ${kwh.toFixed(1)} kWh`, "demo");
    const s = await this.energySummary();
    this.checkEnergyAlerts(s);
    return s;
  }
  checkEnergyAlerts(s) {
    if (!s.meter) return;
    const al = (this.data.settings.energy_alerts ||= {});
    if (al.month !== s.month.label) { al.month = s.month.label; al.warned = []; }
    const msgs = [];
    if (s.config.plan === "prepaid") {
      const rem = s.prepaid?.remaining_kwh;
      if (rem != null && rem <= Number(s.config.low_kwh) && !al.low_warned) {
        msgs.push(`🔌 Token listrik tinggal ${Math.max(0, rem).toFixed(1)} kWh${s.prepaid.days_left != null ? `, cukup untuk sekitar ${Math.round(s.prepaid.days_left)} hari lagi` : ""}. Waktunya isi token.`);
        al.low_warned = true;
      }
    } else if (s.month.pct != null) {
      const crossed = [...new Set([Math.round(Number(s.config.warn_pct) || 80), 100])].filter((l) => s.month.pct >= l && !al.warned.includes(l));
      if (crossed.length) {
        const lvl = Math.max(...crossed);
        al.warned.push(...crossed);
        {
          msgs.push(lvl >= 100 ? `💸 Biaya listrik bulan ini Rp${Math.round(s.month.cost).toLocaleString("id-ID")} sudah melewati batas Rp${Math.round(s.month.budget).toLocaleString("id-ID")}.`
            : `💡 Biaya listrik bulan ini Rp${Math.round(s.month.cost).toLocaleString("id-ID")} sudah ${Math.round(s.month.pct)}% dari batas Rp${Math.round(s.month.budget).toLocaleString("id-ID")}.`);
        }
      }
    }
    this.save();
    for (const m of msgs) { this.log("alert", m); this.emit({ type: "notification", message: m }); }
  }

  // ----- Backup dan restore -----
  async backup() {
    const d = this.data;
    const { telegram_token, energy_alerts, prepaid, ...settings } = d.settings;
    this.log("backup", "Backup diunduh", "demo");
    return { format: BACKUP_FORMAT, version: 1, created_at: nowIso(), source: "demo",
      devices: d.devices.map(({ id, name, kind, driver, config }) => ({ id, name, kind, driver, config })),
      dashboards: structuredClone(d.dashboards), automations: d.automations.map(({ _stamp, ...a }) => a), scenes: structuredClone(d.scenes), settings: { ...settings, hydro: structuredClone(d.hydro) }, hydro_journal: structuredClone(d.journal) };
  }
  async restore(b) {
    if (b?.format !== BACKUP_FORMAT) throw new Error("ini bukan file backup Rumah Pintar");
    if (!Array.isArray(b.dashboards) || !b.dashboards.length) throw new Error("backup tidak berisi dashboard");
    const d = this.data;
    d.devices = (b.devices || []).map((x) => ({ ...x, config: x.config || {}, state: initialState(x.kind, x.config || {}), created_at: nowIso(), updated_at: nowIso() }));
    for (const x of d.devices) if (x.kind === "sensor") { const r = DEMO_RANGES[x.config.value_path] || [x.config.min ?? 20, x.config.max ?? 30]; x.state.value = Math.round(((Number(r[0]) + Number(r[1])) / 2) * 10) / 10; }
    d.dashboards = b.dashboards; d.automations = b.automations || []; d.scenes = b.scenes || [];
    const { telegram_token, energy_alerts, prepaid, ...rest } = b.settings || {};
    const { hydro, ...rest2 } = rest;
    d.settings = { ...d.settings, ...rest2 };
    d.hydro = hydro || { gardens: [] };
    if (Array.isArray(b.hydro_journal)) d.journal = b.hydro_journal;
    d.v4 = true;
    d.camAdded = true; d.v3 = true;
    const msg = `Backup dipulihkan: ${d.devices.length} perangkat, ${d.dashboards.length} dashboard, ${d.automations.length} otomasi, ${d.scenes.length} scene`;
    this.save(); this.log("backup", msg, "demo");
    return { ok: true, message: msg };
  }

  // ----- Zigbee (simulasi) -----
  async zigbeeStatus() {
    const z = (this.data.zigbee ||= { devices: demoZigbeeDevices() });
    const permit = !!z.permit_end && z.permit_end > Date.now();
    return { mqtt: true, simulated: true, base_topic: "zigbee2mqtt", bridge: "online", version: "2.x (simulasi)", permit_join: permit, permit_join_end: permit ? z.permit_end : null, devices: structuredClone(z.devices) };
  }
  async zigbeePermitJoin(seconds) {
    const z = (this.data.zigbee ||= { devices: demoZigbeeDevices() });
    z.permit_end = seconds > 0 ? Date.now() + seconds * 1000 : null;
    this.save();
    this.log("zigbee", seconds > 0 ? `Pairing Zigbee dibuka ${seconds} detik` : "Pairing Zigbee dihentikan", "demo");
    this.emit({ type: "zigbee_changed" });
    clearTimeout(this.pairTimer);
    // Simulasi: sensor gerak baru bergabung beberapa detik setelah pairing dibuka.
    if (seconds > 0 && !z.devices.some((x) => x.ieee_address === DEMO_NEW_ZIGBEE.ieee_address)) {
      this.pairTimer = setTimeout(() => {
        z.devices.push(structuredClone(DEMO_NEW_ZIGBEE)); this.save();
        const m = `Perangkat Zigbee baru bergabung: ${DEMO_NEW_ZIGBEE.friendly_name}`;
        this.log("zigbee", m); this.emit({ type: "notification", message: m }); this.emit({ type: "zigbee_changed" });
      }, 5000);
    }
    return { ok: true };
  }
  async zigbeeRename(from, to) {
    const z = this.data.zigbee;
    const dev = z?.devices.find((x) => x.friendly_name === from);
    if (!dev) throw new Error("perangkat tidak ditemukan");
    dev.friendly_name = to;
    for (const d of this.data.devices.filter((x) => x.config.zigbee === from)) {
      d.config.zigbee = to;
      for (const k of ["state_topic", "command_topic", "availability_topic"]) if (d.config[k]) d.config[k] = d.config[k].replace(`zigbee2mqtt/${from}`, `zigbee2mqtt/${to}`);
      this.emit({ type: "device_updated", device: structuredClone(d) });
    }
    this.save(); this.log("zigbee", `Perangkat Zigbee ${from} diganti nama menjadi ${to}`, "demo");
    this.emit({ type: "zigbee_changed" });
    return { ok: true };
  }
  async zigbeeRemove(id) {
    const z = this.data.zigbee;
    z.devices = z.devices.filter((x) => x.friendly_name !== id && x.ieee_address !== id);
    this.save(); this.log("zigbee", `Perangkat Zigbee ${id} dikeluarkan dari jaringan`, "demo");
    this.emit({ type: "zigbee_changed" });
    return { ok: true };
  }

  // ----- Hidroponik -----
  async getHydro() { return structuredClone(this.data.hydro); }
  async saveHydro(cfg) { this.data.hydro = structuredClone(cfg); this.save(); this.log("hydro", "Pengaturan kebun hidroponik diubah", "demo"); return structuredClone(cfg); }
  async hydroJournal(garden) { return structuredClone(this.data.journal.filter((e) => !garden || e.garden_id === garden).sort((a, b) => new Date(b.ts) - new Date(a.ts))); }
  async addJournal(e) { const entry = { id: uid(), ts: nowIso(), note: "", data: {}, ...e, username: "demo" }; this.data.journal.push(entry); this.save(); return structuredClone(entry); }
  async deleteJournal(id) { this.data.journal = this.data.journal.filter((x) => x.id !== id); this.save(); }

  // ----- Mode rumah -----
  async getMode() { return { mode: this.data.settings.home_mode || "home" }; }
  async setMode(mode, user = "demo") {
    if (!HOME_MODES[mode] || this.data.settings.home_mode === mode) return { mode };
    this.data.settings.home_mode = mode; this.save();
    this.emit({ type: "mode_changed", mode });
    this.log("mode", `Mode rumah: ${HOME_MODES[mode][0]}`, user);
    for (const a of this.data.automations) if (a.enabled && a.trigger.type === "mode" && a.trigger.mode === mode) this.fire(a, {});
    return { mode };
  }
}

class ApiStore {
  constructor(base) {
    this.mode = "server";
    this.base = base.replace(/\/$/, "");
    this.listeners = new Set();
    this.token = localStorage.getItem("rp_token") || "";
  }
  async req(path, opts = {}) {
    const headers = { "content-type": "application/json" };
    if (this.token) headers.authorization = "Bearer " + this.token;
    const res = await fetch(this.base + path, { credentials: "include", headers, ...opts });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) this.emit({ type: "auth_required", code: body.error });
    if (!res.ok) throw new Error(body.error || res.statusText);
    return body;
  }
  emit(ev) { this.listeners.forEach((fn) => fn(ev)); }
  connectWs() {
    if (this.ws) return;
    const url = new URL(this.base + "/api/ws", location.href);
    url.protocol = url.protocol.replace("http", "ws");
    if (this.token) url.searchParams.set("token", this.token);
    const ws = (this.ws = new WebSocket(url));
    ws.onmessage = (m) => { try { this.emit(JSON.parse(m.data)); } catch {} };
    ws.onclose = () => { this.ws = null; setTimeout(() => this.connectWs(), 3000); };
  }
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  setToken(t) { this.token = t || ""; if (t) localStorage.setItem("rp_token", t); else localStorage.removeItem("rp_token"); }

  authStatus() { return this.req("/api/auth/status"); }
  async login(username, password) { const r = await this.req("/api/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }); this.setToken(r.token); return r; }
  async setup(username, password) { const r = await this.req("/api/auth/setup", { method: "POST", body: JSON.stringify({ username, password }) }); this.setToken(r.token); return r; }
  async logout() { await this.req("/api/auth/logout", { method: "POST" }).catch(() => {}); this.setToken(""); }
  async changePassword(old_password, new_password) { const r = await this.req("/api/account/password", { method: "POST", body: JSON.stringify({ old_password, new_password }) }); this.setToken(r.token); return r; }

  listDevices() { return this.req("/api/devices"); }
  createDevice(input) { return this.req("/api/devices", { method: "POST", body: JSON.stringify(input) }); }
  updateDevice(id, input) { return this.req(`/api/devices/${id}`, { method: "PUT", body: JSON.stringify(input) }); }
  deleteDevice(id) { return this.req(`/api/devices/${id}`, { method: "DELETE" }); }
  command(id, cmd) { return this.req(`/api/devices/${id}/command`, { method: "POST", body: JSON.stringify(cmd) }); }
  history(id) { return this.req(`/api/devices/${id}/history`); }

  listDashboards() { return this.req("/api/dashboards"); }
  createDashboard(d) { return this.req("/api/dashboards", { method: "POST", body: JSON.stringify(d) }); }
  updateDashboard(id, patch) { return this.req(`/api/dashboards/${id}`, { method: "PUT", body: JSON.stringify(patch) }); }
  deleteDashboard(id) { return this.req(`/api/dashboards/${id}`, { method: "DELETE" }); }

  listScenes() { return this.req("/api/scenes"); }
  saveScene(sc) { return sc.id ? this.req(`/api/scenes/${sc.id}`, { method: "PUT", body: JSON.stringify(sc) }) : this.req("/api/scenes", { method: "POST", body: JSON.stringify(sc) }); }
  deleteScene(id) { return this.req(`/api/scenes/${id}`, { method: "DELETE" }); }
  runScene(id) { return this.req(`/api/scenes/${id}/run`, { method: "POST" }); }

  listAutomations() { return this.req("/api/automations"); }
  saveAutomation(a) { return a.id ? this.req(`/api/automations/${a.id}`, { method: "PUT", body: JSON.stringify(a) }) : this.req("/api/automations", { method: "POST", body: JSON.stringify(a) }); }
  deleteAutomation(id) { return this.req(`/api/automations/${id}`, { method: "DELETE" }); }
  runAutomation(id) { return this.req(`/api/automations/${id}/run`, { method: "POST" }); }

  logs(limit = 200, kind = "") { return this.req(`/api/logs?limit=${limit}${kind ? "&kind=" + encodeURIComponent(kind) : ""}`); }
  energy(id, days = 30) { return this.req(`/api/energy/${id}?days=${days}`); }
  getSettings() { return this.req("/api/settings"); }
  saveSettings(patch) { return this.req("/api/settings", { method: "PUT", body: JSON.stringify(patch) }); }
  testNotify() { return this.req("/api/notify/test", { method: "POST" }); }
  energySummary() { return this.req("/api/energy/summary"); }
  saveEnergyConfig(patch) { return this.req("/api/energy/config", { method: "PUT", body: JSON.stringify(patch) }); }
  topupToken(body) { return this.req("/api/energy/topup", { method: "POST", body: JSON.stringify(body) }); }
  calibrateToken(kwh) { return this.req("/api/energy/calibrate", { method: "POST", body: JSON.stringify({ kwh }) }); }
  backup() { return this.req("/api/backup"); }
  restore(b) { return this.req("/api/restore", { method: "POST", body: JSON.stringify(b) }); }
  zigbeeStatus() { return this.req("/api/zigbee"); }
  zigbeePermitJoin(seconds) { return this.req("/api/zigbee/permit_join", { method: "POST", body: JSON.stringify({ seconds }) }); }
  zigbeeRename(from, to) { return this.req("/api/zigbee/rename", { method: "POST", body: JSON.stringify({ from, to }) }); }
  zigbeeRemove(id) { return this.req("/api/zigbee/remove", { method: "POST", body: JSON.stringify({ id }) }); }
  getHydro() { return this.req("/api/hydro"); }
  saveHydro(cfg) { return this.req("/api/hydro", { method: "PUT", body: JSON.stringify(cfg) }); }
  hydroJournal(garden) { return this.req("/api/hydro/journal" + (garden ? "?garden=" + encodeURIComponent(garden) : "")); }
  addJournal(e) { return this.req("/api/hydro/journal", { method: "POST", body: JSON.stringify(e) }); }
  deleteJournal(id) { return this.req(`/api/hydro/journal/${id}`, { method: "DELETE" }); }
  getMode() { return this.req("/api/mode"); }
  setMode(mode) { return this.req("/api/mode", { method: "PUT", body: JSON.stringify({ mode }) }); }
}

async function createStore() {
  const configured = (window.RUMAH_CONFIG && window.RUMAH_CONFIG.apiUrl) || "";
  const base = configured || location.origin + location.pathname.replace(/[^/]*$/, "").replace(/\/$/, "");
  try {
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 2500);
    const res = await fetch(base + "/api/health", { signal: ctrl.signal });
    const body = await res.json();
    if (body.mode === "server") return new ApiStore(base);
  } catch {}
  return new DemoStore();
}
