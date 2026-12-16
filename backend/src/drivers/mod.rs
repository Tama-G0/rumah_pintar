//! Driver perangkat. Setiap driver tahu cara mengirim perintah dan membaca state.
//!
//! - `virtual`: perangkat simulasi untuk uji coba tanpa hardware.
//! - `mqtt`   : ESP32/ESP8266, Tasmota, Zigbee2MQTT, ESPHome (MQTT), dll.
//! - `http`   : Shelly, ESPHome REST, atau perangkat apa pun yang punya URL.
//! - `stream` : kamera CCTV; stream diputar langsung di browser (lihat frontend/camera.js).
//!
//! Untuk menambah driver baru, buat file baru di folder ini lalu daftarkan di
//! `send_command`, `on_device_changed`, dan `start`.

pub mod http;
pub mod mqtt;
pub mod virtual_dev;

use anyhow::Result;
use serde_json::{json, Value};

use crate::{models::Device, state::AppState};

pub async fn start(s: AppState) {
    virtual_dev::start(s.clone());
    mqtt::start(s.clone()).await;
    http::start(s);
}

pub async fn send_command(s: &AppState, d: &Device, cmd: &Value) -> Result<Option<Device>> {
    if matches!(d.kind.as_str(), "sensor" | "binary_sensor") {
        anyhow::bail!("sensor tidak menerima perintah");
    }
    let patch = normalize_command(d, cmd);
    match d.driver.as_str() {
        "virtual" => Ok(s.apply_state(d.id, patch).await?),
        "mqtt" => mqtt::send(s, d, &patch).await,
        "http" => http::send(s, d, &patch).await,
        "stream" => anyhow::bail!("kamera tidak menerima perintah"),
        other => anyhow::bail!("driver tidak dikenal: {other}"),
    }
}

pub async fn on_device_changed(s: &AppState, d: &Device) {
    if d.driver == "mqtt" {
        mqtt::subscribe_device(s, d).await;
    }
}

/// Pastikan perintah hanya berisi field yang masuk akal untuk jenis perangkatnya.
fn normalize_command(d: &Device, cmd: &Value) -> Value {
    let mut out = json!({});
    if let Some(on) = cmd.get("on").and_then(Value::as_bool) {
        out["on"] = json!(on);
    }
    if d.kind == "dimmer" {
        if let Some(level) = cmd.get("level").and_then(Value::as_f64) {
            let level = level.clamp(0.0, 100.0).round() as i64;
            out["level"] = json!(level);
            if out.get("on").is_none() {
                out["on"] = json!(level > 0);
            }
        }
    }
    out
}

/// Ambil nilai dari JSON memakai path bertitik, misal "StatusSNS.AM2301.Temperature".
pub fn extract_path<'a>(v: &'a Value, path: &str) -> Option<&'a Value> {
    path.split('.').filter(|p| !p.is_empty()).try_fold(v, |cur, key| cur.get(key))
}

/// Ubah payload mentah (teks atau JSON) menjadi patch state sesuai jenis perangkat.
pub fn parse_payload(d: &Device, raw: &str) -> Option<Value> {
    let raw = raw.trim();
    let json_val: Option<Value> = serde_json::from_str(raw).ok();
    let val: Value = match (d.cfg_str("value_path"), &json_val) {
        (Some(path), Some(j)) => extract_path(j, path)?.clone(),
        (None, Some(j)) => j.clone(),
        _ => Value::String(raw.to_string()),
    };
    let on_word = d.cfg_str("payload_on").unwrap_or("ON");
    // `value_on` (misal "false" untuk sensor pintu Zigbee) menentukan nilai yang berarti aktif.
    let value_on = d.config.get("value_on").map(scalar_text).filter(|s| !s.is_empty());
    let as_bool = |v: &Value| if let Some(want) = &value_on { Some(scalar_text(v).eq_ignore_ascii_case(want)) } else { match v {
        Value::Bool(b) => Some(*b),
        Value::Number(n) => n.as_f64().map(|x| x > 0.0),
        Value::String(s) => Some(s.eq_ignore_ascii_case(on_word) || s == "1" || s.eq_ignore_ascii_case("true")),
        _ => None,
    } };
    let as_num = |v: &Value| match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.parse::<f64>().ok(),
        _ => None,
    };
    match d.kind.as_str() {
        "switch" | "binary_sensor" => Some(json!({ "on": as_bool(&val)? })),
        "dimmer" => {
            let level = as_num(&val)?;
            Some(json!({ "level": level, "on": level > 0.0 }))
        }
        _ => {
            let unit = d.config.get("unit").cloned().unwrap_or(json!(""));
            match as_num(&val) {
                Some(n) => Some(json!({ "value": n, "unit": unit })),
                None => Some(json!({ "value": val, "unit": unit })),
            }
        }
    }
}

/// Isi template seperti `{"POWER":"{{value}}"}` dengan nilai perintah.
pub fn command_value(d: &Device, patch: &Value) -> String {
    if d.kind == "dimmer" {
        if let Some(l) = patch.get("level") {
            return l.to_string();
        }
    }
    let on = patch.get("on").and_then(Value::as_bool).unwrap_or(false);
    if on {
        d.cfg_str("payload_on").unwrap_or("ON").to_string()
    } else {
        d.cfg_str("payload_off").unwrap_or("OFF").to_string()
    }
}

pub fn render_template(tpl: &str, value: &str) -> String {
    tpl.replace("{{value}}", value)
}

fn scalar_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.trim().to_string(),
        other => other.to_string(),
    }
}

/// Status online/offline dari topic availability (ESP32 LWT atau Zigbee2MQTT).
/// Menerima `online`/`offline`, `1`/`0`, `true`/`false`, atau JSON `{"state":"online"}`.
pub fn parse_availability(raw: &str) -> Option<bool> {
    let raw = raw.trim();
    let text = match serde_json::from_str::<Value>(raw) {
        Ok(Value::Object(o)) => o.get("state").map(scalar_text)?,
        Ok(v) => scalar_text(&v),
        Err(_) => raw.to_string(),
    };
    match text.to_lowercase().as_str() {
        "online" | "1" | "true" | "on" => Some(true),
        "offline" | "0" | "false" | "off" => Some(false),
        _ => None,
    }
}
