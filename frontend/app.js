// Dashboard drag and drop. Tanpa framework, tanpa build step.
const COLS = 12;
const ROW = 64;
const GAP = 10;

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

const app = { store: null, devices: new Map(), layout: [], editing: false, history: new Map(), dashboards: [], dashId: "default", scenes: [], view: "dash" };
const grid = $("#grid");

const TYPE_INFO = {
  switch: { label: "Saklar", kinds: ["switch", "dimmer"], w: 3, h: 1 },
  dimmer: { label: "Lampu + slider", kinds: ["dimmer"], w: 4, h: 2 },
  sensor: { label: "Sensor", kinds: ["sensor", "binary_sensor"], w: 3, h: 1 },
  chart: { label: "Grafik", kinds: ["sensor", "dimmer"], w: 6, h: 3 },
  camera: { label: "CCTV", kinds: ["camera"], w: 6, h: 4 },
  scene: { label: "Scene", kinds: [], w: 4, h: 1 },
  mode: { label: "Mode rumah", kinds: [], w: 12, h: 1 },
  weather: { label: "Cuaca", kinds: [], w: 6, h: 2 },
  prayer: { label: "Jadwal sholat", kinds: [], w: 6, h: 2 },
  chips: { label: "Chips ringkasan", kinds: [], w: 12, h: 1 },
  label: { label: "Judul", kinds: [], w: 12, h: 1 },
};

// Palet warna (sama dengan nilai default Mushroom / Material).
const COLORS = {
  red: "244,67,54", pink: "233,30,99", purple: "146,107,199", indigo: "63,81,181", blue: "33,150,243",
  "light-blue": "3,169,244", cyan: "0,188,212", teal: "0,150,136", green: "76,175,80", "light-green": "139,195,74",
  lime: "205,220,57", yellow: "255,235,59", amber: "255,193,7", orange: "255,152,0", "deep-orange": "255,111,34",
  brown: "121,85,72", grey: "158,158,158", "blue-grey": "96,125,139",
};
const ICON_CHOICES = ["lightbulb", "lightbulbGroup", "powerPlug", "power", "fan", "airConditioner", "television", "toggleSwitch",
  "door", "doorOpen", "motionSensor", "waterAlert", "smokeDetector", "cctv", "doorbellVideo", "thermometer", "waterPercent", "flash", "gauge", "battery", "leaf", "home"];

// Jenis sensor dua keadaan: [label aktif, label normal, ikon aktif, ikon normal, warna].
const BINARY_CLASSES = {
  door: ["Terbuka", "Tertutup", "doorOpen", "doorClosed", "orange"],
  window: ["Terbuka", "Tertutup", "doorOpen", "doorClosed", "orange"],
  motion: ["Ada gerakan", "Tidak ada gerakan", "motionSensor", "motionSensorOff", "purple"],
  leak: ["Bocor!", "Kering", "waterAlert", "water", "blue"],
  smoke: ["Ada asap!", "Aman", "smokeDetectorAlert", "smokeDetector", "red"],
  vibration: ["Bergetar", "Diam", "vibrate", "vibrate", "teal"],
  generic: ["Aktif", "Normal", "checkCircle", "checkCircle", "green"],
};
const binaryClass = (dev) => BINARY_CLASSES[dev.config?.device_class] || BINARY_CLASSES.generic;
const isOffline = (dev) => dev.state?.available === false;

const svgIcon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${(window.ICONS || {})[name] || ICONS.home}"/></svg>`;

function iconFor(dev) {
  if (dev.config?.icon) return dev.config.icon;
  if (dev.kind === "camera") return "cctv";
  if (dev.kind === "binary_sensor") { const c = binaryClass(dev); return dev.state?.on ? c[2] : c[3]; }
  if (dev.kind !== "sensor") return "lightbulb";
  const u = (dev.config?.unit || "").toLowerCase();
  if (u.includes("°") || u === "c") return "thermometer";
  if (dev.config?.value_path === "battery") return "battery";
  if (u === "%") return "waterPercent";
  if (u === "w" || u === "kwh" || u === "v" || u === "a") return "flash";
  return "gauge";
}
function colorFor(dev) {
  if (dev.config?.color && COLORS[dev.config.color]) return COLORS[dev.config.color];
  if (dev.kind === "binary_sensor") return COLORS[binaryClass(dev)[4]];
  const icon = iconFor(dev);
  return COLORS[{ thermometer: "deep-orange", waterPercent: "blue", flash: "amber", gauge: "teal", fan: "cyan", airConditioner: "light-blue" }[icon] || "amber"];
}
function fmtValue(dev) {
  const s = dev.state || {};
  if (dev.kind === "camera") return "Live";
  if (isOffline(dev)) return "Offline";
  if (dev.kind === "binary_sensor") { const c = binaryClass(dev); return s.on ? c[0] : c[1]; }
  if (dev.kind === "switch") return s.on ? "Nyala" : "Mati";
  if (dev.kind === "dimmer") return s.on ? `${s.level ?? 0}%` : "Mati";
  const v = typeof s.value === "number" ? (Math.round(s.value * 10) / 10).toString() : esc(s.value ?? "–");
  return `${v} ${esc(s.unit || dev.config?.unit || "")}`.trim();
}
const isActive = (dev) => !isOffline(dev) && (dev.kind === "camera" || (dev.kind === "sensor" ? dev.state?.value != null : !!dev.state?.on));
// Sensor yang sedang di luar batas peringatan (alert_min / alert_max).
function isAlerting(dev) {
  const v = dev.state?.value, max = parseFloat(dev.config?.alert_max), min = parseFloat(dev.config?.alert_min);
  return dev.kind === "sensor" && typeof v === "number" && ((!isNaN(max) && v > max) || (!isNaN(min) && v < min));
}

