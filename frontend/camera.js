// Kartu CCTV. Jenis stream yang didukung:
// - demo     : kamera simulasi (canvas) untuk mencoba tanpa kamera sungguhan
// - mjpeg    : URL MJPEG langsung, misal ESP32-CAM http://IP:81/stream
// - snapshot : URL gambar JPG yang di-refresh tiap N detik
// - hls      : URL .m3u8 (pakai hls.js bila browser tidak mendukung HLS bawaan)
// - go2rtc   : kamera RTSP (Hikvision, Dahua, Tapo, Ezviz, dll) lewat go2rtc, diputar dengan WebRTC/MSE
//
// Elemen video disimpan per kartu supaya stream tidak terputus saat dashboard digambar ulang.
const CAMERA_STREAMS = ["demo", "mjpeg", "snapshot", "hls", "go2rtc"];
const camCache = new Map(); // itemId -> { key, el, stop }

function camKey(dev) { return JSON.stringify([dev.id, dev.config?.stream, dev.config?.url, dev.config?.src, dev.config?.refresh]); }

function camError(box, msg) {
  let e = box.querySelector(".m-cam-error");
  if (!e) { e = document.createElement("div"); e.className = "m-cam-error"; box.appendChild(e); }
  e.innerHTML = `${svgIcon("videoOff")}<span>${esc(msg)}</span>`;
}

function mixedContent(url) {
  return location.protocol === "https:" && /^http:\/\//i.test(url || "");
}

function createCamMedia(dev) {
  const cfg = dev.config || {};
  const stream = cfg.stream || "demo";
  const box = document.createElement("div");
  box.className = "m-cam-media";
  let stop = () => {};
  if (stream !== "demo" && !cfg.url) { camError(box, "URL kamera belum diisi"); return { el: box, stop }; }
  if (stream !== "demo" && mixedContent(cfg.url)) {
    camError(box, "Browser memblokir kamera http:// di halaman https (GitHub Pages). Jalankan aplikasi di PC agar kamera lokal tampil.");
    return { el: box, stop };
  }
  if (stream === "demo") {
    const c = document.createElement("canvas");
    c.width = 640; c.height = 360;
    box.appendChild(c);
    stop = demoCamera(c, dev.name);
  } else if (stream === "mjpeg" || stream === "snapshot") {
    const img = document.createElement("img");
    img.alt = dev.name;
    img.onerror = () => { img.style.visibility = "hidden"; camError(box, "Kamera tidak bisa dihubungi"); };
    img.onload = () => { img.style.visibility = ""; box.querySelector(".m-cam-error")?.remove(); };
    const withTs = () => cfg.url + (cfg.url.includes("?") ? "&" : "?") + "_t=" + Date.now();
    img.src = stream === "snapshot" ? withTs() : cfg.url;
    box.appendChild(img);
    if (stream === "snapshot") {
      const t = setInterval(() => { img.src = withTs(); }, Math.max(1, Number(cfg.refresh) || 2) * 1000);
      stop = () => clearInterval(t);
    } else {
      stop = () => { img.src = ""; };
    }
  } else if (stream === "hls") {
    const v = document.createElement("video");
    Object.assign(v, { autoplay: true, muted: true, playsInline: true });
    v.onerror = () => camError(box, "Stream HLS gagal dimuat");
    box.appendChild(v);
    let hls = null;
    v.oncanplay = () => v.play().catch(() => {});
    if (v.canPlayType("application/vnd.apple.mpegurl")) v.src = cfg.url;
    else loadHls().then((Hls) => {
      if (!Hls?.isSupported()) return camError(box, "Browser tidak mendukung HLS");
      hls = new Hls({ liveDurationInfinity: true, lowLatencyMode: true });
      hls.on(Hls.Events.ERROR, (_e, data) => data.fatal && camError(box, "Stream HLS gagal dimuat"));
      hls.loadSource(cfg.url); hls.attachMedia(v);
    });
    stop = () => { hls?.destroy(); v.removeAttribute("src"); v.load(); };
  } else if (stream === "go2rtc") {
    const f = document.createElement("iframe");
    const base = cfg.url.replace(/\/$/, "");
    f.src = `${base}/stream.html?src=${encodeURIComponent(cfg.src || dev.name)}&mode=webrtc,mse,hls,mjpeg`;
    f.allow = "autoplay; fullscreen";
    f.title = dev.name;
    box.appendChild(f);
    stop = () => { f.src = "about:blank"; };
  }
  return { el: box, stop };
}

let hlsPromise = null;
function loadHls() {
  if (window.Hls) return Promise.resolve(window.Hls);
  hlsPromise ||= new Promise((res) => {
    const s = document.createElement("script");
    s.src = "vendor/hls.min.js"; s.onload = () => res(window.Hls); s.onerror = () => res(null);
    document.head.appendChild(s);
  });
  return hlsPromise;
}

