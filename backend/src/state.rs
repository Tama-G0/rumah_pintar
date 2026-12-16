use serde_json::Value;
use sqlx::PgPool;
use std::sync::Arc;
use tokio::sync::{broadcast, RwLock};
use uuid::Uuid;

use crate::models::{Device, Event};

#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub events: broadcast::Sender<Event>,
    pub mqtt: Arc<RwLock<Option<rumqttc::AsyncClient>>>,
    pub http: reqwest::Client,
}

impl AppState {
    pub fn new(db: PgPool) -> Self {
        let (events, _) = broadcast::channel(256);
        Self {
            db,
            events,
            mqtt: Arc::new(RwLock::new(None)),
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
        }
        Ok(device)
    }
}
