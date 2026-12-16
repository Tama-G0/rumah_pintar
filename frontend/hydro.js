// Halaman Hidroponik (NFT): pompa, pH, TDS, suhu air, level tandon, saran tindakan, dan jurnal kebun.

// Profil tanaman. pH dan TDS (ppm, skala 700) dari tabel nutrisi hidroponik yang umum dipakai.
// Lama panen dihitung dari pindah tanam (HST) dan hanya perkiraan.
const PLANTS = {
  selada: { label: "Selada", ph: [5.5, 6.5], tds: [560, 840], days: 35 },
  pakcoy: { label: "Pakcoy", ph: [6.0, 7.0], tds: [1050, 1400], days: 30 },
  sawi: { label: "Sawi / caisim", ph: [6.0, 6.5], tds: [1050, 1400], days: 30 },
  kangkung: { label: "Kangkung", ph: [5.5, 6.5], tds: [1050, 1400], days: 25 },
  bayam: { label: "Bayam", ph: [6.0, 7.0], tds: [1260, 1610], days: 25 },
  custom: { label: "Kustom", ph: [5.5, 6.5], tds: [800, 1200], days: 30 },
};
const WATER_TEMP = [18, 28];
const HYDRO_ROLES = {
  ph: { label: "pH air", unit: "pH", icon: "ph", color: "purple", path: "ph", kind: "sensor" },
  tds: { label: "Nutrisi (TDS)", unit: "ppm", icon: "beaker", color: "green", path: "tds", kind: "sensor" },
  water_temp: { label: "Suhu air", unit: "°C", icon: "waterThermometer", color: "deep-orange", path: "water_temp", kind: "sensor" },
  level: { label: "Level tandon", unit: "%", icon: "cupWater", color: "blue", path: "level", kind: "sensor" },
  flow: { label: "Aliran pompa", unit: "L/min", icon: "waves", color: "cyan", path: "flow", kind: "sensor" },
  pump: { label: "Pompa NFT", icon: "waterPump", color: "light-blue", kind: "switch", topic: "pompa" },
  refill: { label: "Isi ulang tandon", icon: "waterSync", color: "teal", kind: "switch", topic: "isi" },
};
const JOURNAL_KINDS = {
  semai: ["Semai", "seed", "brown"], pindah_tanam: ["Pindah tanam", "sprout", "green"], nutrisi: ["Tambah nutrisi", "beaker", "light-green"],
  ukur: ["Ukur pH/TDS", "ph", "purple"], ganti_air: ["Kuras / ganti air", "waterSync", "blue"], panen: ["Panen", "basket", "orange"], catatan: ["Catatan", "notebookEdit", "grey"],
};
const ALERT_MSGS = {
  ph: ["pH terlalu rendah, tambahkan pH up sedikit demi sedikit", "pH terlalu tinggi, tambahkan pH down sedikit demi sedikit"],
  tds: ["nutrisi kurang, tambahkan nutrisi A dan B sama banyak", "nutrisi terlalu pekat, tambahkan air baku"],
  water_temp: ["air nutrisi terlalu dingin", "air nutrisi terlalu panas, beri peneduh di tandon dan talang"],
  level: ["tandon hampir kosong, segera isi air lalu cek TDS lagi", ""],
  flow: ["aliran pompa berhenti atau melemah! Cek pompa, selang, dan listrik sekarang", ""],
};

const hydro = { cfg: null, journal: [], gardenId: null };
const gardenNow = () => hydro.cfg?.gardens?.find((g) => g.id === hydro.gardenId) || hydro.cfg?.gardens?.[0];
const roleDev = (g, role) => app.devices.get(g?.devices?.[role]);
const daysBetween = (a, b) => Math.floor((new Date(b).setHours(0, 0, 0, 0) - new Date(a).setHours(0, 0, 0, 0)) / 86400000);

function newGarden() {
  const p = PLANTS.selada;
  return { id: newId(), name: "Kebun NFT", plant: "selada", ph: [...p.ph], tds: [...p.tds], water_temp: [...WATER_TEMP], level_low: 30, flow_min: 1, devices: {} };
}

