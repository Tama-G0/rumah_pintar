//! Mesin otomasi dan scene.
//!
//! Trigger:
//!   {"type":"state","device_id":"..","field":"value","op":">","value":30}
//!   {"type":"time","at":"18:00","days":[1,2,3,4,5]}   (0 = Minggu, kosong = setiap hari)
//!   {"type":"sun","event":"sunset","offset":-15}         (menit sebelum/sesudah)
//!   {"type":"prayer","prayer":"maghrib","offset":0}      (fajr, dhuhr, asr, maghrib, isha, any)
//!   {"type":"mode","mode":"away"}                         (saat mode rumah berubah)
//! Kondisi (semua harus terpenuhi):
//!   {"type":"time_range","from":"22:00","to":"05:00"}
//!   {"type":"mode","mode":"away"}
//!   {"type":"state","device_id":"..","field":"on","op":"==","value":true}
//! Aksi:
//!   {"type":"command","device_id":"..","command":{"on":true}}
//!   {"type":"scene","scene_id":".."}
//!   {"type":"notify","message":"Suhu {{value}}","camera_id":null}
//!   {"type":"delay","seconds":10}
//!   {"type":"mode","mode":"night"}

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, Result};
use chrono::{Datelike, Offset, Timelike, Utc};
use futures::future::BoxFuture;
use serde_json::Value;
use tokio::sync::Mutex;
use uuid::Uuid;

use crate::{
    drivers,
    models::{Automation, Device, Event, Scene},
    notify,
    state::AppState,
};

pub fn start(s: AppState) {
    // Trigger berbasis perubahan status perangkat.
    let s1 = s.clone();
    tokio::spawn(async move {
        let mut rx = s1.events.subscribe();
        let last: Arc<Mutex<HashMap<Uuid, bool>>> = Default::default();
        loop {
            match rx.recv().await {
                Ok(Event::DeviceUpdated { device }) => {
                    if let Err(e) = on_device(&s1, &device, &last).await {
                        tracing::warn!("otomasi error: {e}");
                    }
                }
                Ok(Event::ModeChanged { mode }) => {
                    let list = sqlx::query_as::<_, Automation>(
                        "SELECT id,name,enabled,trigger,conditions,actions,last_run FROM automations WHERE enabled AND trigger->>'type'='mode' AND trigger->>'mode'=$1",
                    )
                    .bind(&mode)
                    .fetch_all(&s1.db)
                    .await
                    .unwrap_or_default();
                    for a in list {
                        spawn_run(&s1, a, HashMap::new());
                    }
                }
                Ok(_) => {}
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => break,
            }
        }
    });

    // Trigger berbasis jam.
    tokio::spawn(async move {
        let mut done: HashSet<(Uuid, String)> = HashSet::new();
        let mut tick = tokio::time::interval(Duration::from_secs(15));
        loop {
            tick.tick().await;
            let now = Utc::now().with_timezone(&s.tz());
            let hm = now.format("%H:%M").to_string();
            let stamp = now.format("%Y-%m-%d %H:%M").to_string();
            let weekday = now.weekday().num_days_from_sunday() as i64;
            done.retain(|(_, st)| st == &stamp);
            let list = sqlx::query_as::<_, Automation>(
                "SELECT id,name,enabled,trigger,conditions,actions,last_run FROM automations WHERE enabled AND trigger->>'type'='time' AND trigger->>'at'=$1",
            )
            .bind(&hm)
            .fetch_all(&s.db)
            .await
            .unwrap_or_default();
            // Pemicu matahari dan waktu sholat untuk hari ini.
            let (lat, lng) = s.location().await;
            let tz_hours = now.offset().fix().local_minus_utc() as f64 / 3600.0;
            let times = crate::solar::compute(now.date_naive(), lat, lng, tz_hours);
            let minute_now = (now.hour() * 60 + now.minute()) as i32;
            let solar = sqlx::query_as::<_, Automation>(
                "SELECT id,name,enabled,trigger,conditions,actions,last_run FROM automations WHERE enabled AND trigger->>'type' IN ('sun','prayer')",
            )
            .fetch_all(&s.db)
            .await
            .unwrap_or_default();
            for a in solar {
                let offset = a.trigger.get("offset").and_then(as_num).unwrap_or(0.0) as i32;
                let names: Vec<&str> = match a.trigger.get("type").and_then(Value::as_str) {
                    Some("sun") => vec![a.trigger.get("event").and_then(Value::as_str).unwrap_or("sunset")],
                    _ => match a.trigger.get("prayer").and_then(Value::as_str).unwrap_or("maghrib") {
                        "any" => vec!["fajr", "dhuhr", "asr", "maghrib", "isha"],
                        p => vec![p],
                    },
                };
                let hit = names.iter().find(|n| times.get(n).map(|t| t + offset == minute_now).unwrap_or(false));
                if let Some(name) = hit {
                    if done.insert((a.id, stamp.clone())) {
                        let mut ctx = HashMap::new();
                        ctx.insert("event", event_label(name).to_string());
                        spawn_run(&s, a, ctx);
                    }
                }
            }
            for a in list {
                let days: Vec<i64> = a.trigger.get("days").and_then(Value::as_array).map(|d| d.iter().filter_map(Value::as_i64).collect()).unwrap_or_default();
                if !days.is_empty() && !days.contains(&weekday) {
                    continue;
                }
                if done.insert((a.id, stamp.clone())) {
                    spawn_run(&s, a, HashMap::new());
                }
            }
        }
    });
}