// ---------- Geometri grid ----------
function colWidth() { return (grid.clientWidth - GAP * (COLS - 1)) / COLS; }
function cellToPx(item) {
  const cw = colWidth();
  return { left: item.x * (cw + GAP), top: item.y * (ROW + GAP), width: item.w * cw + (item.w - 1) * GAP, height: item.h * ROW + (item.h - 1) * GAP };
}
function pxToCell(left, top) {
  const cw = colWidth();
  return { x: Math.round(left / (cw + GAP)), y: Math.max(0, Math.round(top / (ROW + GAP))) };
}
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Kartu yang dipindah tetap di tempatnya; kartu lain yang bertabrakan didorong ke bawah.
function resolveCollisions(moved) {
  const others = app.layout.filter((i) => i !== moved).sort((a, b) => a.y - b.y || a.x - b.x);
  const placed = moved ? [moved] : [];
  for (const item of others) {
    while (placed.some((p) => overlaps(p, item))) item.y++;
    placed.push(item);
  }
}
function clampItem(item) {
  item.w = Math.max(1, Math.min(COLS, item.w));
  item.h = Math.max(1, Math.min(8, item.h));
  item.x = Math.max(0, Math.min(COLS - item.w, item.x));
  item.y = Math.max(0, item.y);
}

// ---------- Render ----------
// Di layar HP (sempit), kartu disusun ulang menjadi 2 kolom supaya tetap nyaman dibaca.
function packMobile(layout) {
  const items = [...layout].sort((a, b) => a.y - b.y || a.x - b.x);
  const out = [];
  let rowY = 0, rowH = 0, col = 0;
  for (const it of items) {
    const half = it.w <= 6 && !["label", "chips", "chart", "camera", "dimmer", "mode", "weather", "prayer"].includes(it.type);
    if (half) {
      if (col === 6) { out.push({ ...it, x: 6, y: rowY, w: 6 }); rowY += Math.max(rowH, it.h); col = 0; rowH = 0; }
      else { out.push({ ...it, x: 0, y: rowY, w: 6 }); col = 6; rowH = it.h; }
    } else {
      if (col === 6) { rowY += rowH; col = 0; rowH = 0; }
      out.push({ ...it, x: 0, y: rowY, w: 12 });
      rowY += it.h;
    }
  }
  return out;
}

function render() {
  grid.classList.toggle("editing", app.editing);
  grid.innerHTML = "";
  const narrow = !app.editing && grid.clientWidth < 640;
  const shown = narrow ? packMobile(app.layout) : app.layout;
  for (const item of shown) grid.appendChild(renderCard(item));
  mountCameras();
  const rows = shown.reduce((m, i) => Math.max(m, i.y + i.h), 0) + (app.editing ? 3 : 0);
  grid.style.height = Math.max(rows * (ROW + GAP), 400) + "px";
  $("#empty").classList.toggle("hidden", app.layout.length > 0);
}

function renderCard(item) {
  const el = document.createElement("div");
  el.className = "card " + item.type;
  el.dataset.id = item.id;
  Object.entries(cellToPx(item)).forEach(([k, v]) => (el.style[k] = v + "px"));
  el.innerHTML = `
    <div class="tools"><button class="tool" data-act="edit" title="Ubah">${svgIcon("pencil")}</button><button class="tool" data-act="del" title="Hapus">${svgIcon("delete")}</button></div>
    <div class="body">${renderBody(item)}</div>
    <div class="resize"></div>`;
  return el;
}

// Baris ikon bulat + nama + status, seperti "state item" di Mushroom.
function stateItem(dev, title, toggleable) {
  const warn = isOffline(dev) ? "offline" : isAlerting(dev) ? "alerting" : "";
  return `<div class="m-state ${warn}" ${toggleable ? 'data-act="toggle"' : ""}>
    <div class="m-shape ${isActive(dev) ? "active" : ""}" style="--rgb:${warn === "alerting" ? COLORS.red : colorFor(dev)}">${svgIcon(warn === "offline" ? "wifiOff" : warn === "alerting" ? "alert" : iconFor(dev))}</div>
    <div class="m-info"><div class="m-primary">${esc(title)}</div><div class="m-secondary">${fmtValue(dev)}</div></div>
  </div>`;
}

function renderBody(item) {
  if (item.type === "label") {
    return `<div class="m-title">${esc(item.title || "Judul")}</div>${item.subtitle ? `<div class="m-subtitle">${esc(item.subtitle)}</div>` : ""}`;
  }
  if (item.type === "chips") return renderChips();
  if (item.type === "mode") return renderModeCard();
  if (item.type === "weather") return renderWeather(item);
  if (item.type === "prayer") return renderPrayer(item);
  if (item.type === "scene") {
    const sc = app.scenes.find((x) => x.id === item.sceneId);
    if (!sc) return `<div class="m-state"><div class="m-shape missing">${svgIcon("home")}</div><div class="m-info"><div class="m-primary">Scene tidak ditemukan</div><div class="m-secondary">Klik ubah di mode edit</div></div></div>`;
    return `<div class="m-state" data-act="scene"><div class="m-shape active" style="--rgb:${COLORS[sc.color] || COLORS.blue}">${svgIcon(sc.icon || "home")}</div>
      <div class="m-info"><div class="m-primary">${esc(item.title || sc.name)}</div><div class="m-secondary">Scene · ${sc.actions?.length || 0} aksi</div></div></div>`;
  }
  const dev = app.devices.get(item.deviceId);
  if (!dev) return `<div class="m-state"><div class="m-shape missing">${svgIcon("home")}</div><div class="m-info"><div class="m-primary">Perangkat tidak ditemukan</div><div class="m-secondary">Klik ubah di mode edit</div></div></div>`;
  const title = item.title || dev.name;
  switch (item.type) {
    case "switch":
      return stateItem(dev, title, true);
    case "dimmer": {
      const level = dev.state?.on ? dev.state?.level ?? 0 : 0;
      return stateItem(dev, title, true) + `<div class="m-actions">
        <div class="m-slider" data-act="level" style="--rgb:${colorFor(dev)}"><div class="m-slider-fill" style="width:${level}%"></div></div></div>`;
    }
    case "sensor":
      return stateItem(dev, title, false);
    case "camera":
      return renderCamera(item, dev);
    case "chart":
      return stateItem(dev, title, false) + `<div class="m-graph">${renderChart(dev)}</div>`;
  }
  return "";
}