// Batas [min, max] untuk satu peran. null berarti tanpa batas.
function roleRange(g, role) {
  if (role === "ph" || role === "tds" || role === "water_temp") return g[role];
  if (role === "level") return [g.level_low, null];
  if (role === "flow") return [g.flow_min, null];
  return null;
}
// "ok", "warn" (dekat batas), atau "bad" (di luar batas).
function rangeStatus(v, range) {
  if (typeof v !== "number" || !range) return "none";
  const [min, max] = range;
  if ((min != null && v < min) || (max != null && v > max)) return "bad";
  const span = min != null && max != null ? max - min : Math.abs(min ?? max) || 1;
  const m = span * 0.1;
  if ((min != null && v < min + m) || (max != null && v > max - m)) return "warn";
  return "ok";
}

// Siklus tanam saat ini dari jurnal: pindah tanam / semai terakhir, dan apakah sudah panen.
function cropCycle(g) {
  const list = hydro.journal.filter((e) => e.garden_id === g.id);
  const last = (k) => list.find((e) => e.kind === k);
  const planted = last("pindah_tanam"), sown = last("semai"), harvest = last("panen");
  const start = planted || sown;
  if (!start || (harvest && new Date(harvest.ts) >= new Date(start.ts))) return { done: !!harvest, harvest };
  const days = PLANTS[g.plant]?.days || 30;
  const hst = planted ? daysBetween(planted.ts, new Date()) : null;
  return { planted, sown, hst, sinceSown: sown ? daysBetween(sown.ts, new Date()) : null, days, left: hst != null ? days - hst : null };
}

function advice(g) {
  const out = [];
  const val = (r) => roleDev(g, r)?.state?.value;
  const pump = roleDev(g, "pump");
  if (pump && !pump.state?.on) out.push(["bad", "waterPumpOff", "Pompa mati. Pada sistem NFT, akar bisa kering dalam waktu kurang dari satu jam. Nyalakan pompa kecuali sedang dirawat."]);
  for (const role of ["flow", "level", "ph", "tds", "water_temp"]) {
    const d = roleDev(g, role), v = val(role);
    if (!d) continue;
    if (d.state?.available === false) { out.push(["bad", "wifiOff", `${HYDRO_ROLES[role].label} offline. Cek ESP32 kebun dan WiFi.`]); continue; }
    const r = roleRange(g, role), st = rangeStatus(v, r);
    if (st !== "bad") continue;
    if (role === "flow" && pump && !pump.state?.on) continue;
    const low = r[0] != null && v < r[0];
    const msg = ALERT_MSGS[role][low ? 0 : 1];
    out.push(["bad", HYDRO_ROLES[role].icon, `${HYDRO_ROLES[role].label} ${fmtNum(v, 1)} ${HYDRO_ROLES[role].unit}: ${msg}.`]);
  }
  for (const role of ["ph", "tds"]) {
    if (rangeStatus(val(role), roleRange(g, role)) === "warn") out.push(["warn", HYDRO_ROLES[role].icon, `${HYDRO_ROLES[role].label} mendekati batas (${fmtNum(val(role), 1)}). Pantau beberapa jam ke depan.`]);
  }
  return out;
}

function sparkline(id) {
  const pts = (app.history.get(id) || []).map((h) => h.value?.value).filter((v) => typeof v === "number").slice(-40);
  if (pts.length < 2) return "";
  const min = Math.min(...pts), max = Math.max(...pts), span = max - min || 1;
  const d = pts.map((v, i) => `${i ? "L" : "M"}${((i / (pts.length - 1)) * 100).toFixed(1)},${(28 - ((v - min) / span) * 24).toFixed(1)}`).join(" ");
  return `<svg class="spark" viewBox="0 0 100 30" preserveAspectRatio="none"><path d="${d}" /></svg>`;
}

