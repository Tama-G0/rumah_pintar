//! Login sederhana: akun disimpan di PostgreSQL (password di-hash Argon2),
//! sesi berupa token acak yang dikirim lewat cookie atau header Authorization.
//! Set `AUTH_DISABLED=true` untuk mematikan login (misal saat uji coba lokal).

use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::{Request, State},
    http::{header, HeaderMap, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Extension, Json,
};
use rand::RngCore;
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

use crate::state::AppState;

const COOKIE: &str = "rp_session";
const SESSION_DAYS: i64 = 30;

#[derive(Clone, Debug)]
pub struct CurrentUser {
    pub id: Option<Uuid>,
    pub username: String,
}

pub fn auth_disabled() -> bool {
    matches!(std::env::var("AUTH_DISABLED").as_deref(), Ok("1") | Ok("true"))
}

fn token_from(headers: &HeaderMap, query: Option<&str>) -> Option<String> {
    if let Some(v) = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()) {
        if let Some(t) = v.strip_prefix("Bearer ") {
            return Some(t.trim().to_string());
        }
    }
    if let Some(c) = headers.get(header::COOKIE).and_then(|v| v.to_str().ok()) {
        for part in c.split(';') {
            if let Some(t) = part.trim().strip_prefix(&format!("{COOKIE}=")) {
                return Some(t.to_string());
            }
        }
    }
    query?.split('&').find_map(|kv| kv.strip_prefix("token=")).map(String::from)
}

async fn user_count(s: &AppState) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM users").fetch_one(&s.db).await.unwrap_or(0)
}

async fn user_for_token(s: &AppState, token: &str) -> Option<CurrentUser> {
    sqlx::query_as::<_, (Uuid, String)>(
        "SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token = $1 AND s.expires_at > now()",
    )
    .bind(token)
    .fetch_optional(&s.db)
    .await
    .ok()
    .flatten()
    .map(|(id, username)| CurrentUser { id: Some(id), username })
}

/// Middleware: semua /api/* wajib login, kecuali endpoint auth dan health.
pub async fn require_auth(State(s): State<AppState>, mut req: Request, next: Next) -> Response {
    let path = req.uri().path();
    let open = path == "/api/health" || path.starts_with("/api/auth/") || !path.starts_with("/api/");
    if auth_disabled() {
        req.extensions_mut().insert(CurrentUser { id: None, username: "admin".into() });
        return next.run(req).await;
    }
    if open {
        return next.run(req).await;
    }
    let token = token_from(req.headers(), req.uri().query());
    match token {
        Some(t) => match user_for_token(&s, &t).await {
            Some(u) => {
                req.extensions_mut().insert(u);
                next.run(req).await
            }
            None => unauthorized("login_required"),
        },
        None if user_count(&s).await == 0 => unauthorized("setup_required"),
        None => unauthorized("login_required"),
    }
}

fn unauthorized(code: &str) -> Response {
    (StatusCode::UNAUTHORIZED, Json(json!({ "error": code }))).into_response()
}

fn hash_password(pw: &str) -> anyhow::Result<String> {
    let salt = SaltString::generate(&mut OsRng);
    Ok(Argon2::default().hash_password(pw.as_bytes(), &salt).map_err(|e| anyhow::anyhow!(e.to_string()))?.to_string())
}

fn verify_password(pw: &str, hash: &str) -> bool {
    PasswordHash::new(hash).map(|h| Argon2::default().verify_password(pw.as_bytes(), &h).is_ok()).unwrap_or(false)
}

async fn new_session(s: &AppState, user_id: Uuid) -> sqlx::Result<String> {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    let token = hex::encode(bytes);
    sqlx::query("INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))")
        .bind(&token)
        .bind(user_id)
        .bind(SESSION_DAYS as i32)
        .execute(&s.db)
        .await?;
    Ok(token)
}

fn with_cookie(token: &str, body: serde_json::Value) -> Response {
    let cookie = format!("{COOKIE}={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age={}", SESSION_DAYS * 86400);
    ([(header::SET_COOKIE, cookie)], Json(body)).into_response()
}

#[derive(Deserialize)]
pub struct Credentials {
    username: String,
    password: String,
}