function renderChips() {
  const chips = [...app.devices.values()].filter((d) => d.kind !== "camera").map((d) => {
    const on = isActive(d);
    const sensor = d.kind === "sensor" || d.kind === "binary_sensor";
    return `<button class="m-chip ${on ? "active" : ""} ${isOffline(d) ? "offline" : ""}" style="--rgb:${isAlerting(d) ? COLORS.red : colorFor(d)}" ${!sensor ? `data-act="chip-toggle" data-dev="${d.id}"` : ""} title="${esc(d.name)}${isOffline(d) ? " (offline)" : ""}">
      ${svgIcon(isOffline(d) ? "wifiOff" : iconFor(d))}<span>${d.kind === "sensor" ? fmtValue(d) : d.kind === "binary_sensor" ? esc(d.name) + " · " + fmtValue(d) : esc(d.name)}</span></button>`;
  });
  return `<div class="m-chips">${chips.join("") || '<span class="hint">Belum ada perangkat</span>'}</div>`;
}

// Titik-titik grafik: [{v, t}] dari riwayat perangkat.
function chartPoints(dev) {
  return (app.history.get(dev.id) || [])
    .map((h) => ({ v: dev.kind === "dimmer" ? h.value.level : h.value.value, t: h.recorded_at }))
    .filter((p) => typeof p.v === "number");
}
const CH_W = 300, CH_H = 100;
function chartY(v, min, span) { return CH_H - ((v - min) / span) * (CH_H - 10) - 5; }

function renderChart(dev) {
  const pts = chartPoints(dev);
  if (pts.length < 2) return `<span class="hint">Menunggu data…</span>`;
  const vals = pts.map((p) => p.v);
  const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
  const line = pts.map((p, i) => `${(i / (pts.length - 1)) * CH_W},${chartY(p.v, min, span)}`).join(" ");
  const area = `0,${CH_H} ${line} ${CH_W},${CH_H}`;
  const rgb = colorFor(dev);
  return `<svg class="chart" viewBox="0 0 ${CH_W} ${CH_H}" preserveAspectRatio="none">
    <polygon points="${area}" fill="rgba(${rgb},0.15)"/>
    <polyline points="${line}" fill="none" stroke="rgb(${rgb})" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
    <div class="m-cursor hidden" style="--rgb:${rgb}"><div class="m-cursor-line"></div><div class="m-cursor-dot"></div><div class="m-tip"></div></div>`;
}

// Tooltip grafik: sorot dengan mouse atau sentuh dan geser jari di atas grafik.
function showChartCursor(graph, ev) {
  const card = graph.closest(".card");
  const item = app.layout.find((i) => i.id === card.dataset.id);
  const dev = app.devices.get(item?.deviceId);
  const cursor = graph.querySelector(".m-cursor");
  if (!dev || !cursor) return;
  const pts = chartPoints(dev);
  if (pts.length < 2) return;
  const r = graph.getBoundingClientRect();
  const frac = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
  const idx = Math.round(frac * (pts.length - 1));
  const vals = pts.map((p) => p.v);
  const min = Math.min(...vals), span = Math.max(...vals) - min || 1;
  const x = (idx / (pts.length - 1)) * r.width;
  const y = (chartY(pts[idx].v, min, span) / CH_H) * r.height;
  const unit = dev.kind === "dimmer" ? "%" : dev.state?.unit || dev.config?.unit || "";
  const time = new Date(pts[idx].t).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  cursor.classList.remove("hidden");
  cursor.querySelector(".m-cursor-line").style.left = x + "px";
  const dot = cursor.querySelector(".m-cursor-dot");
  dot.style.left = x + "px"; dot.style.top = y + "px";
  const tip = cursor.querySelector(".m-tip");
  tip.innerHTML = `<b>${Math.round(pts[idx].v * 10) / 10} ${esc(unit)}</b><span>${time}</span>`;
  tip.style.left = Math.max(4, Math.min(r.width - tip.offsetWidth - 4, x - tip.offsetWidth / 2)) + "px";
  tip.style.top = Math.max(0, y - tip.offsetHeight - 12) + "px";
  card.classList.add("inspecting");
}
function hideChartCursor(graph) {
  graph.querySelector(".m-cursor")?.classList.add("hidden");
  const card = graph.closest(".card");
  card.classList.remove("inspecting");
  const item = app.layout.find((i) => i.id === card.dataset.id);
  if (item) card.querySelector(".body").innerHTML = renderBody(item);
}
grid.addEventListener("pointermove", (e) => {
  const graph = e.target.closest(".m-graph");
  if (graph && !app.editing) showChartCursor(graph, e);
});
grid.addEventListener("pointerdown", (e) => {
  const graph = e.target.closest(".m-graph");
  if (graph && !app.editing) { if (e.pointerType !== "mouse") graph.releasePointerCapture?.(e.pointerId); showChartCursor(graph, e); }
});
grid.addEventListener("pointerout", (e) => {
  const graph = e.target.closest(".m-graph");
  if (graph && !graph.contains(e.relatedTarget)) {
    // Di layar sentuh, biarkan angka terlihat sebentar setelah jari diangkat.
    setTimeout(() => { if (!graph.matches(":hover")) hideChartCursor(graph); }, e.pointerType === "mouse" ? 0 : 1500);
  }
});

