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
    auth::{self, CurrentUser},
    automations, drivers,
    models::{Automation, Dashboard, Device, DeviceInput, Event, HistoryPoint, LogEntry, Scene, DRIVERS, KINDS},
    notify,
    state::AppState,
};
use axum::{extract::Query, middleware, routing::put, Extension};
use serde::Deserialize;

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
        .route("/api/dashboards", get(list_dashboards).post(create_dashboard))
        .route("/api/dashboards/{id}", put(update_dashboard).delete(delete_dashboard))
        .route("/api/automations", get(list_automations).post(create_automation))
        .route("/api/automations/{id}", put(update_automation).delete(delete_automation))
        .route("/api/automations/{id}/run", post(run_automation))
        .route("/api/scenes", get(list_scenes).post(create_scene))
        .route("/api/scenes/{id}", put(update_scene).delete(delete_scene))
        .route("/api/scenes/{id}/run", post(run_scene))
        .route("/api/logs", get(logs))
        .route("/api/energy/{id}", get(energy))
        .route("/api/settings", get(get_settings).put(put_settings))
        .route("/api/notify/test", post(test_notify))
        .route("/api/mode", get(get_mode).put(put_mode))
        .route("/api/auth/status", get(auth::status))
        .route("/api/auth/setup", post(auth::setup))
        .route("/api/auth/login", post(auth::login))
        .route("/api/auth/logout", post(auth::logout))
        .route("/api/account/password", post(auth::change_password))
        .route("/api/ws", get(ws_handler))
        .layer(middleware::from_fn_with_state(state.clone(), auth::require_auth))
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
    s.log("device", &format!("Perangkat \"{}\" ditambahkan", device.name), None, Some(device.id)).await;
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
    Extension(user): Extension<CurrentUser>,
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
    let what = match (cmd.get("on").and_then(Value::as_bool), cmd.get("level")) {
        (_, Some(l)) => format!("{} diatur ke {}%", device.name, l),
        (Some(true), _) => format!("{} dinyalakan", device.name),
        (Some(false), _) => format!("{} dimatikan", device.name),
        _ => format!("Perintah ke {}", device.name),
    };
    s.log("command", &what, Some(&user.username), Some(device.id)).await;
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
    let _ = s.events.send(Event::DashboardUpdated { id: "default".into(), layout: layout.clone() });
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

// ---------- Halaman dashboard ----------
#[derive(Deserialize)]
struct DashboardInput {
    name: Option<String>,
    icon: Option<String>,
    position: Option<i32>,
    layout: Option<Value>,
}

async fn list_dashboards(State(s): State<AppState>) -> ApiResult<Vec<Dashboard>> {
    Ok(Json(
        sqlx::query_as::<_, Dashboard>("SELECT id,name,icon,position,layout FROM dashboards ORDER BY position, name")
            .fetch_all(&s.db)
            .await?,
    ))
}

async fn create_dashboard(State(s): State<AppState>, Json(i): Json<DashboardInput>) -> ApiResult<Dashboard> {
    let name = i.name.filter(|n| !n.trim().is_empty()).ok_or_else(|| bad("nama halaman wajib diisi"))?;
    let d = sqlx::query_as::<_, Dashboard>(
        "INSERT INTO dashboards (id, name, icon, position, layout)
         VALUES ($1, $2, $3, coalesce($4, (SELECT coalesce(max(position),0)+1 FROM dashboards)), '[]')
         RETURNING id,name,icon,position,layout",
    )
    .bind(Uuid::new_v4().to_string())
    .bind(name.trim())
    .bind(i.icon.unwrap_or_else(|| "home".into()))
    .bind(i.position)
    .fetch_one(&s.db)
    .await?;
    let _ = s.events.send(Event::DashboardsChanged);
    Ok(Json(d))
}

async fn update_dashboard(State(s): State<AppState>, Path(id): Path<String>, Json(i): Json<DashboardInput>) -> ApiResult<Dashboard> {
    if let Some(l) = &i.layout {
        if !l.is_array() {
            return Err(bad("layout harus array"));
        }
    }
    let d = sqlx::query_as::<_, Dashboard>(
        "UPDATE dashboards SET name=coalesce($2,name), icon=coalesce($3,icon), position=coalesce($4,position),
           layout=coalesce($5,layout), updated_at=now() WHERE id=$1 RETURNING id,name,icon,position,layout",
    )
    .bind(&id)
    .bind(i.name)
    .bind(i.icon)
    .bind(i.position)
    .bind(&i.layout)
    .fetch_optional(&s.db)
    .await?
    .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "halaman tidak ditemukan".into()))?;
    if let Some(layout) = i.layout {
        let _ = s.events.send(Event::DashboardUpdated { id: id.clone(), layout });
    } else {
        let _ = s.events.send(Event::DashboardsChanged);
    }
    Ok(Json(d))
}

