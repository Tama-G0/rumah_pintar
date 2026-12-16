//! Kebun hidroponik: pengaturan kebun (disimpan di settings key "hydro") dan jurnal kebun.
//!
//! Peringatan memakai mesin yang sudah ada (monitor.rs): saat kebun disimpan, halaman
//! Hidroponik menulis batas `alert_min`/`alert_max` ke sensor pH, TDS, suhu air,
//! level tandon, dan aliran pompa sesuai profil tanaman.

use axum::{
    extract::{Path, Query, State},
    Extension, Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    api::{bad, ApiError},
    auth::CurrentUser,
    state::AppState,
};

type ApiResult<T> = Result<Json<T>, ApiError>;

pub const KINDS: &[&str] = &["semai", "pindah_tanam", "nutrisi", "ukur", "ganti_air", "panen", "catatan"];

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct JournalEntry {
    pub id: Uuid,
    pub garden_id: String,
    pub ts: DateTime<Utc>,
    pub kind: String,
    pub note: String,
    pub data: Value,
    pub username: Option<String>,
}

pub async fn get_config(State(s): State<AppState>) -> ApiResult<Value> {
    Ok(Json(s.setting("hydro").await.filter(Value::is_object).unwrap_or(json!({ "gardens": [] }))))
}

pub async fn put_config(State(s): State<AppState>, Extension(u): Extension<CurrentUser>, Json(body): Json<Value>) -> ApiResult<Value> {
    let Some(gardens) = body.get("gardens").and_then(Value::as_array) else { return Err(bad("format pengaturan kebun tidak valid")) };
    for g in gardens {
        if g.get("id").and_then(Value::as_str).unwrap_or("").is_empty() || g.get("name").and_then(Value::as_str).unwrap_or("").trim().is_empty() {
            return Err(bad("setiap kebun wajib punya id dan nama"));
        }
    }
    s.set_setting("hydro", &body).await?;
    s.log("hydro", "Pengaturan kebun hidroponik diubah", Some(&u.username), None).await;
    Ok(Json(body))
}

#[derive(Deserialize)]
pub struct JournalQuery {
    garden: Option<String>,
    limit: Option<i64>,
}

pub async fn list_journal(State(s): State<AppState>, Query(q): Query<JournalQuery>) -> ApiResult<Vec<JournalEntry>> {
    Ok(Json(
        sqlx::query_as::<_, JournalEntry>(
            "SELECT * FROM hydro_journal WHERE ($1::text IS NULL OR garden_id=$1) ORDER BY ts DESC LIMIT $2",
        )
        .bind(q.garden)
        .bind(q.limit.unwrap_or(200).clamp(1, 1000))
        .fetch_all(&s.db)
        .await?,
    ))
}

#[derive(Deserialize)]
pub struct JournalInput {
    garden_id: String,
    kind: String,
    #[serde(default)]
    note: String,
    #[serde(default)]
    data: Value,
    ts: Option<DateTime<Utc>>,
}

pub async fn add_journal(State(s): State<AppState>, Extension(u): Extension<CurrentUser>, Json(i): Json<JournalInput>) -> ApiResult<JournalEntry> {
    if !KINDS.contains(&i.kind.as_str()) {
        return Err(bad(format!("jenis catatan harus salah satu dari {KINDS:?}")));
    }
    let e = sqlx::query_as::<_, JournalEntry>(
        "INSERT INTO hydro_journal (id, garden_id, ts, kind, note, data, username) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *",
    )
    .bind(Uuid::new_v4())
    .bind(&i.garden_id)
    .bind(i.ts.unwrap_or_else(Utc::now))
    .bind(&i.kind)
    .bind(i.note.trim())
    .bind(if i.data.is_object() { i.data } else { json!({}) })
    .bind(&u.username)
    .fetch_one(&s.db)
    .await?;
    Ok(Json(e))
}

pub async fn delete_journal(State(s): State<AppState>, Path(id): Path<Uuid>) -> ApiResult<Value> {
    sqlx::query("DELETE FROM hydro_journal WHERE id=$1").bind(id).execute(&s.db).await?;
    Ok(Json(json!({ "deleted": id })))
}