// Kamera simulasi: ruangan, orang lewat, noise, dan cap waktu seperti CCTV.
function demoCamera(canvas, name) {
  const ctx = canvas.getContext("2d");
  let alive = true, last = 0;
  const draw = (t) => {
    if (!alive) return;
    requestAnimationFrame(draw);
    if (t - last < 66) return; // ~15 fps
    last = t;
    // Sesuaikan ukuran canvas dengan kartu, lalu gambar adegan 640x360 secara "cover".
    const cw = canvas.clientWidth || 640, chh = canvas.clientHeight || 360;
    const k = Math.min(1, 800 / cw);
    const CW = Math.round(cw * k), CH = Math.round(chh * k);
    if (canvas.width !== CW || canvas.height !== CH) { canvas.width = CW; canvas.height = CH; }
    const W = 640, H = 360, sc = Math.max(CW / W, CH / H);
    ctx.setTransform(sc, 0, 0, sc, (CW - W * sc) / 2, (CH - H * sc) / 2);
    // latar: dinding, lantai, pintu
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#3b4250"); g.addColorStop(0.62, "#2c323d"); g.addColorStop(0.62, "#4a4237"); g.addColorStop(1, "#2e2922");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#5a4b3a"; ctx.fillRect(420, 90, 110, 135);
    ctx.fillStyle = "#c9a96b"; ctx.beginPath(); ctx.arc(512, 160, 4, 0, 7); ctx.fill();
    ctx.fillStyle = "#6b7a8f"; ctx.fillRect(80, 80, 140, 80);
    ctx.fillStyle = "rgba(255,255,220,.12)"; ctx.fillRect(84, 84, 132, 72);
    // orang berjalan bolak-balik
    const cycle = (t / 9000) % 2, dir = cycle < 1 ? 1 : -1;
    const x = cycle < 1 ? -60 + cycle * (W + 120) : W + 60 - (cycle - 1) * (W + 120);
    const bob = Math.sin(t / 120) * 3;
    ctx.fillStyle = "#1a1d22";
    ctx.beginPath(); ctx.arc(x, 175 + bob, 16, 0, 7); ctx.fill();
    ctx.fillRect(x - 18, 192 + bob, 36, 70);
    const leg = Math.sin(t / 120) * 10 * dir;
    ctx.fillRect(x - 14 + leg, 262 + bob, 11, 50); ctx.fillRect(x + 3 - leg, 262 + bob, 11, 50);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // noise + vignette + cap waktu digambar pada ukuran canvas sebenarnya
    {
    const W = CW, H = CH;
    const img = ctx.getImageData(0, 0, W, H), d = img.data;
    for (let i = 0; i < d.length; i += 16) { const n = (Math.random() - 0.5) * 28; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    ctx.putImageData(img, 0, 0);
    const v = ctx.createRadialGradient(W / 2, H / 2, H / 3, W / 2, H / 2, W / 1.6);
    v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(0,0,0,.55)");
    ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
    // cap waktu
    const now = new Date();
    const stamp = now.toLocaleDateString("id-ID") + " " + now.toLocaleTimeString("id-ID");
    ctx.font = "600 16px ui-monospace, monospace";
    ctx.fillStyle = "rgba(0,0,0,.5)"; ctx.fillRect(W - 280, H - 34, 220, 24);
    ctx.fillStyle = "#fff"; ctx.fillText(stamp, W - 272, H - 16);
    ctx.fillText("CAM 01 · " + name.slice(0, 22), 14, H - 16);
    }
  };
  requestAnimationFrame(draw);
  return () => { alive = false; };
}

function renderCamera(item, dev) {
  const live = (dev.config?.stream || "demo") !== "demo" ? "LIVE" : "DEMO";
  return `<div class="m-cam" data-cam-item="${item.id}">
    <div class="m-cam-slot"></div>
    <div class="m-cam-top">
      <span class="m-cam-name">${svgIcon("cctv")}${esc(item.title || dev.name)}</span>
      <span class="m-cam-live"><i></i>${live}</span>
    </div>
    <button class="m-cam-full" data-act="cam-full" title="Layar penuh">${svgIcon("fullscreen")}</button>
  </div>`;
}

// Pasang ulang elemen stream setelah kartu digambar ulang.
function mountCameras() {
  const seen = new Set();
  document.querySelectorAll(".m-cam[data-cam-item]").forEach((wrap) => {
    const itemId = wrap.dataset.camItem;
    const item = app.layout.find((i) => i.id === itemId);
    const dev = app.devices.get(item?.deviceId);
    if (!dev) return;
    seen.add(itemId);
    let c = camCache.get(itemId);
    const key = camKey(dev);
    if (!c || c.key !== key) {
      c?.stop();
      c = { key, ...createCamMedia(dev) };
      camCache.set(itemId, c);
    }
    wrap.querySelector(".m-cam-slot").replaceWith(c.el);
  });
  for (const [id, c] of camCache) if (!seen.has(id)) { c.stop(); camCache.delete(id); }
}