pub async fn status(State(s): State<AppState>, headers: HeaderMap) -> Json<serde_json::Value> {
    if auth_disabled() {
        return Json(json!({ "enabled": false, "user": "admin" }));
    }
    let user = match token_from(&headers, None) {
        Some(t) => user_for_token(&s, &t).await,
        None => None,
    };
    Json(json!({
        "enabled": true,
        "setup_required": user_count(&s).await == 0,
        "user": user.map(|u| u.username),
    }))
}

/// Membuat akun pertama. Hanya bisa dipakai jika belum ada akun sama sekali.
pub async fn setup(State(s): State<AppState>, Json(c): Json<Credentials>) -> Response {
    if user_count(&s).await > 0 {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "akun sudah ada, silakan login" }))).into_response();
    }
    if c.username.trim().len() < 3 || c.password.len() < 6 {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "username minimal 3 huruf, password minimal 6 karakter" }))).into_response();
    }
    let Ok(hash) = hash_password(&c.password) else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };
    let id = Uuid::new_v4();
    if let Err(e) = sqlx::query("INSERT INTO users (id, username, password_hash) VALUES ($1,$2,$3)")
        .bind(id)
        .bind(c.username.trim())
        .bind(hash)
        .execute(&s.db)
        .await
    {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response();
    }
    s.log("auth", "Akun admin dibuat", Some(c.username.trim()), None).await;
    match new_session(&s, id).await {
        Ok(t) => with_cookie(&t, json!({ "user": c.username.trim(), "token": t })),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

pub async fn login(State(s): State<AppState>, Json(c): Json<Credentials>) -> Response {
    let row = sqlx::query_as::<_, (Uuid, String)>("SELECT id, password_hash FROM users WHERE username=$1")
        .bind(c.username.trim())
        .fetch_optional(&s.db)
        .await
        .ok()
        .flatten();
    match row {
        Some((id, hash)) if verify_password(&c.password, &hash) => {
            s.log("auth", "Login berhasil", Some(c.username.trim()), None).await;
            match new_session(&s, id).await {
                Ok(t) => with_cookie(&t, json!({ "user": c.username.trim(), "token": t })),
                Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
            }
        }
        _ => {
            // Perlambat percobaan menebak password.
            tokio::time::sleep(std::time::Duration::from_millis(800)).await;
            s.log("auth", &format!("Login gagal untuk '{}'", c.username.trim()), None, None).await;
            (StatusCode::UNAUTHORIZED, Json(json!({ "error": "username atau password salah" }))).into_response()
        }
    }
}

pub async fn logout(State(s): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(t) = token_from(&headers, None) {
        let _ = sqlx::query("DELETE FROM sessions WHERE token=$1").bind(t).execute(&s.db).await;
    }
    let cookie = format!("{COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
    ([(header::SET_COOKIE, cookie)], Json(json!({ "ok": true }))).into_response()
}

#[derive(Deserialize)]
pub struct PasswordChange {
    old_password: String,
    new_password: String,
}

pub async fn change_password(
    State(s): State<AppState>,
    Extension(user): Extension<CurrentUser>,
    Json(p): Json<PasswordChange>,
) -> Response {
    let Some(id) = user.id else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "login sedang dimatikan" }))).into_response();
    };
    let hash: Option<String> = sqlx::query_scalar("SELECT password_hash FROM users WHERE id=$1")
        .bind(id)
        .fetch_optional(&s.db)
        .await
        .ok()
        .flatten();
    if !hash.map(|h| verify_password(&p.old_password, &h)).unwrap_or(false) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "password lama salah" }))).into_response();
    }
    if p.new_password.len() < 6 {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "password baru minimal 6 karakter" }))).into_response();
    }
    let Ok(new_hash) = hash_password(&p.new_password) else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };
    let _ = sqlx::query("UPDATE users SET password_hash=$2 WHERE id=$1").bind(id).bind(new_hash).execute(&s.db).await;
    // Keluarkan sesi lain supaya perangkat lama harus login ulang.
    let _ = sqlx::query("DELETE FROM sessions WHERE user_id=$1").bind(id).execute(&s.db).await;
    s.log("auth", "Password diganti", Some(&user.username), None).await;
    match new_session(&s, id).await {
        Ok(t) => with_cookie(&t, json!({ "ok": true, "token": t })),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}