fn compare(actual: &Value, op: &str, expected: &Value) -> bool {
    if let (Some(a), Some(b)) = (as_num(actual), as_num(expected)) {
        return match op {
            ">" => a > b,
            ">=" => a >= b,
            "<" => a < b,
            "<=" => a <= b,
            "!=" => (a - b).abs() > f64::EPSILON,
            _ => (a - b).abs() < f64::EPSILON,
        };
    }
    let eq = actual == expected || actual.as_str().zip(expected.as_str()).map(|(a, b)| a.eq_ignore_ascii_case(b)).unwrap_or(false);
    if op == "!=" { !eq } else { eq }
}

fn as_num(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.parse().ok(),
        Value::Bool(b) => Some(if *b { 1.0 } else { 0.0 }),
        _ => None,
    }
}

async fn on_device(s: &AppState, d: &Device, last: &Mutex<HashMap<Uuid, bool>>) -> Result<()> {
    let list = sqlx::query_as::<_, Automation>(
        "SELECT id,name,enabled,trigger,conditions,actions,last_run FROM automations WHERE enabled AND trigger->>'type'='state' AND trigger->>'device_id'=$1",
    )
    .bind(d.id.to_string())
    .fetch_all(&s.db)
    .await?;
    for a in list {
        let field = a.trigger.get("field").and_then(Value::as_str).unwrap_or("value");
        let op = a.trigger.get("op").and_then(Value::as_str).unwrap_or("==");
        let expected = a.trigger.get("value").cloned().unwrap_or(Value::Null);
        let actual = d.state.get(field).cloned().unwrap_or(Value::Null);
        let matched = compare(&actual, op, &expected);
        // Jalankan hanya saat kondisi berubah dari tidak terpenuhi menjadi terpenuhi.
        let prev = last.lock().await.insert(a.id, matched).unwrap_or(false);
        if matched && !prev {
            let mut ctx = HashMap::new();
            ctx.insert("device", d.name.clone());
            ctx.insert("value", value_text(&actual, d));
            spawn_run(s, a, ctx);
        }
    }
    Ok(())
}

fn value_text(v: &Value, d: &Device) -> String {
    let unit = d.state.get("unit").and_then(Value::as_str).unwrap_or("");
    match v {
        Value::Bool(true) => "nyala".into(),
        Value::Bool(false) => "mati".into(),
        Value::Number(n) => format!("{} {unit}", n).trim().to_string(),
        Value::String(s) => s.clone(),
        _ => "-".into(),
    }
}

fn event_label(name: &str) -> &'static str {
    match name {
        "fajr" => "Subuh",
        "sunrise" => "Matahari terbit",
        "dhuhr" => "Dzuhur",
        "asr" => "Ashar",
        "sunset" => "Matahari terbenam",
        "maghrib" => "Maghrib",
        "isha" => "Isya",
        _ => "",
    }
}

fn parse_hm(v: Option<&Value>) -> Option<u32> {
    let s = v?.as_str()?;
    let (h, m) = s.split_once(':')?;
    Some(h.parse::<u32>().ok()? * 60 + m.parse::<u32>().ok()?)
}

/// Cek kondisi tambahan. Semua kondisi harus terpenuhi.
async fn conditions_ok(s: &AppState, a: &Automation) -> bool {
    let Some(list) = a.conditions.as_array() else { return true };
    for c in list {
        let ok = match c.get("type").and_then(Value::as_str) {
            Some("time_range") => {
                let now = Utc::now().with_timezone(&s.tz());
                let m = now.hour() * 60 + now.minute();
                match (parse_hm(c.get("from")), parse_hm(c.get("to"))) {
                    // Rentang yang melewati tengah malam, misal 22:00 sampai 05:00.
                    (Some(f), Some(t)) if f > t => m >= f || m < t,
                    (Some(f), Some(t)) => m >= f && m < t,
                    _ => true,
                }
            }
            Some("mode") => match c.get("mode").and_then(Value::as_str) {
                Some(m) => m == s.home_mode().await,
                None => true,
            },
            Some("state") => {
                let id = c.get("device_id").and_then(Value::as_str).and_then(|v| v.parse::<Uuid>().ok());
                match id {
                    Some(id) => match s.get_device(id).await.ok().flatten() {
                        Some(d) => {
                            let field = c.get("field").and_then(Value::as_str).unwrap_or("value");
                            compare(
                                &d.state.get(field).cloned().unwrap_or(Value::Null),
                                c.get("op").and_then(Value::as_str).unwrap_or("=="),
                                &c.get("value").cloned().unwrap_or(Value::Null),
                            )
                        }
                        None => false,
                    },
                    None => true,
                }
            }
            _ => true,
        };
        if !ok {
            return false;
        }
    }
    true
}

