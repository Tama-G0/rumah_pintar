use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

/// Jenis perangkat yang didukung dashboard.
/// `binary_sensor`: sensor dua keadaan (pintu, gerak, kebocoran air, asap).
pub const KINDS: &[&str] = &["switch", "dimmer", "sensor", "binary_sensor", "camera"];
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

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct LogEntry {
    pub id: i64,
    pub ts: DateTime<Utc>,
    pub kind: String,
    pub message: String,
    pub username: Option<String>,
    pub device_id: Option<Uuid>,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Dashboard {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub position: i32,
    pub layout: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Automation {
    pub id: Uuid,
    pub name: String,
    pub enabled: bool,
    pub trigger: Value,
    pub conditions: Value,
    pub actions: Value,
    pub last_run: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Scene {
    pub id: Uuid,
    pub name: String,
    pub icon: String,
    pub color: String,
    pub actions: Value,
}

/// Pesan yang dikirim ke browser lewat WebSocket.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    DeviceUpdated { device: Device },
    DeviceDeleted { id: Uuid },
    DashboardUpdated { id: String, layout: Value },
    DashboardsChanged,
    Log { entry: LogEntry },
    Notification { message: String },
    ModeChanged { mode: String },
    ZigbeeChanged,
}
