//! Integrasi Zigbee lewat Zigbee2MQTT.
//!
//! Zigbee2MQTT berjalan sebagai container terpisah (lihat docker-compose.yml, profile `zigbee`)
//! dan memakai broker MQTT yang sama. Aplikasi ini membaca daftar perangkat dari
//! `zigbee2mqtt/bridge/devices`, menyalakan mode pairing lewat
//! `zigbee2mqtt/bridge/request/permit_join`, dan perangkat Zigbee yang ditambahkan memakai
//! driver `mqtt` biasa (topic `zigbee2mqtt/<nama>` dan `zigbee2mqtt/<nama>/set`).

use axum::{extract::State, Extension, Json};
use rumqttc::QoS;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::{
    api::{bad, ApiError},
    auth::CurrentUser,
    drivers,
    models::{Device, Event},
    state::AppState,
};

#[derive(Default)]
pub struct ZigbeeState {
    /// "online" / "offline" dari `bridge/state`, None jika belum pernah terlihat.
    pub bridge: Option<String>,
    pub devices: Value,
    pub permit_join: bool,
    pub permit_join_end: Option<i64>,
    pub version: Option<String>,
}

pub fn base() -> String {
    std::env::var("Z2M_BASE_TOPIC").unwrap_or_else(|_| "zigbee2mqtt".into())
}

pub async fn subscribe(s: &AppState) {
    let Some(c) = s.mqtt.read().await.as_ref().cloned() else { return };
    let b = base();
    for t in ["state", "devices", "info", "event"] {
        let _ = c.subscribe(format!("{b}/bridge/{t}"), QoS::AtLeastOnce).await;
    }
}

/// Tangani pesan `zigbee2mqtt/bridge/...`. Mengembalikan true jika pesan sudah ditangani.
pub async fn handle(s: &AppState, topic: &str, payload: &str) -> bool {
    let prefix = format!("{}/bridge/", base());
    let Some(rest) = topic.strip_prefix(&prefix) else { return false };
    let v: Value = serde_json::from_str(payload).unwrap_or(Value::String(payload.to_string()));
    let mut z = s.zigbee.write().await;
    match rest {
        "state" => {
            let st = v.get("state").and_then(Value::as_str).or(v.as_str()).unwrap_or("offline");
            z.bridge = Some(st.to_string());
        }
        "devices" => {
            // Koordinator tidak perlu ditampilkan.
            let list: Vec<Value> = v.as_array().cloned().unwrap_or_default().into_iter().filter(|d| d["type"] != "Coordinator").collect();
            z.devices = Value::Array(list);
        }
        "info" => {
            z.permit_join = v.get("permit_join").and_then(Value::as_bool).unwrap_or(false);
            z.permit_join_end = v.get("permit_join_end").and_then(Value::as_i64);
            z.version = v.get("version").and_then(Value::as_str).map(String::from);
            if z.bridge.is_none() {
                z.bridge = Some("online".into());
            }
        }
        "event" => {
            let kind = v.get("type").and_then(Value::as_str).unwrap_or("");
            let name = v.pointer("/data/friendly_name").and_then(Value::as_str).unwrap_or("?").to_string();
            drop(z);
            let msg = match kind {
                "device_joined" => Some(format!("Perangkat Zigbee baru bergabung: {name}")),
                "device_interview" if v.pointer("/data/status").and_then(Value::as_str) == Some("successful") => {
                    Some(format!("Perangkat Zigbee siap dipakai: {name}"))
                }
                "device_leave" => Some(format!("Perangkat Zigbee keluar dari jaringan: {name}")),
                _ => None,
            };
            if let Some(m) = msg {
                s.log("zigbee", &m, None, None).await;
                let _ = s.events.send(Event::Notification { message: m });
            }
            let _ = s.events.send(Event::ZigbeeChanged);
            return true;
        }
        _ => return true,
    }
    drop(z);
    let _ = s.events.send(Event::ZigbeeChanged);
    true
}

/// Ringkasan untuk halaman Zigbee.
pub async fn status(State(s): State<AppState>) -> Result<Json<Value>, ApiError> {
    let mqtt = s.mqtt.read().await.is_some();
    let z = s.zigbee.read().await;
    let now = chrono::Utc::now().timestamp_millis();
    let permit = z.permit_join && z.permit_join_end.map(|e| e > now).unwrap_or(true);
    Ok(Json(json!({
        "mqtt": mqtt,
        "base_topic": base(),
        "bridge": z.bridge,
        "version": z.version,
        "permit_join": permit,
        "permit_join_end": if permit { z.permit_join_end } else { None },
        "devices": if z.devices.is_array() { z.devices.clone() } else { json!([]) },
    })))
}