fn spawn_run(s: &AppState, a: Automation, ctx: HashMap<&'static str, String>) {
    let s = s.clone();
    tokio::spawn(async move {
        if !conditions_ok(&s, &a).await {
            tracing::debug!("otomasi {} dilewati: kondisi tidak terpenuhi", a.name);
            return;
        }
        let _ = sqlx::query("UPDATE automations SET last_run=now() WHERE id=$1").bind(a.id).execute(&s.db).await;
        s.log("automation", &format!("Otomasi \"{}\" berjalan", a.name), None, None).await;
        if let Err(e) = run_actions(&s, &a.actions, &ctx, 0).await {
            s.log("automation", &format!("Otomasi \"{}\" gagal: {e}", a.name), None, None).await;
        }
    });
}

/// Jalankan otomasi sekarang (tombol "Uji").
pub async fn run_now(s: &AppState, id: Uuid, user: &str) -> Result<()> {
    let a = sqlx::query_as::<_, Automation>("SELECT id,name,enabled,trigger,conditions,actions,last_run FROM automations WHERE id=$1")
        .bind(id)
        .fetch_optional(&s.db)
        .await?
        .context("otomasi tidak ditemukan")?;
    s.log("automation", &format!("Otomasi \"{}\" diuji manual", a.name), Some(user), None).await;
    let s = s.clone();
    tokio::spawn(async move {
        let mut ctx = HashMap::new();
        ctx.insert("device", "uji".to_string());
        ctx.insert("value", "-".to_string());
        if let Err(e) = run_actions(&s, &a.actions, &ctx, 0).await {
            s.log("automation", &format!("Otomasi \"{}\" gagal: {e}", a.name), None, None).await;
        }
    });
    Ok(())
}

pub async fn run_scene(s: &AppState, id: Uuid, user: Option<&str>) -> Result<()> {
    let sc = sqlx::query_as::<_, Scene>("SELECT id,name,icon,color,actions FROM scenes WHERE id=$1")
        .bind(id)
        .fetch_optional(&s.db)
        .await?
        .context("scene tidak ditemukan")?;
    s.log("scene", &format!("Scene \"{}\" dijalankan", sc.name), user, None).await;
    let s = s.clone();
    tokio::spawn(async move {
        if let Err(e) = run_actions(&s, &sc.actions, &HashMap::new(), 1).await {
            s.log("scene", &format!("Scene \"{}\" gagal: {e}", sc.name), None, None).await;
        }
    });
    Ok(())
}

fn render(tpl: &str, ctx: &HashMap<&'static str, String>) -> String {
    ctx.iter().fold(tpl.to_string(), |acc, (k, v)| acc.replace(&format!("{{{{{k}}}}}"), v))
}

fn run_actions<'a>(s: &'a AppState, actions: &'a Value, ctx: &'a HashMap<&'static str, String>, depth: u8) -> BoxFuture<'a, Result<()>> {
    Box::pin(async move {
        let Some(list) = actions.as_array() else { return Ok(()) };
        for act in list {
            let kind = act.get("type").and_then(Value::as_str).unwrap_or("");
            let uuid = |k: &str| act.get(k).and_then(Value::as_str).and_then(|v| v.parse::<Uuid>().ok());
            match kind {
                "command" => {
                    let id = uuid("device_id").context("aksi tanpa perangkat")?;
                    let Some(d) = s.get_device(id).await? else { continue };
                    let cmd = act.get("command").cloned().unwrap_or(Value::Null);
                    if let Err(e) = drivers::send_command(s, &d, &cmd).await {
                        s.log("automation", &format!("Perintah ke {} gagal: {e}", d.name), None, Some(d.id)).await;
                    }
                }
                "scene" if depth < 3 => {
                    if let Some(id) = uuid("scene_id") {
                        let sc = sqlx::query_as::<_, Scene>("SELECT id,name,icon,color,actions FROM scenes WHERE id=$1")
                            .bind(id)
                            .fetch_optional(&s.db)
                            .await?;
                        if let Some(sc) = sc {
                            run_actions(s, &sc.actions, ctx, depth + 1).await?;
                        }
                    }
                }
                "notify" => {
                    let msg = render(act.get("message").and_then(Value::as_str).unwrap_or("Notifikasi"), ctx);
                    if let Err(e) = notify::send(s, &msg, uuid("camera_id")).await {
                        tracing::warn!("notifikasi gagal: {e}");
                    }
                }
                "mode" => {
                    if let Some(m) = act.get("mode").and_then(Value::as_str).filter(|m| crate::state::MODES.contains(m)) {
                        s.set_home_mode(m, None).await?;
                    }
                }
                "delay" => {
                    let secs = act.get("seconds").and_then(as_num_ref).unwrap_or(1.0).clamp(0.0, 3600.0);
                    tokio::time::sleep(Duration::from_secs_f64(secs)).await;
                }
                _ => {}
            }
        }
        Ok(())
    })
}

fn as_num_ref(v: &Value) -> Option<f64> {
    as_num(v)
}