function refreshDevice(id) {
  for (const item of app.layout) {
    if (item.deviceId !== id && item.type !== "chips") continue;
    const card = grid.querySelector(`.card[data-id="${item.id}"]`);
    if (!card || item.type === "camera" || card.classList.contains("sliding") || card.classList.contains("inspecting")) continue;
    card.querySelector(".body").innerHTML = renderBody(item);
  }
}

async function saveLayout() {
  const dash = app.dashboards.find((d) => d.id === app.dashId);
  if (dash) dash.layout = app.layout;
  try { await app.store.updateDashboard(app.dashId, { layout: app.layout }); } catch (e) { alertMsg("Gagal menyimpan layout: " + e.message); }
}

// ---------- Interaksi kartu ----------
grid.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-act]");
  const card = e.target.closest(".card");
  if (!btn || !card) return;
  const item = app.layout.find((i) => i.id === card.dataset.id);
  const act = btn.dataset.act;
  if (act === "del") {
    app.layout = app.layout.filter((i) => i !== item);
    render(); saveLayout();
  } else if (act === "edit") {
    const res = await pickDeviceDialog(item.type, item);
    if (res) { Object.assign(item, res); render(); saveLayout(); }
  } else if (act === "toggle" && !app.editing) {
    const dev = app.devices.get(item.deviceId);
    if (dev) sendCommand(dev, { on: !dev.state.on });
  } else if (act === "set-mode" && !app.editing) {
    try { await app.store.setMode(btn.dataset.mode); app.mode = btn.dataset.mode; refreshType("mode"); toast("Mode rumah: " + HOME_MODES[app.mode][0]); }
    catch (err) { alertMsg(err.message); }
  } else if (act === "scene" && !app.editing) {
    card.classList.add("running");
    try { await app.store.runScene(item.sceneId); toast(`Scene "${app.scenes.find((x) => x.id === item.sceneId)?.name}" dijalankan`); }
    catch (err) { alertMsg(err.message); }
    setTimeout(() => card.classList.remove("running"), 600);
  } else if (act === "cam-full" && !app.editing) {
    const cam = btn.closest(".m-cam");
    if (document.fullscreenElement) document.exitFullscreen();
    else (cam.requestFullscreen || cam.webkitRequestFullscreen)?.call(cam);
  } else if (act === "chip-toggle" && !app.editing) {
    const dev = app.devices.get(btn.dataset.dev);
    if (dev) sendCommand(dev, { on: !dev.state.on });
  }
});
// Slider gaya Mushroom: tekan/geser di mana saja pada bar.
grid.addEventListener("pointerdown", (e) => {
  const slider = e.target.closest('.m-slider');
  if (!slider || app.editing) return;
  const card = slider.closest(".card");
  const item = app.layout.find((i) => i.id === card.dataset.id);
  const fill = slider.querySelector(".m-slider-fill");
  const secondary = card.querySelector(".m-secondary");
  const pct = (ev) => { const r = slider.getBoundingClientRect(); return Math.round(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * 100); };
  let value = pct(e);
  const show = () => { fill.style.width = value + "%"; secondary.textContent = value ? value + "%" : "Mati"; };
  card.classList.add("sliding");
  slider.setPointerCapture(e.pointerId);
  show();
  const move = (ev) => { value = pct(ev); show(); };
  const up = () => {
    slider.removeEventListener("pointermove", move);
    slider.removeEventListener("pointerup", up);
    slider.removeEventListener("pointercancel", up);
    card.classList.remove("sliding");
    sendCommand(app.devices.get(item.deviceId), { level: value });
  };
  slider.addEventListener("pointermove", move);
  slider.addEventListener("pointerup", up);
  slider.addEventListener("pointercancel", up);
});

async function sendCommand(dev, cmd) {
  if (!dev) return;
  try {
    const updated = await app.store.command(dev.id, cmd);
    if (updated) { app.devices.set(updated.id, updated); refreshDevice(updated.id); if (app.view === "hydro") hydroLive(updated.id); }
  } catch (e) { alertMsg("Perintah gagal: " + e.message); }
}

// Geser & ubah ukuran kartu (pointer events: jalan di mouse dan layar sentuh)
grid.addEventListener("pointerdown", (e) => {
  if (!app.editing || e.button > 0) return;
  const card = e.target.closest(".card");
  if (!card || e.target.closest(".tool")) return;
  const item = app.layout.find((i) => i.id === card.dataset.id);
  const resizing = !!e.target.closest(".resize");
  const start = { x: e.clientX, y: e.clientY, ...cellToPx(item) };
  const preview = document.createElement("div");
  preview.className = "drop-preview";
  grid.appendChild(preview);
  card.classList.add("dragging");
  card.setPointerCapture(e.pointerId);
  e.preventDefault();

  let target = { ...item };
  const move = (ev) => {
    const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
    if (resizing) {
      const w = Math.max(60, start.width + dx), h = Math.max(ROW, start.height + dy);
      card.style.width = w + "px"; card.style.height = h + "px";
      target.w = Math.round((w + GAP) / (colWidth() + GAP));
      target.h = Math.round((h + GAP) / (ROW + GAP));
    } else {
      card.style.left = start.left + dx + "px"; card.style.top = start.top + dy + "px";
      Object.assign(target, pxToCell(start.left + dx, start.top + dy));
    }
    clampItem(target);
    Object.entries(cellToPx(target)).forEach(([k, v]) => (preview.style[k] = v + "px"));
  };
  const up = () => {
    card.removeEventListener("pointermove", move);
    card.removeEventListener("pointerup", up);
    card.removeEventListener("pointercancel", up);
    Object.assign(item, { x: target.x, y: target.y, w: target.w, h: target.h });
    resolveCollisions(item);
    render(); saveLayout();
  };
  card.addEventListener("pointermove", move);
  card.addEventListener("pointerup", up);
  card.addEventListener("pointercancel", up);
});