function tileHtml(g, role) {
  const info = HYDRO_ROLES[role], d = roleDev(g, role);
  if (!d) return `<div class="card-static h-tile missing" data-role="${role}"><div class="m-secondary">${info.label}</div><div class="m-primary big">–</div><div class="m-secondary">Belum dipilih di Atur kebun</div></div>`;
  const v = d.state?.value, r = roleRange(g, role), off = d.state?.available === false;
  const st = off ? "bad" : rangeStatus(v, r);
  const target = !r ? "" : r[1] == null ? `minimal ${fmtNum(r[0], 1)} ${info.unit}` : `target ${fmtNum(r[0], 1)}–${fmtNum(r[1], 1)} ${info.unit}`;
  const label = { ok: "Ideal", warn: "Dekat batas", bad: off ? "Offline" : "Di luar batas", none: "" }[st];
  return `<div class="card-static h-tile ${st}" data-role="${role}" style="--rgb:${COLORS[info.color]}">
    <div class="h-tile-head"><div class="m-shape small active">${svgIcon(info.icon)}</div><span class="m-secondary">${info.label}</span>${label ? `<span class="h-badge ${st}">${label}</span>` : ""}</div>
    <div class="m-primary big">${typeof v === "number" ? fmtNum(v, role === "tds" ? 0 : 1) : "–"} <small>${info.unit}</small></div>
    ${sparkline(d.id)}<div class="m-secondary">${target}</div></div>`;
}

function pumpHtml(g) {
  const p = roleDev(g, "pump"), f = roleDev(g, "flow"), r = roleDev(g, "refill");
  if (!p && !f) return `<div class="card-static h-pump"><span class="hint">Pilih perangkat pompa dan sensor aliran di <b>Atur kebun</b> supaya pompa bisa diawasi.</span></div>`;
  const on = !!p?.state?.on, flow = f?.state?.value;
  const flowOk = typeof flow === "number" && flow >= (g.flow_min ?? 1);
  const st = !p ? (flowOk ? "ok" : "bad") : !on ? "bad" : f ? (flowOk ? "ok" : "bad") : "ok";
  const text = !on && p ? "Pompa mati" : f && !flowOk ? "Aliran berhenti!" : "Pompa berjalan normal";
  return `<div class="card-static h-pump ${st}">
    <div class="m-state"><div class="m-shape big ${on || flowOk ? "active spin" : ""}" style="--rgb:${COLORS[st === "ok" ? "light-blue" : "red"]}">${svgIcon(on || !p ? "waterPump" : "waterPumpOff")}</div>
      <div class="m-info"><div class="m-primary big">${text}</div>
        <div class="m-secondary">${f ? `Aliran ${typeof flow === "number" ? fmtNum(flow, 1) : "–"} L/min · minimal ${fmtNum(g.flow_min, 1)} L/min` : "Tanpa sensor aliran, status hanya dari relay"}${r ? ` · isi ulang ${r.state?.on ? "<b>sedang mengisi</b>" : "mati"}` : ""}</div></div></div>
    <div class="footer">${r ? `<button class="btn" data-hydro-toggle="refill">${svgIcon("waterSync")} ${r.state?.on ? "Stop isi ulang" : "Isi tandon"}</button>` : ""}
      ${p ? `<button class="btn ${on ? "danger" : "primary"}" data-hydro-toggle="pump">${svgIcon(on ? "waterPumpOff" : "waterPump")} ${on ? "Matikan pompa" : "Nyalakan pompa"}</button>` : ""}</div></div>`;
}

function cropHtml(g) {
  const c = cropCycle(g), p = PLANTS[g.plant] || PLANTS.custom;
  let body;
  if (c.hst != null) {
    const pct = Math.min(100, (c.hst / c.days) * 100);
    body = `<div class="m-primary big">${c.hst} HST <small>${c.sinceSown != null ? `· ${c.sinceSown} hari sejak semai` : ""}</small></div>
      <div class="meter"><i style="width:${pct}%"></i></div>
      <div class="m-secondary">${c.left > 0 ? `Perkiraan panen sekitar <b>${c.left} hari</b> lagi (${p.label} ± ${c.days} HST)` : `Sudah masuk perkiraan umur panen ${p.label} (± ${c.days} HST)`}</div>`;
  } else if (c.sinceSown != null) {
    body = `<div class="m-primary big">${c.sinceSown} hari <small>sejak semai</small></div><div class="m-secondary">Catat <b>Pindah tanam</b> saat bibit masuk ke netpot untuk mulai menghitung HST.</div>`;
  } else {
    body = `<div class="m-primary big">Belum ada tanaman</div><div class="m-secondary">${c.done ? `Panen terakhir ${fmtTime(c.harvest.ts)}. ` : ""}Catat <b>Semai</b> atau <b>Pindah tanam</b> untuk mulai menghitung umur tanaman.</div>`;
  }
  return `<div class="card-static h-crop"><div class="m-state"><div class="m-shape active" style="--rgb:${COLORS.green}">${svgIcon("sprout")}</div>
    <div class="m-info"><div class="m-secondary">${esc(g.name)} · ${esc(p.label)}</div>${body}</div></div>
    <div class="footer">${c.hst == null ? `<button class="btn" data-journal-quick="${c.sinceSown != null ? "pindah_tanam" : "semai"}">${svgIcon(c.sinceSown != null ? "sprout" : "seed")} Catat ${c.sinceSown != null ? "pindah tanam" : "semai"}</button>`
      : `<button class="btn" data-journal-quick="panen">${svgIcon("basket")} Catat panen</button>`}</div></div>`;
}

