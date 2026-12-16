// Lapisan data. Ada dua implementasi dengan antarmuka yang sama:
// - ApiStore  : bicara dengan backend Rust (REST + WebSocket).
// - DemoStore : semua disimpan di localStorage browser (untuk GitHub Pages).

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

function initialState(kind, config) {
  if (kind === "switch") return { on: false };
  if (kind === "dimmer") return { on: false, level: 0 };
  if (kind === "camera") return {};
  return { value: null, unit: config.unit || "" };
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
  }
  seed() {
    const mk = (name, kind, driver, config = {}) => ({
      id: uid(), name, kind, driver, config, state: initialState(kind, config),
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    const lampu = mk("Lampu Ruang Tamu", "switch", "virtual", { icon: "lightbulb" });
    const tv = mk("TV", "switch", "virtual", { icon: "television", color: "blue" });
    const kipas = mk("Kipas Kamar", "switch", "mqtt", { preset: "tasmota", icon: "fan", command_topic: "cmnd/kipas/POWER", state_topic: "stat/kipas/POWER" });
    const dimmer = mk("Lampu Kamar", "dimmer", "virtual", { icon: "lightbulbGroup" });
    const suhu = mk("Suhu Ruang Tamu", "sensor", "virtual", { unit: "°C", min: 24, max: 32 });
    const lembab = mk("Kelembapan", "sensor", "virtual", { unit: "%", min: 50, max: 80 });
    const daya = mk("Pemakaian Listrik", "sensor", "virtual", { unit: "W", min: 120, max: 900 });
    for (const s of [suhu, lembab, daya]) s.state.value = Math.round(((s.config.min + s.config.max) / 2) * 10) / 10;
    lampu.state.on = true; dimmer.state = { on: true, level: 60 };
    return {
      devices: [lampu, tv, kipas, dimmer, suhu, lembab, daya],
      layout: [
        { id: uid(), type: "label", title: "Selamat datang 👋", subtitle: "Rumah Pintar", x: 0, y: 0, w: 12, h: 1 },
        { id: uid(), type: "chips", x: 0, y: 1, w: 12, h: 1 },
        { id: uid(), type: "label", title: "Ruang Tamu", x: 0, y: 2, w: 12, h: 1 },
        { id: uid(), type: "switch", deviceId: lampu.id, x: 0, y: 3, w: 3, h: 1 },
        { id: uid(), type: "switch", deviceId: tv.id, x: 3, y: 3, w: 3, h: 1 },
        { id: uid(), type: "sensor", deviceId: suhu.id, x: 0, y: 4, w: 3, h: 1 },
        { id: uid(), type: "sensor", deviceId: lembab.id, x: 3, y: 4, w: 3, h: 1 },
        { id: uid(), type: "chart", deviceId: daya.id, x: 6, y: 3, w: 6, h: 3 },
        { id: uid(), type: "label", title: "Kamar", x: 0, y: 6, w: 12, h: 1 },
        { id: uid(), type: "dimmer", deviceId: dimmer.id, x: 0, y: 7, w: 6, h: 2 },
        { id: uid(), type: "switch", deviceId: kipas.id, x: 6, y: 7, w: 3, h: 1 },
      ],
    };
  }
  // Tambahkan kamera demo ke data demo lama yang belum punya kamera.
  migrate() {
    if (this.data.devices.some((d) => d.kind === "camera") || this.data.camAdded) return;
    const cam = { id: uid(), name: "CCTV Teras", kind: "camera", driver: "stream", config: { stream: "demo" }, state: {},
      created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    this.data.devices.push(cam);
    const bottom = this.data.layout.reduce((m, i) => Math.max(m, i.y + i.h), 0);
    this.data.layout.push({ id: uid(), type: "camera", deviceId: cam.id, x: 0, y: bottom, w: 6, h: 4 });
    this.data.camAdded = true;
    this.save();
  }
  save() { localStorage.setItem(this.key, JSON.stringify(this.data)); }
  emit(ev) { this.listeners.forEach((fn) => fn(ev)); }
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  async listDevices() { return structuredClone(this.data.devices); }
  async createDevice(input) {
    const d = { id: uid(), ...input, config: input.config || {}, state: initialState(input.kind, input.config || {}),
      created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    this.data.devices.push(d); this.save(); this.emit({ type: "device_updated", device: d });
    return d;
  }
  async updateDevice(id, input) {
    const d = this.data.devices.find((x) => x.id === id);
    Object.assign(d, input, { updated_at: new Date().toISOString() });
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
    Object.assign(d.state, patch); d.updated_at = new Date().toISOString();
    (this.hist[id] ||= []).push({ value: patch, recorded_at: d.updated_at });
    if (this.hist[id].length > 60) this.hist[id].shift();
    this.save(); this.emit({ type: "device_updated", device: structuredClone(d) });
    return d;
  }
  async command(id, cmd) {
    const d = this.data.devices.find((x) => x.id === id);
    const patch = {};
    if (typeof cmd.on === "boolean") patch.on = cmd.on;
    if (d.kind === "dimmer" && cmd.level != null) {
      patch.level = Math.max(0, Math.min(100, Math.round(cmd.level)));
      if (patch.on == null) patch.on = patch.level > 0;
    }
    // Di mode demo, perangkat MQTT/HTTP hanya disimulasikan.
    return this.applyState(id, patch);
  }
  async history(id) { return structuredClone(this.hist[id] || []); }
  async getLayout() { return structuredClone(this.data.layout); }
  async saveLayout(layout) { this.data.layout = structuredClone(layout); this.save(); }
  tickSensors() {
    for (const d of this.data.devices) {
      if (d.kind !== "sensor") continue;
      const min = d.config.min ?? 20, max = d.config.max ?? 30;
      const cur = d.state.value ?? (min + max) / 2;
      const step = (max - min) * 0.05;
      const next = Math.round(Math.min(max, Math.max(min, cur + (Math.random() * 2 - 1) * step)) * 10) / 10;
      this.applyState(d.id, { value: next, unit: d.config.unit || "" });
    }
  }
  reset() { localStorage.removeItem(this.key); location.reload(); }
}

class ApiStore {
  constructor(base) {
    this.mode = "server";
    this.base = base.replace(/\/$/, "");
    this.listeners = new Set();
    this.connectWs();
  }
  async req(path, opts = {}) {
    const res = await fetch(this.base + path, { headers: { "content-type": "application/json" }, ...opts });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || res.statusText);
    return body;
  }
  connectWs() {
    const url = new URL(this.base + "/api/ws", location.href);
    url.protocol = url.protocol.replace("http", "ws");
    const ws = new WebSocket(url);
    ws.onmessage = (m) => { try { const ev = JSON.parse(m.data); this.listeners.forEach((fn) => fn(ev)); } catch {} };
    ws.onclose = () => setTimeout(() => this.connectWs(), 3000);
  }
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  listDevices() { return this.req("/api/devices"); }
  createDevice(input) { return this.req("/api/devices", { method: "POST", body: JSON.stringify(input) }); }
  updateDevice(id, input) { return this.req(`/api/devices/${id}`, { method: "PUT", body: JSON.stringify(input) }); }
  deleteDevice(id) { return this.req(`/api/devices/${id}`, { method: "DELETE" }); }
  command(id, cmd) { return this.req(`/api/devices/${id}/command`, { method: "POST", body: JSON.stringify(cmd) }); }
  history(id) { return this.req(`/api/devices/${id}/history`); }
  async getLayout() { return (await this.req("/api/dashboard")).layout; }
  saveLayout(layout) { return this.req("/api/dashboard", { method: "PUT", body: JSON.stringify({ layout }) }); }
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