// Seret dari palet ke grid
document.querySelectorAll(".palette-item").forEach((p) => {
  p.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const type = p.dataset.type, info = TYPE_INFO[type];
    const ghost = document.createElement("div");
    ghost.className = "ghost"; ghost.innerHTML = p.innerHTML;
    document.body.appendChild(ghost);
    const preview = document.createElement("div");
    preview.className = "drop-preview hidden";
    grid.appendChild(preview);
    let cell = null;
    const move = (ev) => {
      ghost.style.left = ev.clientX + 8 + "px"; ghost.style.top = ev.clientY + 8 + "px";
      const r = grid.getBoundingClientRect();
      const inside = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
      if (!inside) { cell = null; preview.classList.add("hidden"); return; }
      cell = { ...pxToCell(ev.clientX - r.left - 20, ev.clientY - r.top - 20), w: info.w, h: info.h };
      clampItem(cell);
      preview.classList.remove("hidden");
      Object.entries(cellToPx(cell)).forEach(([k, v]) => (preview.style[k] = v + "px"));
    };
    const up = async () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      ghost.remove(); preview.remove();
      if (!cell) return;
      const res = await pickDeviceDialog(type);
      if (!res) return;
      const item = { id: newId(), type, ...cell, ...res };
      app.layout.push(item);
      resolveCollisions(item);
      render(); saveLayout();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    move(e);
  });
});

// ---------- Dialog ----------
const dialog = $("#dialog");
const dform = $("#dialog-form");
function openDialog(html, onSubmit) {
  return new Promise((resolve) => {
    dform.innerHTML = html;
    const finish = (val) => { resolve(val); dialog.close(); };
    dform.querySelectorAll('button[value="cancel"]').forEach((b) => { b.type = "button"; b.onclick = () => finish(null); });
    dform.onsubmit = async (e) => {
      e.preventDefault();
      try { const v = await onSubmit(new FormData(dform), e.submitter?.value); if (v !== undefined) finish(v); }
      catch (err) { alertMsg(err.message); }
    };
    // Abaikan event close yang terlambat dari dialog sebelumnya.
    dialog.onclose = () => { if (!dialog.open) resolve(null); };
    dialog.showModal();
  });
}
function toast(msg, kind = "info") {
  let box = $("#toasts");
  if (!box) { box = document.createElement("div"); box.id = "toasts"; document.body.appendChild(box); }
  const t = document.createElement("div"); t.className = "toast " + kind; t.textContent = msg; box.appendChild(t);
  setTimeout(() => t.remove(), 4500);
}
function alertMsg(msg) { console.warn(msg); toast(msg, "error"); }

async function pickDeviceDialog(type, existing = {}) {
  const info = TYPE_INFO[type];
  if (type === "chips" || type === "mode") return {};
  if (type === "weather" || type === "prayer") {
    return openDialog(`<h2>Kartu ${info.label}</h2><label>Judul kartu (opsional)</label><input name="title" value="${esc(existing.title || "")}" placeholder="Pakai judul bawaan" />
      <p class="note">Lokasi diatur di Pengaturan → Lokasi rumah.</p>
      <div class="footer"><button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn primary" value="ok">Simpan</button></div>`,
      (fd) => ({ title: fd.get("title") || undefined }));
  }
  if (type === "scene") {
    if (!app.scenes.length) { alertMsg("Belum ada scene. Buat dulu di menu Scene."); return null; }
    return openDialog(`<h2>Kartu Scene</h2><label>Scene</label>
      <select name="sceneId">${app.scenes.map((sc) => `<option value="${sc.id}" ${sc.id === existing.sceneId ? "selected" : ""}>${esc(sc.name)}</option>`).join("")}</select>
      <label>Judul kartu (opsional)</label><input name="title" value="${esc(existing.title || "")}" placeholder="Pakai nama scene" />
      <div class="footer"><button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn primary" value="ok">Simpan</button></div>`,
      (fd) => ({ sceneId: fd.get("sceneId"), title: fd.get("title") || undefined }));
  }
  if (type === "label") {
    return openDialog(`<h2>Judul</h2><label>Teks</label><input name="title" required value="${esc(existing.title || "")}" autofocus />
      <label>Subjudul (opsional)</label><input name="subtitle" value="${esc(existing.subtitle || "")}" />
      <div class="footer"><button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn primary" value="ok">Simpan</button></div>`,
      (fd) => ({ title: fd.get("title"), subtitle: fd.get("subtitle") || undefined }));
  }
  const options = [...app.devices.values()].filter((d) => info.kinds.includes(d.kind));
  const html = `<h2>Kartu ${info.label}</h2>
    <label>Perangkat</label>
    <select name="deviceId">${options.map((d) => `<option value="${d.id}" ${d.id === existing.deviceId ? "selected" : ""}>${esc(d.name)} (${d.driver})</option>`).join("")}
      <option value="__new">+ Tambah perangkat baru…</option></select>
    <label>Judul kartu (opsional)</label><input name="title" value="${esc(existing.title || "")}" placeholder="Pakai nama perangkat" />
    <div class="footer"><button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn primary" value="ok">Simpan</button></div>`;
  const res = await openDialog(html, (fd) => ({ deviceId: fd.get("deviceId"), title: fd.get("title") || undefined }));
  if (res?.deviceId === "__new") {
    const dev = await deviceFormDialog(null, info.kinds[0]);
    return dev ? { deviceId: dev.id, title: res.title } : null;
  }
  return res;
}