function journalRow(e) {
  const [label, icon, color] = JOURNAL_KINDS[e.kind] || JOURNAL_KINDS.catatan;
  const d = e.data || {};
  const extra = [d.ph != null && `pH ${fmtNum(d.ph, 1)}`, d.tds != null && `TDS ${fmtNum(d.tds, 0)} ppm`, d.liter != null && `${fmtNum(d.liter, 1)} L`, d.ml != null && `${fmtNum(d.ml, 0)} ml A+B`,
    d.gram != null && `${fmtNum(d.gram, 0)} gram`, d.count != null && `${fmtNum(d.count, 0)} tanaman`].filter(Boolean).join(" · ");
  return `<div class="log-row"><div class="m-shape small active" style="--rgb:${COLORS[color]}">${svgIcon(icon)}</div>
    <div class="m-info"><div class="m-primary wrap">${label}${extra ? " · " + extra : ""}${e.note ? ` <span class="m-secondary">— ${esc(e.note)}</span>` : ""}</div>
    <div class="m-secondary">${new Date(e.ts).toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}${e.username ? " · " + esc(e.username) : ""}</div></div>
    <button class="tool" data-journal-del="${e.id}" title="Hapus">${svgIcon("delete")}</button></div>`;
}

async function hydroPage() {
  page().innerHTML = `<div class="hint">Memuat…</div>`;
  try {
    hydro.cfg = await app.store.getHydro();
    hydro.journal = await app.store.hydroJournal();
  } catch (e) { page().innerHTML = `<div class="empty-card">${esc(e.message)}</div>`; return; }
  hydroRender();
}

function hydroRender() {
  if (app.view !== "hydro") return;
  const gardens = hydro.cfg.gardens || [];
  const g = gardenNow();
  if (g) hydro.gardenId = g.id;
  page().innerHTML = `<div class="page-head"><div><h1>Hidroponik</h1><p class="hint">Pantau pompa, nutrisi, pH, suhu air, dan tandon kebun NFT.</p></div>
    <div class="row-actions">${gardens.length > 1 ? `<select id="h-garden">${gardens.map((x) => opt(x.id, x.name, g.id)).join("")}</select>` : ""}
      ${g ? `<button class="btn" id="h-setup">${svgIcon("cog")} Atur kebun</button>` : ""}<button class="btn ${g ? "" : "primary"}" id="h-new">${svgIcon("plus")} Kebun</button></div></div>
    ${!g ? `<div class="empty-card">Belum ada kebun. Tekan <b>+ Kebun</b>, pilih tanaman, lalu hubungkan sensor dari ESP32 kebun (lihat folder <code>firmware/esp32-hidroponik</code>).</div>` : `
    ${app.store.mode === "demo" ? `<p class="note-box">Mode demo: sensor kebun disimulasikan. Coba matikan pompa untuk melihat peringatan aliran berhenti.</p>` : ""}
    <div id="h-live">${hydroLiveHtml(g)}</div>
    <div class="card-static settings"><div class="bill-head"><h2>${svgIcon("notebookEdit")} Jurnal kebun</h2><button class="btn small primary" id="h-journal-add">${svgIcon("plus")} Catat</button></div>
      <div class="log-list" id="h-journal">${hydro.journal.filter((e) => e.garden_id === g.id).map(journalRow).join("") || `<span class="hint">Belum ada catatan. Catat semai, pindah tanam, tambah nutrisi, ukur pH/TDS, dan panen di sini.</span>`}</div></div>`}`;
  $("#h-garden")?.addEventListener("change", (e) => { hydro.gardenId = e.target.value; hydroRender(); });
  $("#h-new").onclick = () => gardenDialog(null);
  $("#h-setup")?.addEventListener("click", () => gardenDialog(g));
  $("#h-journal-add")?.addEventListener("click", () => journalDialog(g));
  page().onclick = hydroClick;
}

