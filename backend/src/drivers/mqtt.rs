use anyhow::{Context, Result};
use rumqttc::{AsyncClient, Event, MqttOptions, Packet, QoS};
use serde_json::Value;
use std::time::Duration;

use super::{command_value, parse_payload, render_template};
use crate::{models::Device, state::AppState};

/// Hubungkan ke broker MQTT jika `MQTT_HOST` di-set (misal Mosquitto di PC).
pub async fn start(s: AppState) {
    let Ok(host) = std::env::var("MQTT_HOST") else {
        tracing::info!("MQTT_HOST tidak di-set, driver MQTT nonaktif");
        return;
    };
    let port = std::env::var("MQTT_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(1883);
    let mut opts = MqttOptions::new("rumah-pintar", host.clone(), port);
    opts.set_keep_alive(Duration::from_secs(30));
    if let (Ok(u), Ok(p)) = (std::env::var("MQTT_USER"), std::env::var("MQTT_PASSWORD")) {
        opts.set_credentials(u, p);
    }
    let (client, mut eventloop) = AsyncClient::new(opts, 100);
    *s.mqtt.write().await = Some(client);
    tracing::info!("menghubungkan ke MQTT {host}:{port}");

    tokio::spawn(async move {
        loop {
            match eventloop.poll().await {
                Ok(Event::Incoming(Packet::ConnAck(_))) => {
                    tracing::info!("MQTT terhubung");
                    subscribe_all(&s).await;
                    crate::zigbee::subscribe(&s).await;
                }
                Ok(Event::Incoming(Packet::Publish(p))) => {
                    let payload = String::from_utf8_lossy(&p.payload).to_string();
                    handle_message(&s, &p.topic, &payload).await;
                }
                Ok(_) => {}
                Err(e) => {
                    tracing::warn!("MQTT error: {e}, mencoba lagi 5 detik");
                    tokio::time::sleep(Duration::from_secs(5)).await;
                }
            }
        }
    });
}

async fn subscribe_all(s: &AppState) {
    let devices = sqlx::query_as::<_, Device>("SELECT * FROM devices WHERE driver='mqtt'")
        .fetch_all(&s.db)
        .await
        .unwrap_or_default();
    for d in devices {
        subscribe_device(s, &d).await;
    }
}

pub async fn subscribe_device(s: &AppState, d: &Device) {
    let Some(c) = s.mqtt.read().await.as_ref().cloned() else { return };
    for topic in [d.cfg_str("state_topic"), d.cfg_str("availability_topic")].into_iter().flatten() {
        if let Err(e) = c.subscribe(topic, QoS::AtLeastOnce).await {
            tracing::warn!("gagal subscribe {topic}: {e}");
        }
    }
}

async fn handle_message(s: &AppState, topic: &str, payload: &str) {
    if crate::zigbee::handle(s, topic, payload).await {
        return;
    }
    let avail = sqlx::query_as::<_, Device>(
        "SELECT * FROM devices WHERE driver='mqtt' AND config->>'availability_topic' = $1",
    )
    .bind(topic)
    .fetch_all(&s.db)
    .await
    .unwrap_or_default();
    for d in avail {
        if let Some(online) = super::parse_availability(payload) {
            s.set_available(&d, online, "status dari perangkat").await;
        }
    }
    let devices = sqlx::query_as::<_, Device>(
        "SELECT * FROM devices WHERE driver='mqtt' AND config->>'state_topic' = $1",
    )
    .bind(topic)
    .fetch_all(&s.db)
    .await
    .unwrap_or_default();
    for d in devices {
        if let Some(patch) = parse_payload(&d, payload) {
            let _ = s.apply_state(d.id, patch).await;
        }
    }
}

/// Kirim pesan MQTT bebas (dipakai Zigbee2MQTT bridge request).
pub async fn publish(s: &AppState, topic: &str, payload: String) -> Result<()> {
    let guard = s.mqtt.read().await;
    let client = guard.as_ref().context("MQTT belum dikonfigurasi (set MQTT_HOST)")?;
    client.publish(topic, QoS::AtLeastOnce, false, payload).await?;
    Ok(())
}

pub async fn send(s: &AppState, d: &Device, patch: &Value) -> Result<Option<Device>> {
    let topic = d.cfg_str("command_topic").context("config.command_topic belum diisi")?;
    let value = command_value(d, patch);
    let payload = match d.cfg_str("command_template") {
        Some(tpl) => render_template(tpl, &value),
        None => value,
    };
    let guard = s.mqtt.read().await;
    let client = guard.as_ref().context("MQTT belum dikonfigurasi (set MQTT_HOST)")?;
    client.publish(topic, QoS::AtLeastOnce, false, payload).await?;
    drop(guard);
    // Tanpa state_topic kita tidak tahu state asli, jadi anggap perintah berhasil.
    if d.cfg_str("state_topic").is_none() {
        return Ok(s.apply_state(d.id, patch.clone()).await?);
    }
    Ok(None)
}
