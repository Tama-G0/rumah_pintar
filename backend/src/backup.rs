//! Backup dan restore konfigurasi: perangkat, dashboard, otomasi, scene, dan pengaturan.
//! Riwayat sensor, log, akun, saldo token listrik, dan token Telegram tidak ikut.
//! Format yang sama dipakai mode demo, jadi backup dari demo bisa dipulihkan di PC.

use axum::{
    extract::State,
    http::header,
    response::{IntoResponse, Response},
    Extension, Json,
};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    api::{bad, ApiError},
    auth::CurrentUser,
    drivers,
    models::{Automation, Dashboard, Device, Event, Scene, KINDS},
    state::AppState,
};

pub const FORMAT: &str = "rumah-pintar-backup";
/// Pengaturan yang tidak ikut dibackup (rahasia atau status sementara).
const SKIP_SETTINGS: &[&str] = &["telegram_token", "energy_alerts", "prepaid"];

pub async fn export(State(s): State<AppState>, Extension(u): Extension<CurrentUser>) -> Result<Response, ApiError> {
    let devices = sqlx::query_as::<_, Device>("SELECT * FROM devices ORDER BY created_at").fetch_all(&s.db).await?;
    let dashboards = sqlx::query_as::<_, Dashboard>("SELECT id,name,icon,position,layout FROM dashboards ORDER BY position").fetch_all(&s.db).await?;
    let automations = sqlx::query_as::<_, Automation>("SELECT id,name,enabled,trigger,conditions,actions,last_run FROM automations ORDER BY created_at")
        .fetch_all(&s.db)
        .await?;
    let scenes = sqlx::query_as::<_, Scene>("SELECT id,name,icon,color,actions FROM scenes ORDER BY created_at").fetch_all(&s.db).await?;
    let journal = sqlx::query_as::<_, crate::hydro::JournalEntry>("SELECT * FROM hydro_journal ORDER BY ts").fetch_all(&s.db).await?;
    let settings: Vec<(String, Value)> = sqlx::query_as("SELECT key, value FROM settings").fetch_all(&s.db).await?;
    let settings: serde_json::Map<String, Value> = settings.into_iter().filter(|(k, _)| !SKIP_SETTINGS.contains(&k.as_str())).collect();
    let devices: Vec<Value> = devices
        .into_iter()
        .map(|d| json!({ "id": d.id, "name": d.name, "kind": d.kind, "driver": d.driver, "config": d.config }))
        .collect();
    let body = json!({
        "format": FORMAT, "version": 1, "created_at": chrono::Utc::now(), "source": "server",
        "devices": devices, "dashboards": dashboards, "automations": automations, "scenes": scenes, "settings": settings, "hydro_journal": journal,
    });
    s.log("backup", "Backup diunduh", Some(&u.username), None).await;
    let name = format!("rumah-pintar-backup-{}.json", chrono::Utc::now().with_timezone(&s.tz()).format("%Y%m%d-%H%M"));
    Ok((
        [
            (header::CONTENT_TYPE, "application/json".to_string()),
            (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{name}\"")),
        ],
        serde_json::to_string_pretty(&body).unwrap_or_default(),
    )
        .into_response())
}

fn arr<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    v.get(k).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}
fn text<'a>(v: &'a Value, k: &str, default: &'a str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or(default)
}
fn uuid(v: &Value) -> Result<Uuid, ApiError> {
    v.get("id").and_then(Value::as_str).and_then(|x| x.parse().ok()).ok_or_else(|| bad("id di file backup tidak valid"))
}