function hydroLiveHtml(g) {
  const adv = advice(g);
  return `<div class="h-top">${cropHtml(g)}${pumpHtml(g)}</div>
    <div class="h-tiles">${["ph", "tds", "water_temp", "level"].map((r) => tileHtml(g, r)).join("")}</div>
    <div class="card-static h-advice ${adv.some((a) => a[0] === "bad") ? "bad" : adv.length ? "warn" : "ok"}">
      ${adv.length ? adv.map(([lvl, icon, text]) => `<div class="h-adv ${lvl}">${svgIcon(icon)}<span>${esc(text)}</span></div>`).join("")
        : `<div class="h-adv ok">${svgIcon("checkCircle")}<span>Semua dalam batas ideal untuk ${esc((PLANTS[g.plant] || PLANTS.custom).label)}.</span></div>`}</div>`;
}

// Dipanggil saat data perangkat berubah.
function hydroLive(deviceId) {
  const g = gardenNow();
  if (app.view !== "hydro" || !g || !Object.values(g.devices || {}).includes(deviceId)) return;
  const box = $("#h-live");
  if (box) box.innerHTML = hydroLiveHtml(g);
}

async function hydroClick(e) {
  const g = gardenNow();
  const t = e.target.closest("[data-hydro-toggle],[data-journal-quick],[data-journal-del]");
  if (!t || !g) return;
  if (t.dataset.hydroToggle) {
    const d = roleDev(g, t.dataset.hydroToggle);
    if (!d) return;
    if (t.dataset.hydroToggle === "pump" && d.state?.on) {
      const ok = await openDialog(`<h2>Matikan pompa NFT?</h2><p class="hint">Tanpa aliran nutrisi, akar di talang NFT bisa kering dalam waktu kurang dari satu jam, terutama siang hari. Matikan hanya untuk perawatan sebentar.</p>
        <div class="footer"><button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn danger" value="ok">Matikan</button></div>`, () => true);
      if (!ok) return;
    }
    try { await sendCommand(d, { on: !d.state?.on }); } catch (err) { alertMsg(err.message); }
  } else if (t.dataset.journalQuick) {
    journalDialog(g, t.dataset.journalQuick);
  } else if (t.dataset.journalDel) {
    try { await app.store.deleteJournal(t.dataset.journalDel); hydro.journal = hydro.journal.filter((x) => x.id !== t.dataset.journalDel); hydroRender(); } catch (err) { alertMsg(err.message); }
  }
}

