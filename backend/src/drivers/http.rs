use anyhow::{Context, Result};
use serde_json::Value;
use std::time::Duration;

use super::{command_value, parse_payload, render_template};
use crate::{models::Device, state::AppState};

/// Polling `state_url` semua perangkat HTTP tiap `HTTP_POLL_SECONDS` (default 10).
pub fn start(s: AppState) {
    let secs = std::env::var("HTTP_POLL_SECONDS").ok().and_then(|v| v.parse().ok()).unwrap_or(10);
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(secs));
        loop {
            tick.tick().await;
            let devices = sqlx::query_as::<_, Device>(
                "SELECT * FROM devices WHERE driver='http' AND coalesce(config->>'state_url','') <> ''",
            )
            .fetch_all(&s.db)
            .await
            .unwrap_or_default();
            for d in devices {
                if let Err(e) = poll(&s, &d).await {
                    tracing::debug!("poll {} gagal: {e}", d.name);
                }
            }
        }
    });
}

async fn poll(s: &AppState, d: &Device) -> Result<()> {
    let url = d.cfg_str("state_url").context("state_url kosong")?;
    let body = s.http.get(url).send().await?.error_for_status()?.text().await?;
    if let Some(patch) = parse_payload(d, &body) {
        // Hanya simpan jika berubah, supaya riwayat tidak penuh data yang sama.
        let changed = patch
            .as_object()
            .map(|o| o.iter().any(|(k, v)| d.state.get(k) != Some(v)))
            .unwrap_or(true);
        if changed {
            s.apply_state(d.id, patch).await?;
        }
    }
    Ok(())
}

/// Kirim perintah. `command_url` dan `command_body` boleh memakai `{{value}}`.
/// Contoh Shelly: command_url = "http://192.168.1.20/relay/0?turn={{value}}", payload_on="on", payload_off="off".
pub async fn send(s: &AppState, d: &Device, patch: &Value) -> Result<Option<Device>> {
    let url_tpl = d.cfg_str("command_url").context("config.command_url belum diisi")?;
    let value = command_value(d, patch);
    let url = render_template(url_tpl, &value);
    let method = d.cfg_str("method").unwrap_or("GET").to_uppercase();
    let req = match method.as_str() {
        "POST" => s.http.post(&url),
        "PUT" => s.http.put(&url),
        _ => s.http.get(&url),
    };
    let req = match d.cfg_str("command_body") {
        Some(tpl) => req.header("content-type", "application/json").body(render_template(tpl, &value)),
        None => req,
    };
    req.send().await?.error_for_status()?;
    Ok(s.apply_state(d.id, patch.clone()).await?)
}
