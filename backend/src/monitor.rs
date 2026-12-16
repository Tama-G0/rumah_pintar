//! Peringatan otomatis:
//! - perangkat offline: lewat topic availability (ESP32 LWT / Zigbee2MQTT), atau karena tidak
//!   mengirim data selama `config.offline_minutes` menit;
//! - nilai tidak wajar: sensor di atas `config.alert_max` atau di bawah `config.alert_min`
//!   (misalnya daya listrik melonjak di atas 2000 W).

use std::collections::HashMap;
use std::time::Duration;

use serde_json::Value;
use uuid::Uuid;

use crate::{
    models::{Device, Event},
    notify,
    state::AppState,
};

fn num(v: Option<&Value>) -> Option<f64> {
    match v? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

/// "high", "low", atau None (normal).
pub fn level(d: &Device) -> Option<&'static str> {
    let v = d.state.get("value").and_then(Value::as_f64)?;
    if num(d.config.get("alert_max")).map(|m| v > m).unwrap_or(false) {
        return Some("high");
    }
    if num(d.config.get("alert_min")).map(|m| v < m).unwrap_or(false) {
        return Some("low");
    }
    None
}

pub fn start(s: AppState) {
    // Nilai tidak wajar: periksa setiap kali ada data baru.
    let s1 = s.clone();
    tokio::spawn(async move {
        let mut rx = s1.events.subscribe();
        let mut last: HashMap<Uuid, Option<&'static str>> = HashMap::new();
        loop {
            match rx.recv().await {
                Ok(Event::DeviceUpdated { device: d }) => {
                    if d.kind != "sensor" {
                        continue;
                    }
                    let now = level(&d);
                    let prev = last.insert(d.id, now).flatten();
                    if now == prev {
                        continue;
                    }
                    let unit = d.state.get("unit").and_then(Value::as_str).unwrap_or("");
                    let v = d.state.get("value").and_then(Value::as_f64).unwrap_or(0.0);
                    let custom = |k: &str| d.config.get(k).and_then(Value::as_str).filter(|x| !x.is_empty()).map(|x| format!("🚨 {}: {x} ({v} {unit})", d.name));
                    let msg = match now {
                        Some("high") if custom("alert_high_msg").is_some() => custom("alert_high_msg").unwrap(),
                        Some("low") if custom("alert_low_msg").is_some() => custom("alert_low_msg").unwrap(),
                        Some("high") => format!("🚨 {} terlalu tinggi: {v} {unit} (batas {} {unit})", d.name, num(d.config.get("alert_max")).unwrap_or(0.0)),
                        Some(_) => format!("🚨 {} terlalu rendah: {v} {unit} (batas {} {unit})", d.name, num(d.config.get("alert_min")).unwrap_or(0.0)),
                        None => format!("✅ {} kembali normal: {v} {unit}", d.name),
                    };
                    s1.log("alert", msg.trim(), None, Some(d.id)).await;
                    if now.is_some() {
                        let _ = notify::send(&s1, msg.trim(), None).await;
                    }
                }
                Ok(_) => {}
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => break,
            }
        }
    });

    // Offline karena lama tidak mengirim data.
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(60));
        loop {
            tick.tick().await;
            let list = sqlx::query_as::<_, Device>(
                "SELECT * FROM devices
                 WHERE (config->>'offline_minutes') ~ '^[0-9.]+$' AND (config->>'offline_minutes')::float8 > 0
                   AND coalesce((state->>'available')::bool, true)
                   AND updated_at < now() - make_interval(secs => (config->>'offline_minutes')::float8 * 60)",
            )
            .fetch_all(&s.db)
            .await
            .unwrap_or_default();
            for d in list {
                let mins = num(d.config.get("offline_minutes")).unwrap_or(0.0);
                s.set_available(&d, false, &format!("tidak ada data {mins} menit")).await;
            }
        }
    });
}