// Preset perangkat populer. `target` = nama topic (MQTT) atau alamat IP (HTTP).
const PRESETS = {
  "": { label: "Isi manual" },
  tasmota: { label: "Tasmota (MQTT)", driver: "mqtt", ask: "Nama topic Tasmota, misal: lampu_teras",
    fill: (t, kind) => kind === "sensor"
      ? { state_topic: `tele/${t}/SENSOR`, value_path: "AM2301.Temperature", unit: "°C" }
      : { command_topic: `cmnd/${t}/POWER`, state_topic: `stat/${t}/POWER`, payload_on: "ON", payload_off: "OFF" } },
  esphome: { label: "ESPHome (MQTT)", driver: "mqtt", ask: "Format: node/id, misal: kamar/lampu",
    fill: (t, kind) => { const [n, id] = t.split("/");
      return kind === "sensor" ? { state_topic: `${n}/sensor/${id}/state`, unit: "" }
        : { command_topic: `${n}/${kind === "dimmer" ? "light" : "switch"}/${id}/command`, state_topic: `${n}/${kind === "dimmer" ? "light" : "switch"}/${id}/state`, payload_on: "ON", payload_off: "OFF" }; } },
  zigbee2mqtt: { label: "Zigbee (Zigbee2MQTT)", driver: "mqtt", ask: "Friendly name perangkat Zigbee",
    fill: (t, kind) => kind === "sensor"
      ? { state_topic: `zigbee2mqtt/${t}`, value_path: "temperature", unit: "°C" }
      : { command_topic: `zigbee2mqtt/${t}/set`, state_topic: `zigbee2mqtt/${t}`, command_template: '{"state":"{{value}}"}', value_path: "state", payload_on: "ON", payload_off: "OFF" } },
  esp32: { label: "ESP32/ESP8266 custom (MQTT)", driver: "mqtt", ask: "Prefix topic, misal: rumah/kamar/lampu",
    fill: (t, kind) => kind === "sensor"
      ? { state_topic: `${t}/state`, value_path: "temperature", unit: "°C" }
      : { command_topic: `${t}/set`, state_topic: `${t}/state`, payload_on: "1", payload_off: "0" } },
  go2rtc: { label: "CCTV RTSP lewat go2rtc", driver: "stream", ask: "Nama stream di go2rtc.yaml, misal: teras",
    fill: (t) => ({ stream: "go2rtc", url: `http://${location.hostname || "localhost"}:1984`, src: t }) },
  esp32cam: { label: "ESP32-CAM (MJPEG)", driver: "stream", ask: "Alamat IP ESP32-CAM, misal: 192.168.1.30",
    fill: (t) => ({ stream: "mjpeg", url: `http://${t}:81/stream` }) },
  snapshot: { label: "Kamera IP (snapshot JPG)", driver: "stream", ask: "URL snapshot kamera, misal http://IP/snapshot.jpg",
    fill: (t) => ({ stream: "snapshot", url: t, refresh: "2" }) },
  shelly: { label: "Shelly Gen1 (HTTP)", driver: "http", ask: "Alamat IP Shelly, misal: 192.168.1.20",
    fill: (t) => ({ command_url: `http://${t}/relay/0?turn={{value}}`, method: "GET", state_url: `http://${t}/relay/0`, value_path: "ison", payload_on: "on", payload_off: "off" }) },
};

const FIELDS = {
  mqtt: [["command_topic", "Topic perintah"], ["state_topic", "Topic status"], ["command_template", "Template payload (opsional, pakai {{value}})"],
    ["payload_on", "Payload ON"], ["payload_off", "Payload OFF"], ["value_path", "Path nilai di JSON (opsional, misal AM2301.Temperature)"]],
  http: [["command_url", "URL perintah (pakai {{value}})"], ["method", "Method (GET/POST/PUT)"], ["command_body", "Body JSON (opsional, pakai {{value}})"],
    ["state_url", "URL status (opsional, di-poll berkala)"], ["value_path", "Path nilai di JSON"], ["payload_on", "Nilai ON"], ["payload_off", "Nilai OFF"]],
  virtual: [["min", "Nilai minimum simulasi"], ["max", "Nilai maksimum simulasi"]],
  stream: [["stream", "Jenis stream"], ["url", "URL stream / snapshot / alamat go2rtc (misal http://192.168.1.10:1984)"],
    ["src", "Nama stream di go2rtc (khusus go2rtc)"], ["refresh", "Interval snapshot dalam detik (khusus snapshot)"]],
};