/// Ganti semua konfigurasi dengan isi file backup. Riwayat sensor ikut terhapus
/// untuk perangkat yang tidak ada di backup.
pub async fn restore(State(s): State<AppState>, Extension(u): Extension<CurrentUser>, Json(b): Json<Value>) -> Result<Json<Value>, ApiError> {
    if b.get("format").and_then(Value::as_str) != Some(FORMAT) {
        return Err(bad("ini bukan file backup Rumah Pintar"));
    }
    for d in arr(&b, "devices") {
        let kind = text(d, "kind", "");
        if !KINDS.contains(&kind) || text(d, "name", "").trim().is_empty() {
            return Err(bad(format!("perangkat tidak valid di backup: {}", text(d, "name", "?"))));
        }
        uuid(d)?;
    }
    if arr(&b, "dashboards").is_empty() {
        return Err(bad("backup tidak berisi dashboard"));
    }

    let mut tx = s.db.begin().await?;
    // Perangkat: perbarui yang sudah ada (riwayat tetap), hapus yang tidak ada di backup.
    let ids: Vec<Uuid> = arr(&b, "devices").iter().filter_map(|d| uuid(d).ok()).collect();
    sqlx::query("DELETE FROM devices WHERE NOT (id = ANY($1))").bind(&ids).execute(&mut *tx).await?;
    for d in arr(&b, "devices") {
        let kind = text(d, "kind", "switch");
        let driver = if kind == "camera" { "stream" } else { text(d, "driver", "virtual") };
        let driver = if driver == "stream" && kind != "camera" { "virtual" } else { driver };
        let config = d.get("config").filter(|c| c.is_object()).cloned().unwrap_or(json!({}));
        let state = match kind {
            "switch" | "binary_sensor" => json!({ "on": false }),
            "dimmer" => json!({ "on": false, "level": 0 }),
            "camera" => json!({}),
            _ => json!({ "value": null, "unit": config.get("unit").cloned().unwrap_or(json!("")) }),
        };
        sqlx::query(
            "INSERT INTO devices (id,name,kind,driver,config,state) VALUES ($1,$2,$3,$4,$5,$6)
             ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, kind=EXCLUDED.kind, driver=EXCLUDED.driver, config=EXCLUDED.config, updated_at=now()",
        )
        .bind(uuid(d)?)
        .bind(text(d, "name", "Perangkat").trim())
        .bind(kind)
        .bind(driver)
        .bind(&config)
        .bind(&state)
        .execute(&mut *tx)
        .await?;
    }
    sqlx::query("DELETE FROM dashboards").execute(&mut *tx).await?;
    for (i, d) in arr(&b, "dashboards").iter().enumerate() {
        sqlx::query("INSERT INTO dashboards (id,name,icon,position,layout) VALUES ($1,$2,$3,$4,$5)")
            .bind(text(d, "id", "default"))
            .bind(text(d, "name", "Beranda"))
            .bind(text(d, "icon", "home"))
            .bind(d.get("position").and_then(Value::as_i64).unwrap_or(i as i64) as i32)
            .bind(d.get("layout").filter(|l| l.is_array()).cloned().unwrap_or(json!([])))
            .execute(&mut *tx)
            .await?;
    }
    sqlx::query("DELETE FROM automations").execute(&mut *tx).await?;
    for a in arr(&b, "automations") {
        sqlx::query("INSERT INTO automations (id,name,enabled,trigger,conditions,actions) VALUES ($1,$2,$3,$4,$5,$6)")
            .bind(uuid(a)?)
            .bind(text(a, "name", "Otomasi"))
            .bind(a.get("enabled").and_then(Value::as_bool).unwrap_or(true))
            .bind(a.get("trigger").cloned().unwrap_or(json!({ "type": "time", "at": "00:00" })))
            .bind(a.get("conditions").filter(|c| c.is_array()).cloned().unwrap_or(json!([])))
            .bind(a.get("actions").filter(|c| c.is_array()).cloned().unwrap_or(json!([])))
            .execute(&mut *tx)
            .await?;
    }
    sqlx::query("DELETE FROM scenes").execute(&mut *tx).await?;
    for sc in arr(&b, "scenes") {
        sqlx::query("INSERT INTO scenes (id,name,icon,color,actions) VALUES ($1,$2,$3,$4,$5)")
            .bind(uuid(sc)?)
            .bind(text(sc, "name", "Scene"))
            .bind(text(sc, "icon", "home"))
            .bind(text(sc, "color", "blue"))
            .bind(sc.get("actions").filter(|c| c.is_array()).cloned().unwrap_or(json!([])))
            .execute(&mut *tx)
            .await?;
    }
    if let Some(list) = b.get("hydro_journal").and_then(Value::as_array) {
        sqlx::query("DELETE FROM hydro_journal").execute(&mut *tx).await?;
        for e in list {
            let ts = e.get("ts").and_then(Value::as_str).and_then(|t| t.parse::<chrono::DateTime<chrono::Utc>>().ok()).unwrap_or_else(chrono::Utc::now);
            sqlx::query("INSERT INTO hydro_journal (id,garden_id,ts,kind,note,data,username) VALUES ($1,$2,$3,$4,$5,$6,$7)")
                .bind(uuid(e)?)
                .bind(text(e, "garden_id", "kebun"))
                .bind(ts)
                .bind(text(e, "kind", "catatan"))
                .bind(text(e, "note", ""))
                .bind(e.get("data").filter(|d| d.is_object()).cloned().unwrap_or(json!({})))
                .bind(e.get("username").and_then(Value::as_str))
                .execute(&mut *tx)
                .await?;
        }
    }
    if let Some(set) = b.get("settings").and_then(Value::as_object) {
        for (k, v) in set {
            if SKIP_SETTINGS.contains(&k.as_str()) {
                continue;
            }
            sqlx::query("INSERT INTO settings (key,value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value")
                .bind(k)
                .bind(v)
                .execute(&mut *tx)
                .await?;
        }
    }
    tx.commit().await?;

    // Pasang ulang langganan MQTT untuk perangkat hasil restore.
    let devices = sqlx::query_as::<_, Device>("SELECT * FROM devices").fetch_all(&s.db).await?;
    for d in &devices {
        drivers::on_device_changed(&s, d).await;
    }
    let _ = s.events.send(Event::DashboardsChanged);
    let msg = format!(
        "Backup dipulihkan: {} perangkat, {} dashboard, {} otomasi, {} scene",
        arr(&b, "devices").len(),
        arr(&b, "dashboards").len(),
        arr(&b, "automations").len(),
        arr(&b, "scenes").len()
    );
    s.log("backup", &msg, Some(&u.username), None).await;
    Ok(Json(json!({ "ok": true, "message": msg })))
}