async fn request(s: &AppState, what: &str, body: Value) -> Result<(), ApiError> {
    if s.zigbee.read().await.bridge.is_none() {
        return Err(bad("Zigbee2MQTT belum terdeteksi. Pastikan container zigbee2mqtt berjalan dan memakai broker MQTT yang sama."));
    }
    drivers::mqtt::publish(s, &format!("{}/bridge/request/{what}", base()), body.to_string())
        .await
        .map_err(|e| bad(e.to_string()))
}

#[derive(Deserialize)]
pub struct PermitInput {
    #[serde(default)]
    seconds: Option<i64>,
}

/// Mode pairing: izinkan perangkat baru bergabung selama `seconds` detik (0 untuk berhenti).
pub async fn permit_join(
    State(s): State<AppState>,
    Extension(u): Extension<CurrentUser>,
    Json(i): Json<PermitInput>,
) -> Result<Json<Value>, ApiError> {
    let secs = i.seconds.unwrap_or(120).clamp(0, 254);
    request(&s, "permit_join", json!({ "time": secs })).await?;
    {
        let mut z = s.zigbee.write().await;
        z.permit_join = secs > 0;
        z.permit_join_end = (secs > 0).then(|| chrono::Utc::now().timestamp_millis() + secs * 1000);
    }
    let msg = if secs > 0 { format!("Pairing Zigbee dibuka {secs} detik") } else { "Pairing Zigbee dihentikan".into() };
    s.log("zigbee", &msg, Some(&u.username), None).await;
    let _ = s.events.send(Event::ZigbeeChanged);
    Ok(Json(json!({ "ok": true, "seconds": secs })))
}

#[derive(Deserialize)]
pub struct RenameInput {
    from: String,
    to: String,
}

/// Ganti friendly name di Zigbee2MQTT dan sesuaikan topic perangkat yang sudah ditambahkan.
pub async fn rename(
    State(s): State<AppState>,
    Extension(u): Extension<CurrentUser>,
    Json(i): Json<RenameInput>,
) -> Result<Json<Value>, ApiError> {
    let to = i.to.trim();
    if to.is_empty() || to.contains('#') || to.contains('+') || to.ends_with('/') {
        return Err(bad("nama baru tidak valid"));
    }
    request(&s, "device/rename", json!({ "from": i.from, "to": to })).await?;
    let b = base();
    let devices = sqlx::query_as::<_, Device>("SELECT * FROM devices WHERE config->>'zigbee' = $1")
        .bind(&i.from)
        .fetch_all(&s.db)
        .await?;
    let old_prefix = format!("{b}/{}", i.from);
    let new_prefix = format!("{b}/{to}");
    for d in devices {
        let mut cfg = d.config.clone();
        cfg["zigbee"] = json!(to);
        for k in ["state_topic", "command_topic", "availability_topic"] {
            if let Some(t) = cfg.get(k).and_then(Value::as_str) {
                if let Some(rest) = t.strip_prefix(&old_prefix) {
                    cfg[k] = json!(format!("{new_prefix}{rest}"));
                }
            }
        }
        if let Some(updated) = sqlx::query_as::<_, Device>("UPDATE devices SET config=$2 WHERE id=$1 RETURNING *")
            .bind(d.id)
            .bind(&cfg)
            .fetch_optional(&s.db)
            .await?
        {
            drivers::on_device_changed(&s, &updated).await;
            let _ = s.events.send(Event::DeviceUpdated { device: updated });
        }
    }
    s.log("zigbee", &format!("Perangkat Zigbee {} diganti nama menjadi {to}", i.from), Some(&u.username), None).await;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct RemoveInput {
    id: String,
    #[serde(default)]
    force: bool,
}

pub async fn remove(
    State(s): State<AppState>,
    Extension(u): Extension<CurrentUser>,
    Json(i): Json<RemoveInput>,
) -> Result<Json<Value>, ApiError> {
    request(&s, "device/remove", json!({ "id": i.id, "force": i.force })).await?;
    s.log("zigbee", &format!("Perangkat Zigbee {} dikeluarkan dari jaringan", i.id), Some(&u.username), None).await;
    Ok(Json(json!({ "ok": true })))
}