async function deviceFormDialog(dev, defaultKind = "switch") {
  const d = dev || { name: "", kind: defaultKind, driver: defaultKind === "camera" ? "stream" : "virtual", config: defaultKind === "camera" ? { stream: "demo" } : {} };
  const fieldHtml = (driver, kind, cfg) => {
    const list = (FIELDS[driver] || []).filter(([k]) => driver !== "virtual" || kind === "sensor");
    const unit = kind === "sensor" ? `<label>Satuan</label><input name="cfg_unit" value="${esc(cfg.unit || "")}" placeholder="°C, %, W" />` : "";
    const binary = kind === "binary_sensor" ? `<div class="row">
        <div><label>Jenis sensor</label><select name="cfg_device_class">${Object.entries({ door: "Pintu", window: "Jendela", motion: "Gerak", leak: "Kebocoran air", smoke: "Asap", vibration: "Getaran", generic: "Lainnya" }).map(([k, l]) => `<option value="${k}" ${k === (cfg.device_class || "generic") ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        <div><label>Nilai yang berarti aktif (opsional)</label><input name="cfg_value_on" value="${esc(cfg.value_on ?? "")}" placeholder="misal false untuk sensor pintu Zigbee" /></div></div>` : "";
    const watch = kind !== "camera" && driver !== "virtual" ? `<details class="dlg-more" ${cfg.alert_max != null || cfg.alert_min != null || cfg.offline_minutes || cfg.availability_topic ? "open" : ""}><summary>${svgIcon("alert")} Peringatan</summary>
      ${kind === "sensor" ? `<div class="row"><div><label>Peringatan jika di atas</label><input name="cfg_alert_max" type="number" step="any" value="${esc(cfg.alert_max ?? "")}" placeholder="misal 2000 (W)" /></div>
        <div><label>Peringatan jika di bawah</label><input name="cfg_alert_min" type="number" step="any" value="${esc(cfg.alert_min ?? "")}" placeholder="misal 15" /></div></div>` : ""}
      ${driver === "mqtt" ? `<label>Topic online/offline (opsional)</label><input name="cfg_availability_topic" value="${esc(cfg.availability_topic || "")}" placeholder="misal rumah/esp32-relay-1/status" />` : ""}
      <label>Anggap offline jika tidak ada data selama (menit)</label><input name="cfg_offline_minutes" type="number" min="0" step="1" value="${esc(cfg.offline_minutes ?? "")}" placeholder="kosongkan untuk mematikan" />
      <p class="note">Notifikasi dikirim ke Telegram saat perangkat offline, online lagi, atau nilainya melewati batas.</p></details>` : "";
    return unit + binary + list.map(([k, l]) => k === "stream"
      ? `<label>${esc(l)}</label><select name="cfg_stream">${CAMERA_STREAMS.map((o) => `<option ${o === (cfg.stream || "demo") ? "selected" : ""}>${o}</option>`).join("")}</select>`
      : `<label>${esc(l)}</label><input name="cfg_${k}" value="${esc(cfg[k] ?? "")}" />`).join("") + watch;
  };
  const html = `<h2>${dev ? "Ubah" : "Tambah"} perangkat</h2>
    <label>Nama</label><input name="name" required value="${esc(d.name)}" />
    <div class="row">
      <div><label>Jenis</label><select name="kind">${["switch", "dimmer", "sensor", "binary_sensor", "camera"].map((k) => `<option ${k === d.kind ? "selected" : ""}>${k}</option>`).join("")}</select></div>
      <div><label>Driver</label><select name="driver">${["virtual", "mqtt", "http", "stream"].map((k) => `<option ${k === d.driver ? "selected" : ""}>${k}</option>`).join("")}</select></div>
    </div>
    <div class="row">
      <div><label>Preset</label><select name="preset">${Object.entries(PRESETS).map(([k, p]) => `<option value="${k}" ${k === (d.config.preset || "") ? "selected" : ""}>${p.label}</option>`).join("")}</select></div>
      <div><label id="ask-label">Topic / IP</label><input name="target" placeholder="lalu klik Isi otomatis" /></div>
    </div>
    <button class="btn small" value="fill" formnovalidate style="margin-top:8px">Isi otomatis dari preset</button>
    <div class="row">
      <div><label>Ikon</label><select name="cfg_icon"><option value="">Otomatis</option>${ICON_CHOICES.map((i) => `<option ${i === d.config.icon ? "selected" : ""}>${i}</option>`).join("")}</select></div>
      <div><label>Warna</label><select name="cfg_color"><option value="">Otomatis</option>${Object.keys(COLORS).map((c) => `<option ${c === d.config.color ? "selected" : ""}>${c}</option>`).join("")}</select></div>
    </div>
    <div id="fields">${fieldHtml(d.driver, d.kind, d.config)}</div>
    <p class="note">Driver <b>virtual</b> untuk uji coba tanpa hardware. <b>mqtt</b> untuk ESP32, Tasmota, ESPHome, Zigbee2MQTT. <b>http</b> untuk Shelly atau perangkat ber-URL.
      ${app.store.mode === "demo" ? "<br>Mode demo: perangkat MQTT/HTTP hanya disimulasikan di browser." : ""}</p>
    <div class="footer"><button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn primary" value="ok">Simpan</button></div>`;

  const collect = (fd) => {
    // Simpan field konfigurasi lama yang tidak tampil di form (misal nama Zigbee).
    const config = { ...Object.fromEntries(Object.entries(d.config || {}).filter(([k]) => !dform.querySelector(`[name="cfg_${k}"]`) && !["preset"].includes(k))), preset: fd.get("preset") || undefined };
    for (const [k, v] of fd.entries()) if (k.startsWith("cfg_")) {
      if (v === "") delete config[k.slice(4)];
      else config[k.slice(4)] = ["min", "max", "alert_min", "alert_max", "offline_minutes"].includes(k.slice(4)) ? Number(v) : v;
    }
    const kind = fd.get("kind");
    let driver = fd.get("driver");
    if (kind === "camera") driver = "stream";
    else if (driver === "stream") driver = "virtual";
    return { name: fd.get("name"), kind, driver, config };
  };
  const rerenderFields = (cfgOverride) => {
    const fd = new FormData(dform);
    const cur = collect(fd);
    dform.driver.value = cur.driver;
    $("#fields", dform).innerHTML = fieldHtml(cur.driver, cur.kind, cfgOverride || cur.config);
  };
  const p = openDialog(html, async (fd, action) => {
    if (action === "fill") {
      const preset = PRESETS[fd.get("preset")];
      if (!preset?.fill) return undefined;
      const t = (fd.get("target") || "").trim();
      if (!t) { alertMsg(preset.ask); return undefined; }
      if (preset.driver === "stream") dform.kind.value = "camera";
      dform.driver.value = preset.driver;
      rerenderFields(preset.fill(t, dform.kind.value));
      return undefined;
    }
    const input = collect(fd);
    const saved = dev ? await app.store.updateDevice(dev.id, input) : await app.store.createDevice(input);
    app.devices.set(saved.id, saved);
    return saved;
  });
  dform.kind.onchange = dform.driver.onchange = () => rerenderFields();
  dform.preset.onchange = () => { $("#ask-label", dform).textContent = PRESETS[dform.preset.value]?.ask || "Topic / IP"; };
  dform.preset.onchange();
  const result = await p;
  render();
  return result;
}

async function devicesDialog() {
  const list = [...app.devices.values()];
  const html = `<h2>Perangkat</h2>
    <ul class="dev-list">${list.map((d) => `<li><div><div>${esc(d.name)}</div><div class="meta">${d.kind} · ${d.driver}${d.config.preset ? " · " + d.config.preset : ""}</div></div>
      <div><button class="btn small" value="edit:${d.id}" formnovalidate>Ubah</button> <button class="btn small danger" value="del:${d.id}" formnovalidate>Hapus</button></div></li>`).join("") || "<li class='hint'>Belum ada perangkat</li>"}</ul>
    <div class="footer">${app.store.mode === "demo" ? `<button class="btn danger" value="reset" formnovalidate>Reset demo</button>` : ""}
      <button class="btn" value="cancel" formnovalidate>Tutup</button><button class="btn primary" value="add">+ Tambah perangkat</button></div>`;
  const action = await openDialog(html, (_fd, a) => a);
  if (!action) return;
  const [verb, id] = action.split(":");
  if (verb === "add") await deviceFormDialog(null);
  else if (verb === "edit") await deviceFormDialog(app.devices.get(id));
  else if (verb === "del") { await app.store.deleteDevice(id); app.devices.delete(id); render(); }
  else if (verb === "reset") return app.store.reset();
  if (verb !== "cancel") devicesDialog();
}

// ---------- Mulai ----------
document.querySelectorAll(".pi[data-icon]").forEach((el) => (el.innerHTML = svgIcon(el.dataset.icon)));
function setEditing(on) {
  app.editing = on;
  $("#btn-edit").innerHTML = on ? "Selesai" : 'Edit<span class="long"> dashboard</span>';
  $("#palette").classList.toggle("hidden", !on);
  document.body.classList.toggle("is-editing", on);
  renderTabs();
  render();
}
$("#btn-edit").onclick = () => setEditing(!app.editing);
$("#btn-devices").onclick = devicesDialog;
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  $("#btn-theme").innerHTML = svgIcon(t === "dark" ? "whiteBalanceSunny" : "weatherNight");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "dark" ? "#111318" : "#f4f5f7");
}
applyTheme(localStorage.getItem("rumah-theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
$("#btn-theme").onclick = () => {
  const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  localStorage.setItem("rumah-theme", t); applyTheme(t);
};
window.addEventListener("resize", () => app.view === "dash" && render());

async function loadHistory(id) {
  try { app.history.set(id, await app.store.history(id)); } catch {}
}

function showDashboard(id) {
  const dash = app.dashboards.find((d) => d.id === id) || app.dashboards[0];
  if (!dash) return;
  app.dashId = dash.id;
  app.layout = dash.layout || [];
  render();
}

async function loadAll() {
  app.devices.clear();
  for (const d of await app.store.listDevices()) app.devices.set(d.id, d);
  app.dashboards = await app.store.listDashboards();
  app.scenes = await app.store.listScenes();
  app.settings = await app.store.getSettings().catch(() => ({}));
  app.mode = (await app.store.getMode().catch(() => ({ mode: "home" }))).mode;
  await Promise.all([...app.devices.values()].filter((d) => d.kind === "sensor" || d.kind === "dimmer").map((d) => loadHistory(d.id)));
}

async function startApp() {
  await loadAll();
  if (app.store.connectWs) app.store.connectWs();
  route();
}

(async function init() {
  app.store = await createStore();
  const badge = $("#mode-badge");
  badge.textContent = app.store.mode === "demo" ? "MODE DEMO" : "SERVER";
  badge.classList.add(app.store.mode);
  app.store.subscribe(async (ev) => {
    if (ev.type === "device_updated") {
      const d = ev.device;
      app.devices.set(d.id, d);
      const h = app.history.get(d.id) || [];
      h.push({ value: d.state, recorded_at: d.updated_at });
      if (h.length > 200) h.shift();
      app.history.set(d.id, h);
      if (app.view === "dash") refreshDevice(d.id);
      else if (app.view === "hydro") hydroLive(d.id);
    } else if (ev.type === "device_deleted") {
      app.devices.delete(ev.id); if (app.view === "dash") render();
    } else if (ev.type === "dashboard_updated" && !app.editing) {
      const dash = app.dashboards.find((d) => d.id === ev.id);
      if (dash) dash.layout = ev.layout;
      if (ev.id === app.dashId && app.view === "dash") { app.layout = ev.layout; render(); }
    } else if (ev.type === "dashboards_changed") {
      app.dashboards = await app.store.listDashboards(); renderTabs();
    } else if (ev.type === "mode_changed") {
      app.mode = ev.mode; refreshType("mode"); renderDrawer();
    } else if (ev.type === "zigbee_changed") {
      if (app.view === "zigbee") zigbeeRefresh();
    } else if (ev.type === "notification") {
      toast("🔔 " + ev.message, "notify");
    } else if (ev.type === "log") {
      onLogEvent(ev.entry);
    } else if (ev.type === "auth_required") {
      showLogin(ev.code);
    }
  });
  if (app.store.mode === "server") {
    const st = await app.store.authStatus().catch(() => ({ enabled: false }));
    if (st.enabled && (st.setup_required || !st.user)) return showLogin(st.setup_required ? "setup_required" : "login_required");
    app.user = st.user;
  }
  startApp();
})();