async function journalDialog(g, kind = "nutrisi") {
  const local = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const p = openDialog(`<h2>Catat di jurnal kebun</h2>
    <div class="row"><div><label>Jenis</label><select name="kind">${Object.entries(JOURNAL_KINDS).map(([k, [l]]) => `<option value="${k}" ${k === kind ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div><label>Waktu</label><input name="ts" type="datetime-local" value="${local}" required /></div></div>
    <div class="row j-fields">
      <div data-for="nutrisi ukur ganti_air"><label>pH</label><input name="ph" type="number" step="0.1" min="0" max="14" placeholder="opsional" /></div>
      <div data-for="nutrisi ukur ganti_air"><label>TDS (ppm)</label><input name="tds" type="number" step="1" min="0" placeholder="opsional" /></div>
      <div data-for="nutrisi"><label>Nutrisi A+B (ml)</label><input name="ml" type="number" step="1" min="0" placeholder="opsional" /></div>
      <div data-for="ganti_air"><label>Air (liter)</label><input name="liter" type="number" step="0.5" min="0" placeholder="opsional" /></div>
      <div data-for="semai pindah_tanam panen"><label>Jumlah tanaman</label><input name="count" type="number" step="1" min="0" placeholder="opsional" /></div>
      <div data-for="panen"><label>Berat panen (gram)</label><input name="gram" type="number" step="1" min="0" placeholder="opsional" /></div></div>
    <label>Catatan</label><input name="note" placeholder="misal: ganti nutrisi merek X, daun bawah menguning" />
    <div class="footer"><button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn primary" value="ok">Simpan</button></div>`,
    (fd) => {
      const data = {};
      for (const k of ["ph", "tds", "ml", "liter", "count", "gram"]) {
        const el = dform.querySelector(`[name="${k}"]`);
        if (fd.get(k) !== "" && !el.closest("[data-for]").hidden) data[k] = Number(fd.get(k));
      }
      return app.store.addJournal({ garden_id: g.id, kind: fd.get("kind"), note: fd.get("note") || "", data, ts: new Date(fd.get("ts")).toISOString() });
    });
  const sync = () => dform.querySelectorAll("[data-for]").forEach((el) => (el.hidden = !el.dataset.for.split(" ").includes(dform.kind.value)));
  dform.kind.onchange = sync; sync();
  const e = await p;
  if (e) { hydro.journal.unshift(e); hydro.journal.sort((a, b) => new Date(b.ts) - new Date(a.ts)); toast("Tersimpan di jurnal"); hydroRender(); }
}

async function gardenDialog(existing) {
  const g = existing ? structuredClone(existing) : newGarden();
  const devOpts = (role) => {
    const kind = HYDRO_ROLES[role].kind;
    const list = [...app.devices.values()].filter((d) => (kind === "switch" ? ["switch", "dimmer"] : ["sensor"]).includes(d.kind));
    return `<option value="">– tidak ada –</option>` + list.map((d) => opt(d.id, d.name, g.devices?.[role])).join("");
  };
  const rng = (role, label, step) => `<div><label>${label} min</label><input name="${role}_min" type="number" step="${step}" value="${g[role][0]}" required /></div>
    <div><label>${label} maks</label><input name="${role}_max" type="number" step="${step}" value="${g[role][1]}" required /></div>`;
  const p = openDialog(`<h2>${existing ? "Atur" : "Tambah"} kebun</h2>
    <div class="row"><div><label>Nama kebun</label><input name="name" required value="${esc(g.name)}" /></div>
      <div><label>Tanaman</label><select name="plant">${Object.entries(PLANTS).map(([k, x]) => `<option value="${k}" ${k === g.plant ? "selected" : ""}>${x.label}</option>`).join("")}</select></div></div>
    <p class="note">Batas di bawah terisi otomatis dari tanaman yang dipilih, dan bisa diubah sendiri. Notifikasi Telegram dikirim saat nilai keluar batas.</p>
    <div class="row">${rng("ph", "pH", "0.1")}</div>
    <div class="row">${rng("tds", "TDS ppm", "10")}</div>
    <div class="row">${rng("water_temp", "Suhu air °C", "0.5")}</div>
    <div class="row"><div><label>Peringatan tandon di bawah (%)</label><input name="level_low" type="number" min="0" max="100" value="${g.level_low}" /></div>
      <div><label>Aliran pompa minimal (L/min)</label><input name="flow_min" type="number" min="0" step="0.1" value="${g.flow_min}" /></div></div>
    <h3>Perangkat</h3>
    <div class="row"><div><label>Prefix topic ESP32 kebun</label><input name="prefix" value="${esc(g.prefix || "rumah/kebun")}" /></div>
      <div style="align-self:end"><button class="btn small" value="create" formnovalidate>${svgIcon("chip")} Buat perangkat dari ESP32 kebun</button></div></div>
    <div class="h-roles">${Object.entries(HYDRO_ROLES).map(([r, x]) => `<div><label>${x.label}</label><select name="dev_${r}">${devOpts(r)}</select></div>`).join("")}</div>
    <div class="footer">${existing ? `<button class="btn danger" value="delete" formnovalidate>Hapus kebun</button>` : ""}<button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn primary" value="ok">Simpan</button></div>`,
    async (fd, action) => {
      if (action === "create") { await createGardenDevices(fd.get("prefix") || "rumah/kebun"); return undefined; }
      if (action === "delete") return "delete";
      Object.assign(g, {
        name: fd.get("name").trim(), plant: fd.get("plant"), prefix: fd.get("prefix"),
        ph: [Number(fd.get("ph_min")), Number(fd.get("ph_max"))], tds: [Number(fd.get("tds_min")), Number(fd.get("tds_max"))],
        water_temp: [Number(fd.get("water_temp_min")), Number(fd.get("water_temp_max"))],
        level_low: Number(fd.get("level_low")), flow_min: Number(fd.get("flow_min")),
        devices: Object.fromEntries(Object.keys(HYDRO_ROLES).map((r) => [r, fd.get("dev_" + r) || undefined]).filter(([, v]) => v)),
      });
      return "ok";
    });
  dform.plant.onchange = () => {
    const x = PLANTS[dform.plant.value];
    dform.ph_min.value = x.ph[0]; dform.ph_max.value = x.ph[1]; dform.tds_min.value = x.tds[0]; dform.tds_max.value = x.tds[1];
  };
  const res = await p;
  if (!res) return;
  const gardens = (hydro.cfg.gardens ||= []);
  try {
    if (res === "delete") {
      hydro.cfg.gardens = gardens.filter((x) => x.id !== g.id);
      hydro.gardenId = null;
    } else {
      const i = gardens.findIndex((x) => x.id === g.id);
      if (i >= 0) gardens[i] = g; else gardens.push(g);
      hydro.gardenId = g.id;
      await applyGardenAlerts(g);
    }
    hydro.cfg = await app.store.saveHydro(hydro.cfg);
    toast(res === "delete" ? "Kebun dihapus" : "Kebun disimpan, batas peringatan sensor diperbarui");
  } catch (e) { alertMsg(e.message); }
  hydroRender();
}

// Tulis batas peringatan profil tanaman ke konfigurasi sensor, supaya server mengirim notifikasi.
async function applyGardenAlerts(g) {
  for (const role of ["ph", "tds", "water_temp", "level", "flow"]) {
    const d = roleDev(g, role);
    if (!d) continue;
    const [min, max] = roleRange(g, role);
    const config = { ...d.config, alert_min: min ?? undefined, alert_max: max ?? undefined, alert_low_msg: ALERT_MSGS[role][0] || undefined, alert_high_msg: ALERT_MSGS[role][1] || undefined };
    if (d.driver === "mqtt" && config.offline_minutes == null) config.offline_minutes = 10;
    for (const k of Object.keys(config)) if (config[k] === undefined) delete config[k];
    const saved = await app.store.updateDevice(d.id, { name: d.name, kind: d.kind, driver: d.driver, config });
    app.devices.set(saved.id, saved);
  }
}

// Buat perangkat MQTT yang cocok dengan firmware/esp32-hidroponik, lalu pilih di form.
async function createGardenDevices(prefix) {
  prefix = prefix.replace(/\/+$/, "");
  const avail = `rumah/esp32-kebun/status`;
  let made = 0;
  for (const [role, x] of Object.entries(HYDRO_ROLES)) {
    const sel = dform.querySelector(`[name="dev_${role}"]`);
    if (sel.value) continue;
    const config = x.kind === "sensor"
      ? { preset: "esp32", state_topic: `${prefix}/state`, value_path: x.path, unit: x.unit, icon: x.icon, color: x.color, availability_topic: avail }
      : { preset: "esp32", command_topic: `${prefix}/${x.topic}/set`, state_topic: `${prefix}/${x.topic}/state`, payload_on: "1", payload_off: "0", icon: x.icon, color: x.color, availability_topic: avail };
    const d = await app.store.createDevice({ name: x.label, kind: x.kind, driver: "mqtt", config });
    app.devices.set(d.id, d);
    sel.insertAdjacentHTML("beforeend", opt(d.id, d.name, d.id));
    sel.value = d.id;
    made++;
  }
  toast(made ? `${made} perangkat dibuat. Tekan Simpan.` : "Semua peran sudah punya perangkat");
}
