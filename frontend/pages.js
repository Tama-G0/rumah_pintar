// Navigasi, halaman Otomasi, Scene, Energi, Log, Pengaturan, Login, dan PWA.

const PAGE_ICONS = ["home", "sofa", "bed", "silverwareForkKnife", "garage", "shieldHome", "cctv", "lightningBolt", "leaf", "movieOpen", "coffee"];
const SCENE_ICONS = ["home", "weatherNight", "powerSleep", "door", "movieOpen", "coffee", "whiteBalanceSunny", "shieldHome", "lightbulbGroup", "fan"];
const SECTIONS = [
  ["automations", "robot", "Otomasi"],
  ["scenes", "palette", "Scene"],
  ["energy", "lightningBolt", "Energi"],
  ["hydro", "sprout", "Hidroponik"],
  ["zigbee", "zigbee", "Zigbee"],
  ["logs", "history", "Log"],
  ["settings", "cog", "Pengaturan"],
];
const DAY_NAMES = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const fmtNum = (n, d = 1) => Number(n || 0).toLocaleString("id-ID", { maximumFractionDigits: d, minimumFractionDigits: 0 });
const fmtRp = (n) => "Rp " + Math.round(n || 0).toLocaleString("id-ID");
const fmtTime = (iso) => new Date(iso).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const page = () => $("#view-page");

