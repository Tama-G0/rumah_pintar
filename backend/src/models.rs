use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

/// Jenis perangkat yang didukung dashboard.
pub const KINDS: &[&str] = &["switch", "dimmer", "sensor", "camera"];
/// Driver (cara berkomunikasi) yang didukung backend.
/// `stream` dipakai kamera CCTV: stream diputar langsung oleh browser (MJPEG, HLS, go2rtc).
pub const DRIVERS: &[&str] = &["virtual", "mqtt", "http", "stream"];

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Device {
    pub id: Uuid,
    pub name: String,
    pub kind: String,
    pub driver: String,
    pub config: Value,
    pub state: Value,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl Device {
    pub fn cfg_str(&self, key: &str) -> Option<&str> {
        self.config.get(key).and_then(Value::as_str).filter(|s| !s.is_empty())
    }
}

#[derive(Debug, Deserialize)]
pub struct DeviceInput {
    pub name: String,
    pub kind: String,
    pub driver: String,
    #[serde(default)]
    pub config: Value,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct HistoryPoint {
    pub value: Value,
    pub recorded_at: DateTime<Utc>,
}

/// Pesan yang dikirim ke browser lewat WebSocket.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    DeviceUpdated { device: Device },
    DeviceDeleted { id: Uuid },
    DashboardUpdated { layout: Value },
}