async fn delete_dashboard(State(s): State<AppState>, Path(id): Path<String>) -> ApiResult<Value> {
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM dashboards").fetch_one(&s.db).await?;
    if count <= 1 {
        return Err(bad("minimal harus ada satu halaman"));
    }
    sqlx::query("DELETE FROM dashboards WHERE id=$1").bind(&id).execute(&s.db).await?;
    let _ = s.events.send(Event::DashboardsChanged);
    Ok(Json(json!({ "deleted": id })))
}

// ---------- Otomasi ----------
#[derive(Deserialize)]
struct AutomationInput {
    name: String,
    #[serde(default = "yes")]
    enabled: bool,
    trigger: Value,
    #[serde(default = "empty_list")]
    conditions: Value,
    #[serde(default)]
    actions: Value,
}
fn empty_list() -> Value {
    json!([])
}
fn yes() -> bool {
    true
}

fn check_automation(i: &AutomationInput) -> Result<(), ApiError> {
    if i.name.trim().is_empty() {
        return Err(bad("nama otomasi wajib diisi"));
    }
    match i.trigger.get("type").and_then(Value::as_str) {
        Some("state") if i.trigger.get("device_id").and_then(Value::as_str).is_some() => {}
        Some("time") if i.trigger.get("at").and_then(Value::as_str).map(|t| t.len() == 5).unwrap_or(false) => {}
        Some("sun") if matches!(i.trigger.get("event").and_then(Value::as_str), Some("sunrise" | "sunset")) => {}
        Some("prayer") if matches!(i.trigger.get("prayer").and_then(Value::as_str), Some("fajr" | "dhuhr" | "asr" | "maghrib" | "isha" | "any")) => {}
        Some("mode") if i.trigger.get("mode").and_then(Value::as_str).map(|m| crate::state::MODES.contains(&m)).unwrap_or(false) => {}
        _ => return Err(bad("trigger tidak valid")),
    }
    if !i.conditions.is_array() {
        return Err(bad("kondisi harus berupa daftar"));
    }
    if !i.actions.is_array() || i.actions.as_array().map(|a| a.is_empty()).unwrap_or(true) {
        return Err(bad("tambahkan minimal satu aksi"));
    }
    Ok(())
}

async fn list_automations(State(s): State<AppState>) -> ApiResult<Vec<Automation>> {
    Ok(Json(
        sqlx::query_as::<_, Automation>("SELECT id,name,enabled,trigger,conditions,actions,last_run FROM automations ORDER BY created_at")
            .fetch_all(&s.db)
            .await?,
    ))
}

async fn create_automation(State(s): State<AppState>, Json(i): Json<AutomationInput>) -> ApiResult<Automation> {
    check_automation(&i)?;
    let a = sqlx::query_as::<_, Automation>(
        "INSERT INTO automations (id,name,enabled,trigger,actions,conditions) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id,name,enabled,trigger,conditions,actions,last_run",
    )
    .bind(Uuid::new_v4())
    .bind(i.name.trim())
    .bind(i.enabled)
    .bind(&i.trigger)
    .bind(&i.actions)
    .bind(&i.conditions)
    .fetch_one(&s.db)
    .await?;
    Ok(Json(a))
}

async fn update_automation(State(s): State<AppState>, Path(id): Path<Uuid>, Json(i): Json<AutomationInput>) -> ApiResult<Automation> {
    check_automation(&i)?;
    sqlx::query_as::<_, Automation>(
        "UPDATE automations SET name=$2, enabled=$3, trigger=$4, actions=$5, conditions=$6 WHERE id=$1 RETURNING id,name,enabled,trigger,conditions,actions,last_run",
    )
    .bind(id)
    .bind(i.name.trim())
    .bind(i.enabled)
    .bind(&i.trigger)
    .bind(&i.actions)
    .bind(&i.conditions)
    .fetch_optional(&s.db)
    .await?
    .map(Json)
    .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "otomasi tidak ditemukan".into()))
}

async fn delete_automation(State(s): State<AppState>, Path(id): Path<Uuid>) -> ApiResult<Value> {
    sqlx::query("DELETE FROM automations WHERE id=$1").bind(id).execute(&s.db).await?;
    Ok(Json(json!({ "deleted": id })))
}

async fn run_automation(State(s): State<AppState>, Extension(u): Extension<CurrentUser>, Path(id): Path<Uuid>) -> ApiResult<Value> {
    automations::run_now(&s, id, &u.username).await.map_err(|e| bad(e.to_string()))?;
    Ok(Json(json!({ "ok": true })))
}