// ---------- Router ----------
function route() {
  const h = location.hash.replace(/^#\/?/, "");
  const [view, id] = h.split("/");
  const isDash = !view || view === "d";
  if (!isDash && app.editing) setEditing(false);
  app.view = isDash ? "dash" : view;
  $("#view-dashboard").classList.toggle("hidden", !isDash);
  page().classList.toggle("hidden", isDash);
  $("#btn-edit").classList.toggle("hidden", !isDash);
  renderTabs();
  if (isDash) return showDashboard(id || app.dashboards[0]?.id);
  const fn = { automations: automationsPage, scenes: scenesPage, energy: energyPage, zigbee: zigbeePage, hydro: hydroPage, logs: logsPage, settings: settingsPage }[view];
  page().innerHTML = "";
  (fn || (() => (location.hash = "#/")))();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", () => app.store && !$("#view-login").classList.contains("shown") && route());

function renderTabs() {
  const nav = $("#tabs");
  if (!nav) return;
  const dashTabs = app.dashboards.map((d) => {
    const active = app.view === "dash" && d.id === app.dashId;
    return `<a class="tab ${active ? "active" : ""}" href="#/d/${encodeURIComponent(d.id)}">${svgIcon(d.icon || "home")}<span>${esc(d.name)}</span>
      ${active && app.editing ? `<button class="tab-edit" data-dash-edit="${esc(d.id)}" title="Ubah halaman">${svgIcon("pencil")}</button>` : ""}</a>`;
  }).join("");
  const add = app.editing ? `<button class="tab add" id="tab-add" title="Tambah halaman">${svgIcon("plus")}</button>` : "";
  // Di halaman selain dashboard, tampilkan judul halaman itu di bar atas.
  const sec = SECTIONS.find(([v]) => v === app.view);
  nav.innerHTML = `<div class="tabs-group">${dashTabs}${add}</div>${sec ? `<div class="tabs-group right"><span class="tab active">${svgIcon(sec[1])}<span>${sec[2]}</span></span></div>` : ""}`;
  $("#tab-add")?.addEventListener("click", () => dashboardDialog());
  nav.querySelectorAll("[data-dash-edit]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); dashboardDialog(b.dataset.dashEdit); }));
  renderDrawer();
}

// ---------- Menu samping (dibuka lewat ikon rumah) ----------
function renderDrawer() {
  const dr = $("#drawer");
  if (!dr) return;
  const item = (href, icon, label, active) => `<a class="drawer-item ${active ? "active" : ""}" href="${href}">${svgIcon(icon)}<span>${esc(label)}</span></a>`;
  dr.innerHTML = `<div class="drawer-head"><div class="m-shape active" style="--rgb:${COLORS["light-blue"]}">${svgIcon("home")}</div>
      <div class="m-info"><div class="m-primary">Rumah Pintar</div><div class="m-secondary">${app.store?.mode === "demo" ? "Mode demo" : app.user ? "Masuk sebagai " + esc(app.user) : "Server"}</div></div>
      <button class="tool" id="drawer-close" title="Tutup">${svgIcon("close")}</button></div>
    <div class="drawer-label">Mode rumah</div>
    <div class="drawer-modes">${Object.entries(HOME_MODES).map(([k, [l, icon, color]]) => `<button class="mode-btn small ${k === app.mode ? "active" : ""}" data-drawer-mode="${k}" style="--rgb:${COLORS[color]}" title="${l}">${svgIcon(icon)}<span>${l}</span></button>`).join("")}</div>
    <div class="drawer-label">Dashboard</div>
    ${app.dashboards.map((d) => item("#/d/" + encodeURIComponent(d.id), d.icon || "home", d.name, app.view === "dash" && d.id === app.dashId)).join("")}
    <div class="drawer-label">Menu</div>
    ${SECTIONS.map(([v, icon, label]) => item("#/" + v, icon, label, app.view === v)).join("")}
    <div class="drawer-label">Lainnya</div>
    <button class="drawer-item" id="drawer-devices">${svgIcon("devices")}<span>Perangkat</span></button>`;
  $("#drawer-close").onclick = closeDrawer;
  $("#drawer-devices").onclick = () => { closeDrawer(); devicesDialog(); };
  dr.querySelectorAll("a").forEach((a) => a.addEventListener("click", closeDrawer));
  dr.querySelectorAll("[data-drawer-mode]").forEach((b) => (b.onclick = async () => {
    try { await app.store.setMode(b.dataset.drawerMode); app.mode = b.dataset.drawerMode; renderDrawer(); refreshType("mode"); toast("Mode rumah: " + HOME_MODES[app.mode][0]); }
    catch (err) { alertMsg(err.message); }
  }));
}
function openDrawer() {
  renderDrawer();
  document.body.classList.add("drawer-open");
  $("#drawer").setAttribute("aria-hidden", "false");
}
function closeDrawer() {
  document.body.classList.remove("drawer-open");
  $("#drawer").setAttribute("aria-hidden", "true");
}
$("#btn-menu").addEventListener("click", () => (document.body.classList.contains("drawer-open") ? closeDrawer() : openDrawer()));
$("#drawer-backdrop").addEventListener("click", closeDrawer);
document.addEventListener("keydown", (e) => e.key === "Escape" && closeDrawer());
// Geser ke kiri untuk menutup menu di HP.
(() => {
  let x0 = null;
  const dr = $("#drawer");
  dr.addEventListener("touchstart", (e) => (x0 = e.touches[0].clientX), { passive: true });
  dr.addEventListener("touchend", (e) => { if (x0 !== null && x0 - e.changedTouches[0].clientX > 60) closeDrawer(); x0 = null; });
})();

async function dashboardDialog(id) {
  const d = app.dashboards.find((x) => x.id === id) || { name: "", icon: "home" };
  const res = await openDialog(`<h2>${id ? "Ubah" : "Tambah"} halaman</h2>
    <label>Nama halaman</label><input name="name" required value="${esc(d.name)}" placeholder="misal: Kamar, Dapur, Keamanan" />
    <label>Ikon</label><div class="icon-pick">${PAGE_ICONS.map((i) => `<label><input type="radio" name="icon" value="${i}" ${i === d.icon ? "checked" : ""}/>${svgIcon(i)}</label>`).join("")}</div>
    <div class="footer">${id ? `<button class="btn danger" value="delete" formnovalidate>Hapus halaman</button>` : ""}
      <button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn primary" value="ok">Simpan</button></div>`,
    (fd, action) => ({ action, name: fd.get("name"), icon: fd.get("icon") || "home" }));
  if (!res) return;
  try {
    if (res.action === "delete") {
      await app.store.deleteDashboard(id);
      app.dashboards = await app.store.listDashboards();
      location.hash = "#/d/" + app.dashboards[0].id;
    } else if (id) {
      Object.assign(d, await app.store.updateDashboard(id, { name: res.name, icon: res.icon }));
    } else {
      const nd = await app.store.createDashboard({ name: res.name, icon: res.icon });
      app.dashboards = await app.store.listDashboards();
      location.hash = "#/d/" + nd.id;
    }
    renderTabs();
  } catch (e) { alertMsg(e.message); }
}

// ---------- Editor aksi (dipakai otomasi dan scene) ----------
function controllable() { return [...app.devices.values()].filter((d) => d.kind === "switch" || d.kind === "dimmer"); }
function cameras() { return [...app.devices.values()].filter((d) => d.kind === "camera"); }
const opt = (v, label, sel) => `<option value="${esc(v)}" ${String(v) === String(sel) ? "selected" : ""}>${esc(label)}</option>`;

function actionRowHtml(a = { type: "command" }) {
  const t = a.type;
  let fields = "";
  if (t === "command") {
    const mode = a.command?.level != null ? "level" : a.command?.on === false ? "off" : "on";
    fields = `<select data-f="device_id">${controllable().map((d) => opt(d.id, d.name, a.device_id)).join("")}</select>
      <select data-f="mode">${opt("on", "Nyalakan", mode)}${opt("off", "Matikan", mode)}${opt("level", "Atur level %", mode)}</select>
      <input data-f="level" type="number" min="0" max="100" value="${a.command?.level ?? 50}" class="${mode === "level" ? "" : "hidden"}" />`;
  } else if (t === "scene") {
    fields = `<select data-f="scene_id">${app.scenes.map((s) => opt(s.id, s.name, a.scene_id)).join("")}</select>`;
  } else if (t === "notify") {
    fields = `<input data-f="message" value="${esc(a.message || "")}" placeholder="Pesan, boleh pakai {{device}} dan {{value}}" />
      <select data-f="camera_id">${opt("", "Tanpa foto CCTV", a.camera_id)}${cameras().map((c) => opt(c.id, "Foto dari " + c.name, a.camera_id)).join("")}</select>`;
  } else if (t === "mode") {
    fields = `<select data-f="mode_value">${Object.entries(HOME_MODES).map(([k, [l]]) => opt(k, l, a.mode)).join("")}</select>`;
  } else if (t === "delay") {
    fields = `<input data-f="seconds" type="number" min="1" max="3600" value="${a.seconds ?? 10}" /><span class="hint">detik</span>`;
  }
  return `<div class="action-row">
    <select data-f="type">${opt("command", "Perangkat", t)}${opt("scene", "Jalankan scene", t)}${opt("notify", "Kirim notifikasi", t)}${opt("mode", "Ubah mode rumah", t)}${opt("delay", "Tunggu", t)}</select>
    ${fields}<button type="button" class="tool" data-remove title="Hapus aksi">${svgIcon("close")}</button></div>`;
}

function mountActionEditor(box, actions) {
  box.innerHTML = `<div class="action-list">${(actions.length ? actions : [{ type: "command" }]).map(actionRowHtml).join("")}</div>
    <button type="button" class="btn small" data-add-action>${"+ Tambah aksi"}</button>`;
  box.addEventListener("change", (e) => {
    const row = e.target.closest(".action-row");
    if (!row) return;
    if (e.target.dataset.f === "type") row.outerHTML = actionRowHtml({ type: e.target.value });
    else if (e.target.dataset.f === "mode") row.querySelector('[data-f="level"]').classList.toggle("hidden", e.target.value !== "level");
  });
  box.addEventListener("click", (e) => {
    if (e.target.closest("[data-remove]")) e.target.closest(".action-row").remove();
    if (e.target.closest("[data-add-action]")) box.querySelector(".action-list").insertAdjacentHTML("beforeend", actionRowHtml());
  });
}

function collectActions(box) {
  return [...box.querySelectorAll(".action-row")].map((row) => {
    const f = (k) => row.querySelector(`[data-f="${k}"]`)?.value;
    const type = f("type");
    if (type === "command") {
      const mode = f("mode");
      const command = mode === "level" ? { level: Number(f("level")) } : { on: mode === "on" };
      return { type, device_id: f("device_id"), command };
    }
    if (type === "scene") return { type, scene_id: f("scene_id") };
    if (type === "notify") return { type, message: f("message"), camera_id: f("camera_id") || null };
    if (type === "mode") return { type, mode: f("mode_value") };
    return { type, seconds: Number(f("seconds")) };
  }).filter((a) => (a.type !== "command" || a.device_id) && (a.type !== "scene" || a.scene_id));
}

function describeAction(a) {
  const dn = (id) => app.devices.get(id)?.name || "perangkat terhapus";
  if (a.type === "command") return a.command?.level != null ? `${dn(a.device_id)} ${a.command.level}%` : `${a.command?.on ? "Nyalakan" : "Matikan"} ${dn(a.device_id)}`;
  if (a.type === "scene") return `Scene ${app.scenes.find((s) => s.id === a.scene_id)?.name || "?"}`;
  if (a.type === "notify") return `Notifikasi "${a.message}"${a.camera_id ? " + foto" : ""}`;
  if (a.type === "delay") return `Tunggu ${a.seconds} dtk`;
  if (a.type === "mode") return `Mode ${HOME_MODES[a.mode]?.[0] || a.mode}`;
  return a.type;
}

// ---------- Editor kondisi ----------
function condRowHtml(c = { type: "time_range" }) {
  const t = c.type;
  let fields = "";
  if (t === "time_range") {
    fields = `<span class="hint">dari</span><input type="time" data-f="from" value="${esc(c.from || "22:00")}" /><span class="hint">sampai</span><input type="time" data-f="to" value="${esc(c.to || "05:00")}" />`;
  } else if (t === "mode") {
    fields = `<select data-f="mode">${Object.entries(HOME_MODES).map(([k, [l]]) => opt(k, l, c.mode)).join("")}</select>`;
  } else if (t === "state") {
    const devs = [...app.devices.values()].filter((d) => d.kind !== "camera");
    const d = app.devices.get(c.device_id) || devs[0];
    const isOnOff = d && d.kind !== "sensor";
    fields = `<select data-f="device_id">${devs.map((x) => opt(x.id, x.name, d?.id)).join("")}</select>` +
      (isOnOff ? `<select data-f="onoff">${opt("true", "sedang nyala", String(c.value))}${opt("false", "sedang mati", String(c.value))}</select>`
        : `<select data-f="op">${OPS.map(([o, l]) => opt(o, l, c.op)).join("")}</select><input type="number" step="any" data-f="value" value="${esc(typeof c.value === "number" ? c.value : 30)}" />`);
  }
  return `<div class="action-row cond-row">
    <select data-f="type">${opt("time_range", "Rentang jam", t)}${opt("mode", "Mode rumah", t)}${opt("state", "Status perangkat", t)}</select>
    ${fields}<button type="button" class="tool" data-remove title="Hapus kondisi">${svgIcon("close")}</button></div>`;
}
function mountConditionEditor(box, conds) {
  box.innerHTML = `<div class="action-list">${conds.map(condRowHtml).join("")}</div><button type="button" class="btn small" data-add-cond>+ Tambah kondisi</button>`;
  box.addEventListener("change", (e) => {
    const row = e.target.closest(".cond-row");
    if (!row) return;
    if (e.target.dataset.f === "type") row.outerHTML = condRowHtml({ type: e.target.value });
    else if (e.target.dataset.f === "device_id") row.outerHTML = condRowHtml({ type: "state", device_id: e.target.value });
  });
  box.addEventListener("click", (e) => {
    if (e.target.closest("[data-remove]")) e.target.closest(".cond-row").remove();
    if (e.target.closest("[data-add-cond]")) box.querySelector(".action-list").insertAdjacentHTML("beforeend", condRowHtml());
  });
}
function collectConditions(box) {
  return [...box.querySelectorAll(".cond-row")].map((row) => {
    const f = (k) => row.querySelector(`[data-f="${k}"]`)?.value;
    const type = f("type");
    if (type === "time_range") return { type, from: f("from"), to: f("to") };
    if (type === "mode") return { type, mode: f("mode") };
    if (f("onoff") != null) return { type, device_id: f("device_id"), field: "on", op: "==", value: f("onoff") === "true" };
    return { type, device_id: f("device_id"), field: "value", op: f("op"), value: Number(f("value")) };
  });
}

// ---------- Otomasi ----------
const FIELD_LABEL = { value: "Nilai", on: "Nyala/Mati", level: "Level %" };
const OPS = [[">", "lebih dari"], [">=", "minimal"], ["<", "kurang dari"], ["<=", "maksimal"], ["==", "sama dengan"], ["!=", "tidak sama dengan"]];

const offTxt = (o) => (!Number(o) ? "" : Number(o) > 0 ? ` +${o} mnt` : ` ${o} mnt`);
function describeConditions(list) {
  if (!list?.length) return "";
  return " · hanya jika " + list.map((c) => {
    if (c.type === "time_range") return `jam ${c.from}–${c.to}`;
    if (c.type === "mode") return `mode ${HOME_MODES[c.mode]?.[0] || c.mode}`;
    if (c.type === "state") {
      const d = app.devices.get(c.device_id);
      if (c.field === "on") return `${d?.name || "?"} ${c.value ? "nyala" : "mati"}`;
      return `${d?.name || "?"} ${OPS.find((o) => o[0] === c.op)?.[1] || c.op} ${c.value}`;
    }
    return c.type;
  }).join(", ");
}
function describeTrigger(t) {
  if (t.type === "sun") return `Saat ${t.event === "sunrise" ? "matahari terbit" : "matahari terbenam"}${offTxt(t.offset)}`;
  if (t.type === "prayer") return `Saat ${t.prayer === "any" ? "setiap waktu sholat" : "waktu " + PRAYER_NAMES[t.prayer]}${offTxt(t.offset)}`;
  if (t.type === "mode") return `Saat mode rumah menjadi ${HOME_MODES[t.mode]?.[0] || t.mode}`;
  if (t.type === "time") {
    const days = t.days?.length ? t.days.map((d) => DAY_NAMES[d]).join(", ") : "setiap hari";
    return `Jam ${t.at}, ${days}`;
  }
  const d = app.devices.get(t.device_id);
  const val = t.field === "on" ? (t.value === true || t.value === "true" ? "nyala" : "mati") : `${t.value}${d?.state?.unit ? " " + d.state.unit : ""}`;
  const op = OPS.find((o) => o[0] === t.op)?.[1] || t.op;
  return `Jika ${d?.name || "perangkat terhapus"} ${t.field === "on" ? "menjadi" : op} ${val}`;
}

async function automationsPage() {
  const list = await app.store.listAutomations();
  page().innerHTML = `<div class="page-head"><div><h1>Otomasi</h1><p class="hint">Aturan "jika ... maka ..." yang berjalan otomatis.</p></div>
    <button class="btn primary" id="auto-new">${"+ Otomasi baru"}</button></div>
    <div class="list">${list.map((a) => `<div class="row-card" data-id="${a.id}">
      <div class="m-state"><div class="m-shape ${a.enabled ? "active" : ""}" style="--rgb:${COLORS.purple}">${svgIcon({ time: "clockOutline", sun: a.trigger.event === "sunrise" ? "weatherSunsetUp" : "weatherSunsetDown", prayer: "mosque", mode: "homeAccount" }[a.trigger.type] || "robot")}</div>
        <div class="m-info"><div class="m-primary">${esc(a.name)}</div>
        <div class="m-secondary wrap">${esc(describeTrigger(a.trigger))}${esc(describeConditions(a.conditions))} → ${esc(a.actions.map(describeAction).join(", "))}</div>
        <div class="m-secondary">${a.last_run ? "Terakhir jalan " + fmtTime(a.last_run) : "Belum pernah jalan"}</div></div></div>
      <div class="row-actions">
        <button class="tgl ${a.enabled ? "on" : ""}" data-toggle title="Aktif/nonaktif"></button>
        <button class="btn small" data-run>${svgIcon("play")} Uji</button>
        <button class="btn small" data-edit>Ubah</button>
        <button class="btn small danger" data-del>Hapus</button></div></div>`).join("") || `<div class="empty-card">Belum ada otomasi. Contoh: nyalakan kipas jika suhu di atas 30 °C.</div>`}</div>`;
  $("#auto-new").onclick = () => automationDialog();
  page().querySelectorAll(".row-card").forEach((row) => {
    const a = list.find((x) => x.id === row.dataset.id);
    row.querySelector("[data-toggle]").onclick = async () => { await app.store.saveAutomation({ ...a, enabled: !a.enabled }); automationsPage(); };
    row.querySelector("[data-run]").onclick = async () => { try { await app.store.runAutomation(a.id); toast(`Otomasi "${a.name}" diuji`); } catch (e) { alertMsg(e.message); } };
    row.querySelector("[data-edit]").onclick = () => automationDialog(a);
    row.querySelector("[data-del]").onclick = async () => { await app.store.deleteAutomation(a.id); automationsPage(); };
  });
}

async function automationDialog(a) {
  a = a ? structuredClone(a) : { name: "", enabled: true, trigger: { type: "state", field: "value", op: ">", value: 30 }, conditions: [], actions: [] };
  a.conditions ||= [];
  const t = a.trigger;
  const devs = [...app.devices.values()].filter((d) => d.kind !== "camera");
  const p = openDialog(`<h2>${a.id ? "Ubah" : "Buat"} otomasi</h2>
    <label>Nama</label><input name="name" required value="${esc(a.name)}" placeholder="misal: Kipas menyala saat panas" />
    <h3>Jika</h3>
    <select name="ttype">${opt("state", "Status perangkat berubah", t.type)}${opt("time", "Jam tertentu", t.type)}${opt("sun", "Matahari terbit / terbenam", t.type)}${opt("prayer", "Waktu sholat", t.type)}${opt("mode", "Mode rumah berubah", t.type)}</select>
    <div id="trig"></div>
    <h3>Hanya jika (opsional)</h3>
    <div id="conds"></div>
    <h3>Maka</h3>
    <div id="acts"></div>
    <label class="check"><input type="checkbox" name="enabled" ${a.enabled ? "checked" : ""}/> Aktif</label>
    <div class="footer"><button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn primary" value="ok">Simpan</button></div>`,
    async (fd) => {
      const ttype = fd.get("ttype");
      let trigger;
      if (ttype === "time") {
        const days = fd.getAll("days").map(Number);
        trigger = { type: "time", at: fd.get("at"), days: days.length === 7 ? [] : days };
        if (!trigger.at) throw new Error("isi jamnya");
      } else if (ttype === "sun") {
        trigger = { type: "sun", event: fd.get("event"), offset: Number(fd.get("offset")) || 0 };
      } else if (ttype === "prayer") {
        trigger = { type: "prayer", prayer: fd.get("prayer"), offset: Number(fd.get("offset")) || 0 };
      } else if (ttype === "mode") {
        trigger = { type: "mode", mode: fd.get("tmode") };
      } else {
        const field = fd.get("field");
        let value = fd.get("value");
        if (field === "on") value = value === "true";
        else value = Number(value);
        trigger = { type: "state", device_id: fd.get("device_id"), field, op: field === "on" ? "==" : fd.get("op"), value };
      }
      const saved = await app.store.saveAutomation({ ...a, name: fd.get("name"), enabled: fd.get("enabled") === "on", trigger, conditions: collectConditions($("#conds", dform)), actions: collectActions($("#acts", dform)) });
      return saved;
    });
  const renderTrig = () => {
    const type = dform.ttype.value;
    const tt = todayTimes();
    const offsetField = `<div><label>Geser (menit, minus = sebelum)</label><input type="number" name="offset" value="${Number(t.offset) || 0}" /></div>`;
    if (type === "sun") {
      $("#trig", dform).innerHTML = `<div class="row"><div><label>Kejadian</label><select name="event">${opt("sunset", `Matahari terbenam (hari ini ${SOLAR.hm(tt.sunset)})`, t.event)}${opt("sunrise", `Matahari terbit (hari ini ${SOLAR.hm(tt.sunrise)})`, t.event)}</select></div>${offsetField}</div>`;
      return;
    }
    if (type === "prayer") {
      const opts = ["fajr", "dhuhr", "asr", "maghrib", "isha"].map((k) => opt(k, `${PRAYER_NAMES[k]} (hari ini ${SOLAR.hm(tt[k])})`, t.prayer || "maghrib")).join("");
      $("#trig", dform).innerHTML = `<div class="row"><div><label>Waktu sholat</label><select name="prayer">${opts}${opt("any", "Setiap waktu sholat", t.prayer)}</select></div>${offsetField}</div>
        <p class="note">Lokasi diatur di Pengaturan → Lokasi rumah (sekarang: ${esc(homeLocation().city || "")}).</p>`;
      return;
    }
    if (type === "mode") {
      $("#trig", dform).innerHTML = `<label>Saat mode menjadi</label><select name="tmode">${Object.entries(HOME_MODES).map(([k, [l]]) => opt(k, l, t.mode)).join("")}</select>`;
      return;
    }
    if (type === "time") {
      const days = t.days?.length ? t.days : [0, 1, 2, 3, 4, 5, 6];
      $("#trig", dform).innerHTML = `<div class="row"><div><label>Jam</label><input type="time" name="at" value="${esc(t.at || "18:00")}" /></div></div>
        <label>Hari</label><div class="days">${DAY_NAMES.map((n, i) => `<label><input type="checkbox" name="days" value="${i}" ${days.includes(i) ? "checked" : ""}/>${n}</label>`).join("")}</div>`;
      return;
    }
    const sel = dform.device_id?.value || t.device_id || devs[0]?.id;
    const d = app.devices.get(sel);
    const fields = d?.kind === "sensor" ? ["value"] : d?.kind === "dimmer" ? ["level", "on"] : ["on"];
    const field = fields.includes(dform.field?.value) ? dform.field.value : fields.includes(t.field) ? t.field : fields[0];
    $("#trig", dform).innerHTML = `<div class="row"><div><label>Perangkat</label><select name="device_id">${devs.map((x) => opt(x.id, x.name, sel)).join("")}</select></div>
      <div><label>Data</label><select name="field">${fields.map((f) => opt(f, FIELD_LABEL[f], field)).join("")}</select></div></div>
      ${field === "on" ? `<label>Menjadi</label><select name="value">${opt("true", "Nyala", String(t.value))}${opt("false", "Mati", String(t.value))}</select>`
        : `<div class="row"><div><label>Kondisi</label><select name="op">${OPS.map(([o, l]) => opt(o, l, t.op)).join("")}</select></div>
           <div><label>Nilai${d?.state?.unit ? " (" + esc(d.state.unit) + ")" : ""}</label><input type="number" step="any" name="value" value="${esc(typeof t.value === "number" ? t.value : 30)}" /></div></div>`}`;
    dform.device_id.onchange = dform.field.onchange = renderTrig;
  };
  dform.ttype.onchange = renderTrig;
  renderTrig();
  mountActionEditor($("#acts", dform), a.actions);
  mountConditionEditor($("#conds", dform), a.conditions);
  if (await p) automationsPage();
}

// ---------- Scene ----------
async function scenesPage() {
  app.scenes = await app.store.listScenes();
  page().innerHTML = `<div class="page-head"><div><h1>Scene</h1><p class="hint">Kumpulan aksi yang dijalankan sekali ketuk. Tambahkan kartu Scene ke dashboard lewat mode edit.</p></div>
    <button class="btn primary" id="scene-new">${"+ Scene baru"}</button></div>
    <div class="scene-grid">${app.scenes.map((s) => `<div class="row-card scene-card" data-id="${s.id}">
      <div class="m-state" data-run><div class="m-shape active" style="--rgb:${COLORS[s.color] || COLORS.blue}">${svgIcon(s.icon || "home")}</div>
        <div class="m-info"><div class="m-primary">${esc(s.name)}</div><div class="m-secondary wrap">${esc(s.actions.map(describeAction).join(", ") || "Tanpa aksi")}</div></div></div>
      <div class="row-actions"><button class="btn small primary" data-run>${svgIcon("play")} Jalankan</button><button class="btn small" data-edit>Ubah</button><button class="btn small danger" data-del>Hapus</button></div>
    </div>`).join("") || `<div class="empty-card">Belum ada scene. Contoh: "Tidur" untuk mematikan semua lampu.</div>`}</div>`;
  $("#scene-new").onclick = () => sceneDialog();
  page().querySelectorAll(".scene-card").forEach((row) => {
    const s = app.scenes.find((x) => x.id === row.dataset.id);
    row.querySelectorAll("[data-run]").forEach((b) => (b.onclick = async () => { try { await app.store.runScene(s.id); toast(`Scene "${s.name}" dijalankan`); } catch (e) { alertMsg(e.message); } }));
    row.querySelector("[data-edit]").onclick = () => sceneDialog(s);
    row.querySelector("[data-del]").onclick = async () => { await app.store.deleteScene(s.id); scenesPage(); };
  });
}

async function sceneDialog(s) {
  s = s ? structuredClone(s) : { name: "", icon: "home", color: "blue", actions: [] };
  const p = openDialog(`<h2>${s.id ? "Ubah" : "Buat"} scene</h2>
    <label>Nama</label><input name="name" required value="${esc(s.name)}" placeholder="misal: Tidur, Pergi, Nonton" />
    <label>Ikon</label><div class="icon-pick">${SCENE_ICONS.map((i) => `<label><input type="radio" name="icon" value="${i}" ${i === s.icon ? "checked" : ""}/>${svgIcon(i)}</label>`).join("")}</div>
    <label>Warna</label><select name="color">${Object.keys(COLORS).map((c) => opt(c, c, s.color)).join("")}</select>
    <h3>Aksi</h3><div id="acts"></div>
    <div class="footer"><button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn primary" value="ok">Simpan</button></div>`,
    (fd) => app.store.saveScene({ ...s, name: fd.get("name"), icon: fd.get("icon") || "home", color: fd.get("color"), actions: collectActions($("#acts", dform)) }));
  mountActionEditor($("#acts", dform), s.actions);
  if (await p) { app.scenes = await app.store.listScenes(); scenesPage(); }
}

// ---------- Energi ----------
async function energyPage() {
  const sensors = [...app.devices.values()].filter((d) => d.kind === "sensor" && ["w", "kwh"].includes((d.config?.unit || "").toLowerCase()));
  if (!sensors.length) {
    page().innerHTML = `<div class="page-head"><div><h1>Energi</h1></div></div><div class="empty-card">Belum ada sensor listrik. Tambahkan perangkat jenis <b>sensor</b> dengan satuan <b>W</b> (daya) atau <b>kWh</b> (meter kumulatif), misalnya dari smart plug Tasmota atau PZEM-004T di ESP32.</div>`;
    return;
  }
  const sel = app.energyDevice && sensors.some((s) => s.id === app.energyDevice) ? app.energyDevice : sensors[0].id;
  const days = app.energyDays || 30;
  page().innerHTML = `<div class="page-head"><div><h1>Energi</h1><p class="hint">Pemakaian listrik per hari dan perkiraan biaya.</p></div>
    <div class="row-actions"><select id="en-dev">${sensors.map((s) => opt(s.id, s.name, sel)).join("")}</select>
    <select id="en-days">${[7, 30, 90].map((d) => opt(d, d + " hari", days)).join("")}</select></div></div>
    <div id="en-bill" class="card-static bill"><span class="hint">Memuat…</span></div><div id="en-body" class="hint">Memuat…</div>`;
  renderBill(sensors);
  $("#en-dev").onchange = (e) => { app.energyDevice = e.target.value; energyPage(); };
  $("#en-days").onchange = (e) => { app.energyDays = Number(e.target.value); energyPage(); };
  let r;
  try { r = await app.store.energy(sel, days); } catch (e) { $("#en-body").textContent = e.message; return; }
  const n = r.days.length || 1;
  const avg = r.total_kwh / n;
  const tile = (icon, color, label, value) => `<div class="card-static"><div class="m-state"><div class="m-shape active" style="--rgb:${COLORS[color]}">${svgIcon(icon)}</div>
    <div class="m-info"><div class="m-secondary">${label}</div><div class="m-primary big">${value}</div></div></div></div>`;
  const max = Math.max(...r.days.map((d) => d.kwh), 0.001);
  const bars = r.days.map((d, i) => `<div class="bar" style="--h:${(d.kwh / max) * 100}%" data-i="${i}"><i></i></div>`).join("");
  $("#en-body").className = "";
  $("#en-body").innerHTML = `${r.simulated ? `<p class="note-box">Mode demo: angka energi ini simulasi. Di PC, angka dihitung dari data sensor yang tersimpan di PostgreSQL.</p>` : ""}
    <div class="tiles">${tile("lightningBolt", "amber", `Total ${n} hari`, fmtNum(r.total_kwh, 2) + " kWh")}
      ${tile("cash", "green", "Perkiraan biaya", fmtRp(r.total_cost))}
      ${tile("chartLine", "blue", "Rata-rata per hari", fmtNum(avg, 2) + " kWh")}
      ${tile("calendar", "purple", "Perkiraan sebulan", fmtRp(avg * 30 * r.tariff))}</div>
    <div class="card-static chart-card"><div class="m-secondary">kWh per hari · tarif ${fmtRp(r.tariff)}/kWh (ubah di Pengaturan)</div>
      <div class="bars">${bars}</div><div class="bar-tip hidden"></div>
      <div class="bar-axis"><span>${r.days[0]?.day || ""}</span><span>${r.days[r.days.length - 1]?.day || ""}</span></div></div>`;
  const tip = $(".bar-tip");
  const barsEl = $(".bars");
  const show = (e) => {
    const b = e.target.closest(".bar");
    if (!b) return;
    const d = r.days[Number(b.dataset.i)];
    tip.innerHTML = `<b>${fmtNum(d.kwh, 2)} kWh</b><span>${fmtRp(d.cost)} · ${new Date(d.day).toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short" })}</span>`;
    tip.classList.remove("hidden");
    const br = b.getBoundingClientRect(), cr = barsEl.parentElement.getBoundingClientRect();
    tip.style.left = Math.max(0, Math.min(cr.width - tip.offsetWidth, br.left - cr.left + br.width / 2 - tip.offsetWidth / 2)) + "px";
    barsEl.querySelectorAll(".bar.sel").forEach((x) => x.classList.remove("sel")); b.classList.add("sel");
  };
  barsEl.addEventListener("pointermove", show);
  barsEl.addEventListener("pointerdown", show);
}

// Panel tagihan: batas biaya bulanan (pascabayar) atau sisa token (prabayar).
async function renderBill(sensors) {
  const box = $("#en-bill");
  let s;
  try { s = await app.store.energySummary(); } catch (e) { box.innerHTML = `<span class="hint">${esc(e.message)}</span>`; return; }
  if (!box.isConnected) return;
  const c = s.config, pre = c.plan === "prepaid";
  const bar = (pct, cls = "") => `<div class="meter ${cls}"><i style="width:${Math.min(100, Math.max(0, pct || 0))}%"></i></div>`;
  let main;
  if (pre) {
    const p = s.prepaid;
    if (!p) {
      main = `<div class="bill-main"><div class="m-secondary">Sisa token</div><div class="m-primary big">Belum diatur</div>
        <p class="hint">Lihat angka sisa kWh di meteran PLN, lalu tekan <b>Samakan dengan meteran</b>. Setelah itu sisa token dihitung otomatis dari sensor.</p></div>`;
    } else {
      const rem = p.remaining_kwh, low = Number(c.low_kwh) || 0;
      const pct = p.balance_kwh > 0 ? (rem / p.balance_kwh) * 100 : 0;
      main = `<div class="bill-main"><div class="m-secondary">Sisa token (perkiraan)</div>
        <div class="m-primary big ${rem <= low ? "danger" : ""}">${fmtNum(Math.max(0, rem), 1)} kWh <small>≈ ${fmtRp(p.remaining_rp)}</small></div>
        ${bar(pct, rem <= low ? "danger" : "")}
        <div class="m-secondary">${p.days_left != null ? `Cukup untuk sekitar <b>${fmtNum(p.days_left, 0)} hari</b> lagi · ` : ""}terpakai ${fmtNum(p.used_kwh, 2)} kWh sejak ${fmtTime(p.at)} · peringatan di bawah ${fmtNum(low, 0)} kWh</div></div>`;
    }
    main += `<div class="footer"><button class="btn" id="tok-cal">${svgIcon("counter")} Samakan dengan meteran</button><button class="btn primary" id="tok-add">${svgIcon("plus")} Isi token</button></div>`;
  } else {
    const m = s.month;
    if (!m) main = `<span class="hint">Belum ada sensor listrik.</span>`;
    else {
      const over = m.pct != null && m.pct >= 100, warn = m.pct != null && m.pct >= (Number(c.warn_pct) || 80);
      main = `<div class="bill-main"><div class="m-secondary">Biaya bulan ini</div>
        <div class="m-primary big ${over ? "danger" : ""}">${fmtRp(m.cost)} ${m.budget > 0 ? `<small>dari batas ${fmtRp(m.budget)}</small>` : ""}</div>
        ${m.budget > 0 ? bar(m.pct, over ? "danger" : warn ? "warn" : "") : ""}
        <div class="m-secondary">${fmtNum(m.kwh, 1)} kWh · perkiraan akhir bulan <b>${fmtRp(m.projected_cost)}</b>${m.projected_pct != null ? ` (${fmtNum(m.projected_pct, 0)}% dari batas)` : ""}
          ${m.budget > 0 ? ` · peringatan di ${fmtNum(c.warn_pct, 0)}% dan 100%` : " · atur batas biaya di bawah"}</div></div>`;
    }
  }
  const meters = sensors.map((d) => opt(d.id, d.name, s.meter?.id)).join("");
  box.innerHTML = `<div class="bill-head"><h2>${svgIcon(pre ? "ticketConfirmation" : "cash")} ${pre ? "Token listrik (prabayar)" : "Batas biaya bulanan (pascabayar)"}</h2>
      ${s.meter ? `<span class="m-secondary">dari ${esc(s.meter.name)}</span>` : ""}</div>
    ${s.simulated ? `<p class="note-box">Mode demo: pemakaian disimulasikan.</p>` : ""}
    ${main}
    <details class="dlg-more"><summary>${svgIcon("cog")} Atur</summary><form id="bill-form" class="settings">
      <div class="seg"><label><input type="radio" name="plan" value="postpaid" ${!pre ? "checked" : ""}/> Pascabayar (tagihan bulanan)</label>
        <label><input type="radio" name="plan" value="prepaid" ${pre ? "checked" : ""}/> Prabayar (token)</label></div>
      <label>Sensor yang dipakai</label><select name="meter_id">${meters}</select>
      <div class="row2"><div class="only-post"><label>Batas biaya per bulan (Rp)</label><input name="budget" type="number" min="0" step="1000" value="${Number(c.budget) || ""}" placeholder="misal 300000" /></div>
        <div class="only-post"><label>Peringatan pertama di (%)</label><input name="warn_pct" type="number" min="1" max="100" value="${c.warn_pct}" /></div>
        <div class="only-pre"><label>Peringatan jika token di bawah (kWh)</label><input name="low_kwh" type="number" min="0" step="1" value="${c.low_kwh}" /></div></div>
      <p class="hint">Sensor kWh (misal PZEM-004T, nilai <i>energy</i>) paling akurat. Sensor W juga bisa, pemakaiannya dihitung dari daya × waktu.</p>
      <div class="footer"><button class="btn primary">Simpan</button></div></form></details>`;
  const form = $("#bill-form");
  const syncPlan = () => form.classList.toggle("pre", form.plan.value === "prepaid");
  syncPlan();
  form.onchange = syncPlan;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const patch = { plan: f.get("plan"), meter_id: f.get("meter_id"), warn_pct: Number(f.get("warn_pct")) || 80, low_kwh: Number(f.get("low_kwh")) || 0, budget: Number(f.get("budget")) || 0 };
    try { await app.store.saveEnergyConfig(patch); toast("Pengaturan energi disimpan"); renderBill(sensors); } catch (err) { alertMsg(err.message); }
  };
  $("#tok-add")?.addEventListener("click", async () => {
    const r = await openDialog(`<h2>Isi token listrik</h2>
      <p class="hint">Masukkan jumlah <b>kWh yang tertera di struk</b> (paling akurat, karena sudah dipotong pajak dan biaya admin). Kalau tidak ada, isi nominal Rupiah dan kWh diperkirakan dari tarif ${fmtRp(s.tariff)}/kWh.</p>
      <div class="row2"><div><label>kWh di struk</label><input name="kwh" type="number" min="0" step="0.01" placeholder="misal 66,7" autofocus /></div>
        <div><label>atau nominal (Rp)</label><input name="rupiah" type="number" min="0" step="1000" placeholder="misal 100000" /></div></div>
      <p class="hint">Jumlah ini <b>ditambahkan</b> ke sisa saldo sekarang (${fmtNum(Math.max(0, s.prepaid?.remaining_kwh ?? 0), 1)} kWh).</p>
      <div class="footer"><button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn primary" value="ok">Tambahkan</button></div>`,
      (fd) => app.store.topupToken({ kwh: Number(fd.get("kwh")) || undefined, rupiah: Number(fd.get("rupiah")) || undefined }));
    if (r) { toast(`Token ditambahkan, saldo ${fmtNum(r.prepaid?.remaining_kwh, 1)} kWh`); renderBill(sensors); }
  });
  $("#tok-cal")?.addEventListener("click", async () => {
    const r = await openDialog(`<h2>Samakan dengan meteran</h2>
      <p class="hint">Lihat angka sisa kWh di layar meteran PLN Anda, lalu ketik di bawah. Saldo di aplikasi akan diganti dengan angka ini.</p>
      <label>Sisa kWh di meteran</label><input name="kwh" type="number" min="0" step="0.01" required autofocus value="${s.prepaid ? Math.max(0, s.prepaid.remaining_kwh).toFixed(1) : ""}" />
      <div class="footer"><button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn primary" value="ok">Simpan</button></div>`,
      (fd) => app.store.calibrateToken(Number(fd.get("kwh"))));
    if (r) { toast("Saldo token disamakan dengan meteran"); renderBill(sensors); }
  });
}

// ---------- Zigbee ----------
const ZB_BINARY = { contact: ["door", "Pintu"], occupancy: ["motion", "Gerak"], presence: ["motion", "Kehadiran"], water_leak: ["leak", "Kebocoran air"], smoke: ["smoke", "Asap"], vibration: ["vibration", "Getaran"], gas: ["smoke", "Gas"] };
const ZB_NUMERIC = { temperature: "Suhu", humidity: "Kelembapan", pressure: "Tekanan udara", illuminance: "Cahaya", illuminance_lux: "Cahaya", power: "Daya", energy: "Energi", voltage: "Tegangan", current: "Arus",
  battery: "Baterai", co2: "CO₂", pm25: "PM2.5", voc: "VOC", soil_moisture: "Kelembapan tanah" };
const zbPretty = (z) => (/^0x[0-9a-f]+$/i.test(z.friendly_name) ? z.definition?.description || z.friendly_name : z.friendly_name.replace(/[_/]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()));

// Ubah "exposes" Zigbee2MQTT menjadi perangkat yang bisa ditambahkan ke dashboard.
function zigbeeEntities(z, base) {
  const t = `${base}/${z.friendly_name}`;
  const common = { preset: "zigbee2mqtt", zigbee: z.friendly_name, state_topic: t, availability_topic: `${t}/availability` };
  const out = [];
  const walk = (list, parent) => {
    for (const e of list || []) {
      if (e.features) { if (["switch", "light", "lock", "fan"].includes(e.type)) walk(e.features, e.type); continue; }
      const settable = (e.access & 2) === 2;
      const ep = e.endpoint ? ` ${e.endpoint}` : "";
      if (e.type === "binary" && e.name === "state" && settable) {
        out.push({ key: e.property, kind: "switch", label: (parent === "light" ? "Lampu" : "Saklar") + ep,
          config: { ...common, value_path: e.property, command_topic: `${t}/set`, command_template: `{"${e.property}":"{{value}}"}`,
            payload_on: String(e.value_on ?? "ON"), payload_off: String(e.value_off ?? "OFF"), icon: parent === "light" ? "lightbulb" : "powerPlug" } });
      } else if (e.type === "binary" && !settable && ZB_BINARY[e.name]) {
        out.push({ key: e.property, kind: "binary_sensor", label: ZB_BINARY[e.name][1] + ep,
          config: { ...common, value_path: e.property, value_on: String(e.value_on), device_class: ZB_BINARY[e.name][0] } });
      } else if (e.type === "numeric" && !settable && ZB_NUMERIC[e.name]) {
        out.push({ key: e.property, kind: "sensor", label: ZB_NUMERIC[e.name] + ep, config: { ...common, value_path: e.property, unit: e.unit || "" } });
      }
    }
  };
  walk(z.definition?.exposes);
  return out;
}

let zbTimer = null;
async function zigbeePage() {
  page().innerHTML = `<div class="page-head"><div><h1>Zigbee</h1><p class="hint">Sensor pintu, sensor gerak, smart plug, dan perangkat Zigbee lain lewat Zigbee2MQTT.</p></div>
    <div class="row-actions"><label class="hint" for="zb-dash">Pasang kartu di</label><select id="zb-dash"><option value="">Jangan pasang</option>${app.dashboards.map((d) => opt(d.id, d.name, app.zbDash ?? app.dashboards[0]?.id)).join("")}</select></div></div>
    <div id="zb-body"><span class="hint">Memuat…</span></div>`;
  $("#zb-dash").onchange = (e) => (app.zbDash = e.target.value);
  zigbeeRefresh();
}

async function zigbeeRefresh() {
  const body = $("#zb-body");
  if (!body) return;
  let z;
  try { z = await app.store.zigbeeStatus(); } catch (e) { body.innerHTML = `<div class="empty-card">${esc(e.message)}</div>`; return; }
  if (!$("#zb-body")) return;
  clearInterval(zbTimer);
  const online = z.bridge === "online";
  const left = z.permit_join_end ? Math.max(0, Math.round((z.permit_join_end - Date.now()) / 1000)) : 0;
  const guide = `<div class="card-static settings"><h2>${svgIcon("zigbee")} Cara memasang</h2><ol class="hint">
      <li>Beli dongle USB Zigbee, misalnya <b>Sonoff ZBDongle-P</b> atau <b>ZBDongle-E</b>, lalu colokkan ke PC.</li>
      <li>Cek nama port-nya (Linux: <code>ls /dev/serial/by-id/</code>, biasanya <code>/dev/ttyUSB0</code> atau <code>/dev/ttyACM0</code>). Sesuaikan di <code>docker-compose.yml</code> dan <code>zigbee2mqtt/configuration.yaml</code>. Untuk ZBDongle-E, ubah <code>adapter</code> menjadi <code>ember</code>.</li>
      <li>Jalankan <code>docker compose --profile zigbee up -d</code>.</li>
      <li>Buka halaman ini lagi, tekan <b>Mulai pairing</b>, lalu tekan tombol reset di sensor Zigbee sampai lampunya berkedip.</li>
      <li>Perangkat yang bergabung muncul di bawah. Ganti namanya dulu bila perlu, lalu tekan <b>Tambahkan</b>.</li></ol></div>`;
  const added = (name) => [...app.devices.values()].filter((d) => d.config?.zigbee === name);
  const devs = (z.devices || []).map((zd) => {
    const ents = zigbeeEntities(zd, z.base_topic || "zigbee2mqtt");
    const have = added(zd.friendly_name);
    const todo = ents.filter((e) => !have.some((d) => d.config.value_path === e.config.value_path));
    const def = zd.definition || {};
    return `<div class="card-static zb-dev" data-zb="${esc(zd.friendly_name)}">
      <div class="m-state"><div class="m-shape ${have.length ? "active" : ""}" style="--rgb:${COLORS.yellow}">${svgIcon(ents[0]?.kind === "binary_sensor" ? (BINARY_CLASSES[ents[0].config.device_class] || BINARY_CLASSES.generic)[2] : ents[0]?.kind === "switch" ? "powerPlug" : ents[0]?.config.value_path === "temperature" ? "thermometer" : "zigbee")}</div>
        <div class="m-info"><div class="m-primary wrap">${esc(zbPretty(zd))} <code class="zb-name">${esc(zd.friendly_name)}</code></div>
          <div class="m-secondary wrap">${esc([def.vendor, def.model, def.description].filter(Boolean).join(" · ") || "Perangkat belum dikenali")}${zd.power_source ? " · " + esc(zd.power_source === "Battery" ? "Baterai" : "Listrik") : ""}${zd.interview_state && zd.interview_state !== "SUCCESSFUL" ? " · sedang dikenali…" : ""}</div></div></div>
      <div class="zb-ents">${ents.map((e) => {
        const done = have.find((d) => d.config.value_path === e.config.value_path);
        return `<span class="m-chip ${done ? "active" : ""}" style="--rgb:${COLORS[done ? "green" : "grey"]}">${svgIcon(done ? "check" : e.kind === "switch" ? "toggleSwitch" : e.kind === "binary_sensor" ? "motionSensor" : "gauge")}<span>${esc(e.label)}</span></span>`;
      }).join("") || `<span class="hint">Tidak ada nilai yang bisa dipakai otomatis. Tambahkan manual lewat preset Zigbee2MQTT.</span>`}</div>
      <div class="footer"><button class="btn small danger" data-zb-remove>Keluarkan</button><button class="btn small" data-zb-rename>${svgIcon("renameBox")} Ganti nama</button>
        <button class="btn small primary" data-zb-add ${todo.length ? "" : "disabled"}>${todo.length ? `Tambahkan ${todo.length} perangkat` : "Sudah ditambahkan"}</button></div></div>`;
  }).join("");
  $("#zb-body").innerHTML = `${z.simulated ? `<p class="note-box">Mode demo: Zigbee disimulasikan. Tekan <b>Mulai pairing</b>, lalu tunggu sebentar sampai sensor gerak baru bergabung.</p>` : ""}
    <div class="card-static zb-status"><div class="m-state"><div class="m-shape ${online ? "active" : ""}" style="--rgb:${COLORS[online ? "green" : "red"]}">${svgIcon("zigbee")}</div>
      <div class="m-info"><div class="m-primary">${!z.mqtt ? "MQTT belum diatur" : z.bridge == null ? "Zigbee2MQTT belum terdeteksi" : online ? "Zigbee2MQTT terhubung" : "Zigbee2MQTT offline"}</div>
        <div class="m-secondary">${z.version ? "Versi " + esc(z.version) + " · " : ""}${(z.devices || []).length} perangkat · topic ${esc(z.base_topic || "zigbee2mqtt")}</div></div></div>
      <div class="footer">${z.permit_join ? `<span class="pairing">${svgIcon("accessPoint")} Pairing aktif <b id="zb-left">${left}</b> detik</span><button class="btn" id="zb-stop">Hentikan</button>`
        : `<button class="btn primary" id="zb-pair" ${online ? "" : "disabled"}>${svgIcon("plus")} Mulai pairing (2 menit)</button>`}</div></div>
    ${devs || (online ? `<div class="empty-card">Belum ada perangkat Zigbee. Tekan <b>Mulai pairing</b>, lalu reset sensor Anda.</div>` : "")}
    ${online && (z.devices || []).length ? "" : guide}`;
  $("#zb-pair")?.addEventListener("click", async () => { try { await app.store.zigbeePermitJoin(120); toast("Pairing dibuka 2 menit. Reset perangkat Zigbee sekarang."); zigbeeRefresh(); } catch (e) { alertMsg(e.message); } });
  $("#zb-stop")?.addEventListener("click", async () => { try { await app.store.zigbeePermitJoin(0); zigbeeRefresh(); } catch (e) { alertMsg(e.message); } });
  if (z.permit_join && left > 0) {
    zbTimer = setInterval(() => {
      const el = $("#zb-left");
      if (!el) return clearInterval(zbTimer);
      const n = Math.max(0, Math.round((z.permit_join_end - Date.now()) / 1000));
      el.textContent = n;
      if (n <= 0) { clearInterval(zbTimer); zigbeeRefresh(); }
    }, 1000);
  }
  $("#zb-body").querySelectorAll(".zb-dev").forEach((card) => {
    const zd = z.devices.find((x) => x.friendly_name === card.dataset.zb);
    card.querySelector("[data-zb-rename]").onclick = async () => {
      const to = await openDialog(`<h2>Ganti nama perangkat Zigbee</h2>
        <p class="hint">Nama ini dipakai di topic MQTT. Pakai huruf kecil dan garis bawah, misal <code>sensor_pintu_dapur</code>. Perangkat yang sudah ditambahkan ikut disesuaikan.</p>
        <label>Nama baru</label><input name="to" required value="${esc(zd.friendly_name)}" autofocus />
        <div class="footer"><button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn primary" value="ok">Simpan</button></div>`, (fd) => fd.get("to").trim());
      if (!to || to === zd.friendly_name) return;
      try { await app.store.zigbeeRename(zd.friendly_name, to); for (const d of await app.store.listDevices()) app.devices.set(d.id, d); toast("Nama diganti"); setTimeout(zigbeeRefresh, 600); } catch (e) { alertMsg(e.message); }
    };
    card.querySelector("[data-zb-remove]").onclick = async () => {
      const ok = await openDialog(`<h2>Keluarkan ${esc(zbPretty(zd))}?</h2><p class="hint">Perangkat akan dikeluarkan dari jaringan Zigbee. Untuk memakainya lagi, lakukan pairing ulang. Perangkat di dashboard tidak dihapus otomatis.</p>
        <div class="footer"><button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn danger" value="ok">Keluarkan</button></div>`, () => true);
      if (!ok) return;
      try { await app.store.zigbeeRemove(zd.friendly_name); toast("Perangkat dikeluarkan"); setTimeout(zigbeeRefresh, 600); } catch (e) { alertMsg(e.message); }
    };
    card.querySelector("[data-zb-add]").onclick = async (ev) => {
      ev.target.disabled = true;
      try {
        const base = zbPretty(zd);
        const ents = zigbeeEntities(zd, z.base_topic || "zigbee2mqtt");
        const have = [...app.devices.values()].filter((d) => d.config?.zigbee === zd.friendly_name);
        const todo = ents.filter((e) => !have.some((d) => d.config.value_path === e.config.value_path));
        const created = [];
        for (const e of todo) {
          // Nilai utama memakai nama perangkat, nilai lain diberi akhiran (misal "Baterai").
          const name = e === ents[0] ? base : `${base} ${e.label}`;
          const d = await app.store.createDevice({ name, kind: e.kind, driver: "mqtt", config: e.config });
          app.devices.set(d.id, d); created.push(d);
        }
        const dashId = $("#zb-dash")?.value;
        const dash = app.dashboards.find((d) => d.id === dashId);
        if (dash && created.length) {
          const layout = dash.layout || [];
          let y = layout.reduce((m, i) => Math.max(m, i.y + i.h), 0), x = 0;
          for (const d of created) {
            layout.push({ id: newId(), type: d.kind === "switch" ? "switch" : "sensor", deviceId: d.id, x, y, w: 3, h: 1 });
            x += 3; if (x >= COLS) { x = 0; y += 1; }
          }
          dash.layout = layout;
          await app.store.updateDashboard(dash.id, { layout });
        }
        toast(`${created.length} perangkat ditambahkan${dash ? " ke " + dash.name : ""}`);
        zigbeeRefresh();
      } catch (e) { alertMsg(e.message); ev.target.disabled = false; }
    };
  });
}

// ---------- Log ----------
const LOG_KINDS = { "": "Semua", alert: "Peringatan", command: "Perintah", state: "Status perangkat", automation: "Otomasi", scene: "Scene", notify: "Notifikasi", energy: "Energi", zigbee: "Zigbee", backup: "Backup", hydro: "Hidroponik", auth: "Login", settings: "Pengaturan", device: "Perangkat", mode: "Mode rumah" };
const LOG_ICON = { command: ["gestureTap", "blue"], state: ["toggleSwitch", "amber"], automation: ["robot", "purple"], scene: ["palette", "teal"], notify: ["bell", "orange"], auth: ["account", "green"], settings: ["cog", "grey"], device: ["devices", "cyan"], mode: ["homeAccount", "green"],
  alert: ["alert", "red"], energy: ["lightningBolt", "amber"], zigbee: ["zigbee", "yellow"], backup: ["backupRestore", "blue-grey"], hydro: ["sprout", "green"] };
function logRowHtml(l) {
  const [icon, color] = LOG_ICON[l.kind] || ["history", "grey"];
  return `<div class="log-row"><div class="m-shape small active" style="--rgb:${COLORS[color]}">${svgIcon(ICONS[icon] ? icon : "history")}</div>
    <div class="m-info"><div class="m-primary wrap">${esc(l.message)}</div><div class="m-secondary">${fmtTime(l.ts)}${l.username ? " · oleh " + esc(l.username) : ""} · ${LOG_KINDS[l.kind] || l.kind}</div></div></div>`;
}
async function logsPage() {
  const kind = app.logKind || "";
  page().innerHTML = `<div class="page-head"><div><h1>Log kejadian</h1><p class="hint">Siapa menyalakan apa dan kapan, otomasi yang berjalan, dan kejadian lain.</p></div>
    <select id="log-kind">${Object.entries(LOG_KINDS).map(([k, l]) => opt(k, l, kind)).join("")}</select></div>
    <div class="card-static log-list" id="log-list"><span class="hint">Memuat…</span></div>`;
  $("#log-kind").onchange = (e) => { app.logKind = e.target.value; logsPage(); };
  const list = await app.store.logs(200, kind);
  $("#log-list").innerHTML = list.map(logRowHtml).join("") || `<span class="hint">Belum ada kejadian.</span>`;
}
function onLogEvent(entry) {
  if (app.view !== "logs") return;
  if (app.logKind && entry.kind !== app.logKind) return;
  const box = $("#log-list");
  if (!box) return;
  box.querySelector(".hint")?.remove();
  box.insertAdjacentHTML("afterbegin", logRowHtml(entry));
}

// ---------- Pengaturan ----------
async function settingsPage() {
  const s = await app.store.getSettings();
  const demo = app.store.mode === "demo";
  page().innerHTML = `<div class="page-head"><div><h1>Pengaturan</h1></div></div>
    <form class="card-static settings" id="set-telegram"><h2>${svgIcon("send")} Notifikasi Telegram</h2>
      <ol class="hint"><li>Buka Telegram, chat <b>@BotFather</b>, kirim <code>/newbot</code>, lalu salin token bot.</li>
        <li>Kirim pesan apa saja ke bot Anda, lalu chat <b>@userinfobot</b> untuk melihat chat id Anda.</li>
        <li>Isi keduanya di bawah, simpan, lalu tekan <b>Kirim tes</b>.</li></ol>
      ${demo ? `<p class="note-box">Mode demo: notifikasi hanya tampil di layar. Pesan Telegram dikirim oleh server saat aplikasi berjalan di PC.</p>` : ""}
      <label>Token bot</label><input name="telegram_token" type="password" autocomplete="off" placeholder="${s.telegram_token_set ? "Sudah tersimpan (isi untuk mengganti)" : "123456:ABC-DEF..."}" />
      <label>Chat id</label><input name="telegram_chat_id" value="${esc(s.telegram_chat_id || "")}" placeholder="misal 123456789" />
      <div class="footer"><button type="button" class="btn" id="test-notify">Kirim tes</button><button class="btn primary">Simpan</button></div></form>

    <form class="card-static settings" id="set-loc"><h2>${svgIcon("mapMarker")} Lokasi rumah</h2>
      <p class="hint">Dipakai untuk cuaca, jadwal sholat, dan otomasi matahari terbit/terbenam.</p>
      <label>Nama kota</label><input name="city" value="${esc(s.location?.city || "")}" placeholder="misal Bandung" />
      <div class="row2"><div><label>Lintang (latitude)</label><input name="lat" type="number" step="any" required value="${s.location?.lat ?? -6.2088}" /></div>
        <div><label>Bujur (longitude)</label><input name="lng" type="number" step="any" required value="${s.location?.lng ?? 106.8456}" /></div></div>
      <p class="hint" id="loc-preview"></p>
      <div class="footer"><button type="button" class="btn" id="btn-geo">${svgIcon("crosshairsGps")} Pakai lokasi saya</button><button class="btn primary">Simpan</button></div></form>

    <form class="card-static settings" id="set-tariff"><h2>${svgIcon("lightningBolt")} Tarif listrik</h2>
      <p class="hint">Dipakai untuk menghitung biaya di halaman Energi. Bawaan: tarif PLN rumah tangga 1.300 VA ke atas.</p>
      <label>Rp per kWh</label><input name="tariff" type="number" step="0.01" value="${s.tariff}" />
      <div class="footer"><button class="btn primary">Simpan</button></div></form>

    <div class="card-static settings"><h2>${svgIcon("backupRestore")} Backup dan restore</h2>
      <p class="hint">Simpan semua perangkat, dashboard, otomasi, scene, dan pengaturan ke satu file. Berguna sebelum pindah PC, atau untuk memindahkan isi mode demo ke PC.
        Riwayat sensor, log, akun login, saldo token listrik, dan token Telegram tidak ikut disimpan.</p>
      <input type="file" id="restore-file" accept="application/json,.json" hidden />
      <div class="footer"><button class="btn" id="btn-restore">${svgIcon("upload")} Pulihkan dari file</button><button class="btn primary" id="btn-backup">${svgIcon("download")} Unduh backup</button></div></div>

    <div class="card-static settings"><h2>${svgIcon("cellphoneArrowDown")} Pasang di HP</h2>
      <p class="hint">Dashboard bisa dipasang seperti aplikasi: tampil layar penuh dan punya ikon sendiri.</p>
      <ul class="hint"><li><b>Android (Chrome)</b>: tombol di bawah, atau menu ⋮ → <i>Instal aplikasi</i>.</li>
        <li><b>iPhone (Safari)</b>: tombol Bagikan → <i>Tambahkan ke Layar Utama</i>.</li></ul>
      <div class="footer"><button class="btn primary" id="btn-install" ${window.deferredInstall ? "" : "disabled"}>${window.matchMedia("(display-mode: standalone)").matches ? "Sudah terpasang" : "Pasang aplikasi"}</button></div></div>

    ${demo ? `<div class="card-static settings"><h2>${svgIcon("account")} Akun</h2><p class="hint">Login aktif saat aplikasi berjalan di PC. Akun admin dibuat pada kunjungan pertama.</p>
      <div class="footer"><button class="btn danger" id="btn-reset">Reset data demo</button></div></div>`
    : `<form class="card-static settings" id="set-pass"><h2>${svgIcon("account")} Akun ${app.user ? "· " + esc(app.user) : ""}</h2>
      ${s.auth_enabled ? `<label>Password lama</label><input name="old" type="password" required autocomplete="current-password" />
      <label>Password baru</label><input name="new" type="password" required minlength="6" autocomplete="new-password" />
      <div class="footer"><button type="button" class="btn danger" id="btn-logout">${svgIcon("logout")} Keluar</button><button class="btn primary">Ganti password</button></div>`
      : `<p class="hint">Login sedang dimatikan (AUTH_DISABLED). Jangan buka akses dari internet dalam kondisi ini.</p>`}</form>`}`;

  $("#set-telegram").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const patch = { telegram_chat_id: fd.get("telegram_chat_id") };
    if (fd.get("telegram_token")) patch.telegram_token = fd.get("telegram_token");
    try { await app.store.saveSettings(patch); toast("Pengaturan Telegram disimpan"); settingsPage(); } catch (err) { alertMsg(err.message); }
  };
  $("#test-notify").onclick = async () => { try { await app.store.testNotify(); toast("Tes notifikasi dikirim"); } catch (err) { alertMsg(err.message); } };
  const preview = () => {
    const f = new FormData($("#set-loc"));
    const lat = Number(f.get("lat")), lng = Number(f.get("lng"));
    if (isNaN(lat) || isNaN(lng)) return;
    const now = new Date();
    const t = SOLAR.compute(now, lat, lng, -now.getTimezoneOffset() / 60);
    $("#loc-preview").textContent = `Hari ini: Subuh ${SOLAR.hm(t.fajr)} · Terbit ${SOLAR.hm(t.sunrise)} · Dzuhur ${SOLAR.hm(t.dhuhr)} · Ashar ${SOLAR.hm(t.asr)} · Maghrib ${SOLAR.hm(t.maghrib)} · Isya ${SOLAR.hm(t.isha)}`;
  };
  preview();
  $("#set-loc").oninput = preview;
  $("#btn-geo").onclick = () => {
    if (!navigator.geolocation) return alertMsg("Browser tidak mendukung lokasi");
    navigator.geolocation.getCurrentPosition((pos) => {
      $("#set-loc").lat.value = pos.coords.latitude.toFixed(4);
      $("#set-loc").lng.value = pos.coords.longitude.toFixed(4);
      preview();
      toast("Lokasi didapat, jangan lupa Simpan");
    }, (err) => alertMsg("Tidak bisa mengambil lokasi: " + err.message), { timeout: 10000 });
  };
  $("#set-loc").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const location = { lat: Number(f.get("lat")), lng: Number(f.get("lng")), city: f.get("city") || "" };
    try {
      await app.store.saveSettings({ location });
      app.settings = { ...(app.settings || {}), location };
      weatherState.at = 0; weatherState.data = null;
      toast("Lokasi disimpan");
    } catch (err) { alertMsg(err.message); }
  };
  $("#set-tariff").onsubmit = async (e) => {
    e.preventDefault();
    try { await app.store.saveSettings({ tariff: Number(new FormData(e.target).get("tariff")) }); toast("Tarif disimpan"); } catch (err) { alertMsg(err.message); }
  };
  $("#btn-backup").onclick = async () => {
    try {
      const b = await app.store.backup();
      const n = new Date(), pad = (x) => String(x).padStart(2, "0");
      const stamp = `${n.getFullYear()}${pad(n.getMonth() + 1)}${pad(n.getDate())}-${pad(n.getHours())}${pad(n.getMinutes())}`;
      const url = URL.createObjectURL(new Blob([JSON.stringify(b, null, 2)], { type: "application/json" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: `rumah-pintar-backup-${stamp}.json` });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast("Backup diunduh");
    } catch (err) { alertMsg(err.message); }
  };
  $("#btn-restore").onclick = () => $("#restore-file").click();
  $("#restore-file").onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    let b;
    try { b = JSON.parse(await file.text()); } catch { return alertMsg("File tidak bisa dibaca. Pastikan memilih file backup .json"); }
    if (b?.format !== "rumah-pintar-backup") return alertMsg("Ini bukan file backup Rumah Pintar");
    const n = (k) => (Array.isArray(b[k]) ? b[k].length : 0);
    const ok = await openDialog(`<h2>Pulihkan backup?</h2>
      <p class="hint">Dibuat ${b.created_at ? fmtTime(b.created_at) : "?"} dari ${b.source === "demo" ? "mode demo" : "server"}. Isinya:</p>
      <ul class="hint"><li>${n("devices")} perangkat</li><li>${n("dashboards")} dashboard</li><li>${n("automations")} otomasi</li><li>${n("scenes")} scene</li></ul>
      <p class="note-box">Semua perangkat, dashboard, otomasi, dan scene yang ada sekarang akan <b>diganti</b> dengan isi file ini. Unduh backup dulu kalau ragu.</p>
      <div class="footer"><button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn danger" value="ok">Ganti dengan backup</button></div>`, () => true);
    if (!ok) return;
    try { const r = await app.store.restore(b); toast(r.message || "Backup dipulihkan"); setTimeout(() => (location.hash = "#/", location.reload()), 800); } catch (err) { alertMsg(err.message); }
  };
  $("#btn-install").onclick = async () => {
    if (!window.deferredInstall) return;
    window.deferredInstall.prompt();
    await window.deferredInstall.userChoice;
    window.deferredInstall = null; settingsPage();
  };
  $("#btn-reset")?.addEventListener("click", () => app.store.reset());
  $("#btn-logout")?.addEventListener("click", async () => { await app.store.logout(); location.reload(); });
  $("#set-pass")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try { await app.store.changePassword(fd.get("old"), fd.get("new")); toast("Password diganti"); e.target.reset(); } catch (err) { alertMsg(err.message); }
  });
}

