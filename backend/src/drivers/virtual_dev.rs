use rand::Rng;
use serde_json::{json, Value};
use std::time::Duration;

use crate::{models::Device, state::AppState};

/// Sensor virtual bergerak acak tiap 5 detik supaya dashboard terlihat hidup.
pub fn start(s: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(5));
        loop {
            tick.tick().await;
            let Ok(devices) = sqlx::query_as::<_, Device>(
                "SELECT * FROM devices WHERE driver='virtual' AND kind='sensor'",
            )
            .fetch_all(&s.db)
            .await
            else {
                continue;
            };
            for d in devices {
                let min = d.config.get("min").and_then(Value::as_f64).unwrap_or(20.0);
                let max = d.config.get("max").and_then(Value::as_f64).unwrap_or(30.0);
                let cur = d.state.get("value").and_then(Value::as_f64).unwrap_or((min + max) / 2.0);
                let step = (max - min) * 0.05;
                let next = (cur + rand::thread_rng().gen_range(-step..=step)).clamp(min, max);
                let next = (next * 10.0).round() / 10.0;
                let unit = d.config.get("unit").cloned().unwrap_or(json!(""));
                let _ = s.apply_state(d.id, json!({ "value": next, "unit": unit })).await;
            }
        }
    });
}