// ---------- Scene ----------
#[derive(Deserialize)]
struct SceneInput {
    name: String,
    icon: Option<String>,
    color: Option<String>,
    #[serde(default)]
    actions: Value,
}

async fn list_scenes(State(s): State<AppState>) -> ApiResult<Vec<Scene>> {
    Ok(Json(sqlx::query_as::<_, Scene>("SELECT id,name,icon,color,actions FROM scenes ORDER BY created_at").fetch_all(&s.db).await?))
}

async fn create_scene(State(s): State<AppState>, Json(i): Json<SceneInput>) -> ApiResult<Scene> {
    if i.name.trim().is_empty() || !i.actions.is_array() {
        return Err(bad("nama dan aksi scene wajib diisi"));
    }
    Ok(Json(
        sqlx::query_as::<_, Scene>("INSERT INTO scenes (id,name,icon,color,actions) VALUES ($1,$2,$3,$4,$5) RETURNING id,name,icon,color,actions")
            .bind(Uuid::new_v4())
            .bind(i.name.trim())
            .bind(i.icon.unwrap_or_else(|| "home".into()))
            .bind(i.color.unwrap_or_else(|| "blue".into()))
            .bind(&i.actions)
            .fetch_one(&s.db)
            .await?,
    ))
}

async fn update_scene(State(s): State<AppState>, Path(id): Path<Uuid>, Json(i): Json<SceneInput>) -> ApiResult<Scene> {
    if i.name.trim().is_empty() || !i.actions.is_array() {
        return Err(bad("nama dan aksi scene wajib diisi"));
    }
    sqlx::query_as::<_, Scene>(
        "UPDATE scenes SET name=$2, icon=coalesce($3,icon), color=coalesce($4,color), actions=$5 WHERE id=$1 RETURNING id,name,icon,color,actions",
    )
    .bind(id)
    .bind(i.name.trim())
    .bind(i.icon)
    .bind(i.color)
    .bind(&i.actions)
    .fetch_optional(&s.db)
    .await?
    .map(Json)
    .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "scene tidak ditemukan".into()))
}

async fn delete_scene(State(s): State<AppState>, Path(id): Path<Uuid>) -> ApiResult<Value> {
    sqlx::query("DELETE FROM scenes WHERE id=$1").bind(id).execute(&s.db).await?;
    Ok(Json(json!({ "deleted": id })))
}

async fn run_scene(State(s): State<AppState>, Extension(u): Extension<CurrentUser>, Path(id): Path<Uuid>) -> ApiResult<Value> {
    automations::run_scene(&s, id, Some(&u.username)).await.map_err(|e| bad(e.to_string()))?;
    Ok(Json(json!({ "ok": true })))
}

// ---------- Log ----------
#[derive(Deserialize)]
struct LogQuery {
    limit: Option<i64>,
    kind: Option<String>,
}

async fn logs(State(s): State<AppState>, Query(q): Query<LogQuery>) -> ApiResult<Vec<LogEntry>> {
    Ok(Json(
        sqlx::query_as::<_, LogEntry>(
            "SELECT * FROM event_log WHERE ($2::text IS NULL OR kind=$2) ORDER BY ts DESC LIMIT $1",
        )
        .bind(q.limit.unwrap_or(200).clamp(1, 1000))
        .bind(q.kind.filter(|k| !k.is_empty()))
        .fetch_all(&s.db)
        .await?,
    ))
}

// ---------- Energi ----------
#[derive(Deserialize)]
struct EnergyQuery {
    days: Option<i32>,
}