// ---------- Login ----------
function showLogin(code) {
  const box = $("#view-login");
  if (box.classList.contains("shown")) return;
  const setup = code === "setup_required";
  box.classList.add("shown");
  box.classList.remove("hidden");
  document.body.classList.add("locked");
  box.innerHTML = `<form class="login-card" id="login-form">
    <div class="m-shape active big" style="--rgb:${COLORS["light-blue"]}">${svgIcon("home")}</div>
    <h1>Rumah Pintar</h1>
    <p class="hint">${setup ? "Selamat datang! Buat akun admin untuk mengamankan dashboard." : "Masuk untuk membuka dashboard."}</p>
    <label>Username</label><input name="username" required autocomplete="username" autofocus />
    <label>Password</label><input name="password" type="password" required minlength="${setup ? 6 : 1}" autocomplete="${setup ? "new-password" : "current-password"}" />
    ${setup ? `<label>Ulangi password</label><input name="password2" type="password" required autocomplete="new-password" />` : ""}
    <p class="login-error hidden"></p>
    <button class="btn primary block">${setup ? "Buat akun" : "Masuk"}</button></form>`;
  $("#login-form").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const err = $(".login-error");
    try {
      if (setup && fd.get("password") !== fd.get("password2")) throw new Error("password tidak sama");
      const r = setup ? await app.store.setup(fd.get("username"), fd.get("password")) : await app.store.login(fd.get("username"), fd.get("password"));
      app.user = r.user;
      box.classList.remove("shown"); box.classList.add("hidden"); box.innerHTML = "";
      document.body.classList.remove("locked");
      if (app.store.ws) app.store.ws.close();
      startApp();
    } catch (ex) { err.textContent = ex.message; err.classList.remove("hidden"); }
  };
}

// ---------- PWA ----------
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); window.deferredInstall = e; });
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
