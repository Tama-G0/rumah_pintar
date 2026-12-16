use serde_json::Value;
use sqlx::PgPool;
use std::sync::Arc;
use tokio::sync::{broadcast, RwLock};
use uuid::Uuid;

use crate::models::{Device, Event, LogEntry};

#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub events: broadcast::Sender<Event>,
    pub mqtt: Arc<RwLock<Option<rumqttc::AsyncClient>>>,
    pub http: reqwest::Client,
    pub zigbee: Arc<RwLock<crate::zigbee::ZigbeeState>>,
}

impl AppState {
    pub fn new(db: PgPool) -> Self {
        let (events, _) = broadcast::channel(256);
        Self {
            db,
            events,
            mqtt: Arc::new(RwLock::new(None)),
            zigbee: Default::default(),
            http: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(10))
                .build()
                .expect("http client"),
        }
    }

    pub async fn get_device(&self, id: Uuid) -> sqlx::Result<Option<Device>> {
        sqlx::query_as::<_, Device>("SELECT * FROM devices WHERE id = $1")
            .bind(id)
            .fetch_optional(&self.db)
            .await
    }

    /// Gabungkan `patch` ke state perangkat, simpan riwayat, dan siarkan ke browser.
    pub async fn apply_state(&self, id: Uuid, patch: Value) -> sqlx::Result<Option<Device>> {
        let before = self.get_device(id).await?;
        let device = sqlx::query_as::<_, Device>(
            "UPDATE devices SET state = state || $2, updated_at = now() WHERE id = $1 RETURNING *",
        )
        .bind(id)
        .bind(&patch)
        .fetch_optional(&self.db)
        .await?;
        if let Some(d) = &device {
            sqlx::query("INSERT INTO device_history (device_id, value) VALUES ($1, $2)")
                .bind(id)
                .bind(&patch)
                .execute(&self.db)
                .await?;
            let _ = self.events.send(Event::DeviceUpdated { device: d.clone() });
            // Data baru masuk: perangkat yang tadinya offline (karena lama tidak lapor) dianggap online lagi.
            if d.state.get("available") == Some(&Value::Bool(false)) && d.cfg_str("availability_topic").is_none() {
                self.set_available(d, true, "data masuk lagi").await;
            }
            // Catat perubahan nyala/mati ke log kejadian.
            let was = before.as_ref().and_then(|b| b.state.get("on").cloned());
            if let Some(now) = d.state.get("on").and_then(Value::as_bool) {
                if was.and_then(|w| w.as_bool()) != Some(now) {
                    let word = if d.kind == "binary_sensor" {
                        let class = d.cfg_str("device_class").unwrap_or("generic");
                        match (class, now) {
                            ("door" | "window", true) => "terbuka",
                            ("door" | "window", false) => "tertutup",
                            ("motion", true) => "mendeteksi gerakan",
                            ("motion", false) => "tidak ada gerakan",
                            ("leak", true) => "mendeteksi kebocoran air",
                            ("smoke", true) => "mendeteksi asap",
                            (_, true) => "aktif",
                            (_, false) => "normal",
                        }
                    } else if now {
                        "menyala"
                    } else {
                        "mati"
                    };
                    let msg = format!("{} {word}", d.name);
                    self.log("state", &msg, None, Some(d.id)).await;
                }
            }
        }
        Ok(device)
    }

    /// Tandai perangkat online/offline tanpa menulis riwayat. Kirim notifikasi saat berubah.
    pub async fn set_available(&self, d: &Device, online: bool, why: &str) {
        {
            let was = d.state.get("available").and_then(Value::as_bool).unwrap_or(true);
            let res = sqlx::query_as::<_, Device>(
                "UPDATE devices SET state = state || jsonb_build_object('available', $2::bool) WHERE id=$1 RETURNING *",
            )
            .bind(d.id)
            .bind(online)
            .fetch_optional(&self.db)
            .await;
            let Ok(Some(updated)) = res else { return };
            let _ = self.events.send(Event::DeviceUpdated { device: updated });
            if was == online {
                return;
            }
            let msg = if online {
                format!("✅ {} online lagi ({why})", d.name)
            } else {
                format!("⚠️ {} offline ({why})", d.name)
            };
            self.log("alert", &msg, None, Some(d.id)).await;
            if d.config.get("notify_offline").and_then(Value::as_bool).unwrap_or(true) {
                let _ = crate::notify::send(self, &msg, None).await;
            }
        }
    }

    /// Simpan satu baris log kejadian dan kirim ke browser.
    pub async fn log(&self, kind: &str, message: &str, username: Option<&str>, device_id: Option<Uuid>) {
        let res = sqlx::query_as::<_, LogEntry>(
            "INSERT INTO event_log (kind, message, username, device_id) VALUES ($1,$2,$3,$4) RETURNING *",
        )
        .bind(kind)
        .bind(message)
        .bind(username)
        .bind(device_id)
        .fetch_one(&self.db)
        .await;
        match res {
            Ok(entry) => {
                let _ = self.events.send(Event::Log { entry });
            }
            Err(e) => tracing::warn!("gagal menulis log: {e}"),
        }
    }

    pub async fn setting(&self, key: &str) -> Option<Value> {
        sqlx::query_scalar::<_, Value>("SELECT value FROM settings WHERE key=$1")
            .bind(key)
            .fetch_optional(&self.db)
            .await
            .ok()
            .flatten()
    }

    pub async fn setting_str(&self, key: &str) -> Option<String> {
        self.setting(key).await.and_then(|v| v.as_str().map(String::from)).filter(|s| !s.is_empty())
    }

    pub async fn set_setting(&self, key: &str, value: &Value) -> sqlx::Result<()> {
        sqlx::query("INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value")
            .bind(key)
            .bind(value)
            .execute(&self.db)
            .await?;
        Ok(())
    }

    /// Lokasi rumah (lintang, bujur) untuk jadwal matahari dan sholat. Bawaan: Jakarta.
    pub async fn location(&self) -> (f64, f64) {
        let v = self.setting("location").await.unwrap_or(Value::Null);
        let lat = v.get("lat").and_then(Value::as_f64).unwrap_or(-6.2088);
        let lng = v.get("lng").and_then(Value::as_f64).unwrap_or(106.8456);
        (lat, lng)
    }

    pub async fn home_mode(&self) -> String {
        self.setting_str("home_mode").await.unwrap_or_else(|| "home".into())
    }

    pub async fn set_home_mode(&self, mode: &str, user: Option<&str>) -> sqlx::Result<()> {
        if self.home_mode().await == mode {
            return Ok(());
        }
        self.set_setting("home_mode", &Value::String(mode.into())).await?;
        let _ = self.events.send(Event::ModeChanged { mode: mode.into() });
        self.log("mode", &format!("Mode rumah: {}", mode_label(mode)), user, None).await;
        Ok(())
    }

    /// Zona waktu rumah untuk otomasi berbasis jam dan laporan harian.
    pub fn tz(&self) -> chrono_tz::Tz {
        std::env::var("TIMEZONE").ok().and_then(|t| t.parse().ok()).unwrap_or(chrono_tz::Asia::Jakarta)
    }
}

pub const MODES: &[&str] = &["home", "away", "night", "vacation"];

pub fn mode_label(m: &str) -> &str {
    match m {
        "home" => "Di rumah",
        "away" => "Pergi",
        "night" => "Tidur",
        "vacation" => "Liburan",
        other => other,
    }
}