/// Pemakaian per hari. Sensor daya (W) dihitung dengan integrasi waktu,
/// sensor energi kumulatif (kWh) dihitung dari selisih nilai harian.
async fn energy(State(s): State<AppState>, Path(id): Path<Uuid>, Query(q): Query<EnergyQuery>) -> ApiResult<Value> {
    let d = s.get_device(id).await?.ok_or_else(not_found)?;
    let days = q.days.unwrap_or(30).clamp(1, 366);
    let tz = s.tz().name().to_string();
    let unit = d.config.get("unit").and_then(Value::as_str).unwrap_or("").to_lowercase();
    let sql = if unit == "kwh" {
        "WITH pts AS (
           SELECT recorded_at t, (value->>'value')::float8 v FROM device_history
           WHERE device_id=$1 AND recorded_at > now() - make_interval(days => $2) AND jsonb_typeof(value->'value')='number')
         SELECT to_char(date_trunc('day', t AT TIME ZONE $3), 'YYYY-MM-DD') AS day, max(v)-min(v) AS kwh
         FROM pts GROUP BY 1 ORDER BY 1"
    } else {
        "WITH pts AS (
           SELECT recorded_at t, (value->>'value')::float8 v,
                  lag(recorded_at) OVER w pt, lag((value->>'value')::float8) OVER w pv
           FROM device_history
           WHERE device_id=$1 AND recorded_at > now() - make_interval(days => $2) AND jsonb_typeof(value->'value')='number'
           WINDOW w AS (ORDER BY recorded_at))
         SELECT to_char(date_trunc('day', t AT TIME ZONE $3), 'YYYY-MM-DD') AS day,
                sum(pv * least(extract(epoch FROM t - pt), 900) / 3600.0) / 1000.0 AS kwh
         FROM pts WHERE pt IS NOT NULL GROUP BY 1 ORDER BY 1"
    };
    let rows: Vec<(String, Option<f64>)> = sqlx::query_as(sql).bind(id).bind(days).bind(&tz).fetch_all(&s.db).await?;
    let tariff = s.setting("tariff").await.and_then(|v| v.as_f64()).unwrap_or(DEFAULT_TARIFF);
    let list: Vec<Value> = rows
        .into_iter()
        .map(|(day, kwh)| {
            let kwh = kwh.unwrap_or(0.0).max(0.0);
            json!({ "day": day, "kwh": kwh, "cost": kwh * tariff })
        })
        .collect();
    let total: f64 = list.iter().filter_map(|r| r["kwh"].as_f64()).sum();
    Ok(Json(json!({ "device": d.name, "tariff": tariff, "days": list, "total_kwh": total, "total_cost": total * tariff })))
}

/// Tarif listrik PLN rumah tangga 1.300 VA ke atas (Rp/kWh). Bisa diubah di Pengaturan.
const DEFAULT_TARIFF: f64 = 1444.70;

// ---------- Pengaturan ----------
async fn get_settings(State(s): State<AppState>) -> ApiResult<Value> {
    Ok(Json(json!({
        "telegram_chat_id": s.setting_str("telegram_chat_id").await.unwrap_or_default(),
        "telegram_token_set": s.setting_str("telegram_token").await.is_some(),
        "tariff": s.setting("tariff").await.and_then(|v| v.as_f64()).unwrap_or(DEFAULT_TARIFF),
        "timezone": s.tz().name(),
        "location": s.setting("location").await.unwrap_or(json!({ "lat": -6.2088, "lng": 106.8456, "city": "Jakarta" })),
        "home_mode": s.home_mode().await,
        "auth_enabled": !auth::auth_disabled(),
    })))
}

async fn put_settings(State(s): State<AppState>, Extension(u): Extension<CurrentUser>, Json(body): Json<Value>) -> ApiResult<Value> {
    if let Some(t) = body.get("telegram_token").and_then(Value::as_str) {
        s.set_setting("telegram_token", &json!(t.trim())).await?;
    }
    if let Some(c) = body.get("telegram_chat_id").and_then(Value::as_str) {
        s.set_setting("telegram_chat_id", &json!(c.trim())).await?;
    }
    if let Some(loc) = body.get("location") {
        let lat = loc.get("lat").and_then(Value::as_f64).filter(|v| (-90.0..=90.0).contains(v));
        let lng = loc.get("lng").and_then(Value::as_f64).filter(|v| (-180.0..=180.0).contains(v));
        let (Some(lat), Some(lng)) = (lat, lng) else { return Err(bad("lintang/bujur tidak valid")) };
        let city = loc.get("city").and_then(Value::as_str).unwrap_or("");
        s.set_setting("location", &json!({ "lat": lat, "lng": lng, "city": city })).await?;
    }
    if let Some(t) = body.get("tariff").and_then(Value::as_f64) {
        s.set_setting("tariff", &json!(t)).await?;
    }
    s.log("settings", "Pengaturan diubah", Some(&u.username), None).await;
    get_settings(State(s)).await
}

async fn test_notify(State(s): State<AppState>) -> ApiResult<Value> {
    notify::send(&s, "Tes notifikasi dari Rumah Pintar ✅", None).await.map_err(|e| bad(e.to_string()))?;
    Ok(Json(json!({ "ok": true })))
}

// ---------- Mode rumah ----------
async fn get_mode(State(s): State<AppState>) -> ApiResult<Value> {
    Ok(Json(json!({ "mode": s.home_mode().await })))
}

async fn put_mode(State(s): State<AppState>, Extension(u): Extension<CurrentUser>, Json(body): Json<Value>) -> ApiResult<Value> {
    let mode = body.get("mode").and_then(Value::as_str).unwrap_or("");
    if !crate::state::MODES.contains(&mode) {
        return Err(bad("mode harus home, away, night, atau vacation"));
    }
    s.set_home_mode(mode, Some(&u.username)).await?;
    Ok(Json(json!({ "mode": mode })))
}
