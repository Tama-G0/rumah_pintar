use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path, State,
    },
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    drivers,
    models::{Device, DeviceInput, Event, HistoryPoint, DRIVERS, KINDS},
    state::AppState,
};

pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/api/health", get(|| async { Json(json!({ "ok": true, "mode": "server" })) }))
        .route("/api/devices", get(list_devices).post(create_device))
        .route(
            "/api/devices/{id}",
            get(get_device).put(update_device).delete(delete_device),
        )
        .route("/api/devices/{id}/command", post(command))
        .route("/api/devices/{id}/history", get(history))
        .route("/api/dashboard", get(get_dashboard).put(put_dashboard))
        .route("/api/ws", get(ws_handler))
        .with_state(state)
}

pub struct ApiError(StatusCode, String);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

impl<E: std::fmt::Display> From<E> for ApiError {
    fn from(e: E) -> Self {
        ApiError(StatusCode::INTERNAL_SERVER_ERROR, e.to_string())
    }
}

type ApiResult<T> = Result<Json<T>, ApiError>;

fn bad(msg: impl Into<String>) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, msg.into())
}
fn not_found() -> ApiError {
    ApiError(StatusCode::NOT_FOUND, "perangkat tidak ditemukan".into())
}

fn validate(input: &DeviceInput) -> Result<(), ApiError> {
    if input.name.trim().is_empty() {
        return Err(bad("nama wajib diisi"));
    }
    if !KINDS.contains(&input.kind.as_str()) {
        return Err(bad(format!("kind harus salah satu dari {KINDS:?}")));
    }
    if (input.kind == "camera") != (input.driver == "stream") {
        return Err(bad("kamera harus memakai driver stream, dan driver stream hanya untuk kamera"));
    }
    if !DRIVERS.contains(&input.driver.as_str()) {
        return Err(bad(format!("driver harus salah satu dari {DRIVERS:?}")));
    }
    Ok(())
}

fn initial_state(kind: &str, config: &Value) -> Value {
    match kind {
        "switch" => json!({ "on": false }),
        "dimmer" => json!({ "on": false, "level": 0 }),
        "camera" => json!({}),
        _ => json!({ "value": null, "unit": config.get("unit").cloned().unwrap_or(json!("")) }),
    }
}

async fn list_devices(State(s): State<AppState>) -> ApiResult<Vec<Device>> {
    let rows = sqlx::query_as::<_, Device>("SELECT * FROM devices ORDER BY created_at")
        .fetch_all(&s.db)
        .await?;
    Ok(Json(rows))
}

async fn get_device(State(s): State<AppState>, Path(id): Path<Uuid>) -> ApiResult<Device> {
    s.get_device(id).await?.map(Json).ok_or_else(not_found)
}

async fn create_device(State(s): State<AppState>, Json(input): Json<DeviceInput>) -> ApiResult<Device> {
    validate(&input)?;
    let config = if input.config.is_object() { input.config } else { json!({}) };
    let device = sqlx::query_as::<_, Device>(
        "INSERT INTO devices (id, name, kind, driver, config, state) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
    )
    .bind(Uuid::new_v4())
    .bind(input.name.trim())
    .bind(&input.kind)
    .bind(&input.driver)
    .bind(&config)
    .bind(initial_state(&input.kind, &config))
    .fetch_one(&s.db)
    .await?;
    drivers::on_device_changed(&s, &device).await;
    let _ = s.events.send(Event::DeviceUpdated { device: device.clone() });
    Ok(Json(device))
}

async fn update_device(
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
    Json(input): Json<DeviceInput>,
) -> ApiResult<Device> {
    validate(&input)?;
    let config = if input.config.is_object() { input.config } else { json!({}) };
    let device = sqlx::query_as::<_, Device>(
        "UPDATE devices SET name=$2, kind=$3, driver=$4, config=$5, updated_at=now() WHERE id=$1 RETURNING *",
    )
    .bind(id)
    .bind(input.name.trim())
    .bind(&input.kind)
    .bind(&input.driver)
    .bind(&config)
    .fetch_optional(&s.db)
    .await?
    .ok_or_else(not_found)?;
    drivers::on_device_changed(&s, &device).await;
    let _ = s.events.send(Event::DeviceUpdated { device: device.clone() });
    Ok(Json(device))
}

async fn delete_device(State(s): State<AppState>, Path(id): Path<Uuid>) -> ApiResult<Value> {
    let res = sqlx::query("DELETE FROM devices WHERE id=$1").bind(id).execute(&s.db).await?;
    if res.rows_affected() == 0 {
        return Err(not_found());
    }
    let _ = s.events.send(Event::DeviceDeleted { id });
    Ok(Json(json!({ "deleted": id })))
}

/// Body contoh: {"on": true} atau {"level": 70}
async fn command(
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
    Json(cmd): Json<Value>,
) -> ApiResult<Device> {
    let device = s.get_device(id).await?.ok_or_else(not_found)?;
    if device.kind == "sensor" || device.kind == "camera" {
        return Err(bad("sensor dan kamera tidak bisa diberi perintah"));
    }
    if !cmd.is_object() {
        return Err(bad("perintah harus berupa objek JSON"));
    }
    let updated = drivers::send_command(&s, &device, &cmd)
        .await
        .map_err(|e| ApiError(StatusCode::BAD_GATEWAY, e.to_string()))?;
    Ok(Json(updated.unwrap_or(device)))
}

async fn history(State(s): State<AppState>, Path(id): Path<Uuid>) -> ApiResult<Vec<HistoryPoint>> {
    let mut rows = sqlx::query_as::<_, HistoryPoint>(
        "SELECT value, recorded_at FROM device_history WHERE device_id=$1 ORDER BY recorded_at DESC LIMIT 200",
    )
    .bind(id)
    .fetch_all(&s.db)
    .await?;
    rows.reverse();
    Ok(Json(rows))
}

async fn get_dashboard(State(s): State<AppState>) -> ApiResult<Value> {
    let layout: Option<Value> = sqlx::query_scalar("SELECT layout FROM dashboards WHERE id='default'")
        .fetch_optional(&s.db)
        .await?;
    Ok(Json(json!({ "layout": layout.unwrap_or(json!([])) })))
}

async fn put_dashboard(State(s): State<AppState>, Json(body): Json<Value>) -> ApiResult<Value> {
    let layout = body.get("layout").cloned().filter(Value::is_array).ok_or_else(|| bad("layout harus array"))?;
    sqlx::query(
        "INSERT INTO dashboards (id, layout) VALUES ('default', $1)
         ON CONFLICT (id) DO UPDATE SET layout = EXCLUDED.layout, updated_at = now()",
    )
    .bind(&layout)
    .execute(&s.db)
    .await?;
    let _ = s.events.send(Event::DashboardUpdated { layout: layout.clone() });
    Ok(Json(json!({ "layout": layout })))
}

async fn ws_handler(ws: WebSocketUpgrade, State(s): State<AppState>) -> Response {
    ws.on_upgrade(move |socket| ws_loop(socket, s))
}

async fn ws_loop(mut socket: WebSocket, s: AppState) {
    let mut rx = s.events.subscribe();
    loop {
        tokio::select! {
            ev = rx.recv() => match ev {
                Ok(ev) => {
                    let text = serde_json::to_string(&ev).unwrap_or_default();
                    if socket.send(Message::Text(text.into())).await.is_err() { break; }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => break,
            },
            msg = socket.recv() => match msg {
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                _ => {}
            }
        }
    }
}
