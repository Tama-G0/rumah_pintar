//! Laporan energi, batas biaya bulanan (pascabayar), dan saldo token listrik (prabayar).
//!
//! Pengaturan disimpan di tabel `settings`:
//!   energy  = {"meter_id": "..", "plan": "postpaid"|"prepaid", "budget": 300000, "warn_pct": 80, "low_kwh": 20}
//!   prepaid = {"balance_kwh": 52.3, "at": "2026-12-16T06:00:00Z", "at_meter": 1234.5}
//!     saldo sekarang = balance_kwh - pemakaian sejak `at`
//!   energy_alerts = {"month": "2026-12", "warned": [80, 100], "low_warned": false}

use axum::{
    extract::{Path, Query, State},
    Extension, Json,
};
use chrono::{DateTime, Datelike, Duration, TimeZone, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    api::{bad, not_found, ApiError},
    auth::CurrentUser,
    models::Device,
    notify,
    state::AppState,
};

type ApiResult<T> = Result<Json<T>, ApiError>;

/// Tarif listrik PLN rumah tangga 1.300 VA ke atas (Rp/kWh). Bisa diubah di Pengaturan.
pub const DEFAULT_TARIFF: f64 = 1444.70;

pub async fn tariff(s: &AppState) -> f64 {
    s.setting("tariff").await.and_then(|v| v.as_f64()).unwrap_or(DEFAULT_TARIFF)
}

fn is_kwh_meter(d: &Device) -> bool {
    d.config.get("unit").and_then(Value::as_str).unwrap_or("").eq_ignore_ascii_case("kwh")
}

/// kWh per hari sejak `since`. Sensor daya (W) dihitung dengan integrasi waktu,
/// sensor energi kumulatif (kWh) dihitung dari selisih nilai harian.
pub async fn daily(s: &AppState, d: &Device, since: DateTime<Utc>) -> sqlx::Result<Vec<(String, f64)>> {
    let tz = s.tz().name().to_string();
    let sql = if is_kwh_meter(d) {
        "WITH pts AS (
           SELECT recorded_at t, (value->>'value')::float8 v FROM device_history
           WHERE device_id=$1 AND recorded_at > $2 AND jsonb_typeof(value->'value')='number')
         SELECT to_char(date_trunc('day', t AT TIME ZONE $3), 'YYYY-MM-DD') AS day, max(v)-min(v) AS kwh
         FROM pts GROUP BY 1 ORDER BY 1"
    } else {
        "WITH pts AS (
           SELECT recorded_at t, (value->>'value')::float8 v,
                  lag(recorded_at) OVER w pt, lag((value->>'value')::float8) OVER w pv
           FROM device_history
           WHERE device_id=$1 AND recorded_at > $2 AND jsonb_typeof(value->'value')='number'
           WINDOW w AS (ORDER BY recorded_at))
         SELECT to_char(date_trunc('day', t AT TIME ZONE $3), 'YYYY-MM-DD') AS day,
                sum(pv * least(extract(epoch FROM t - pt), 900) / 3600.0) / 1000.0 AS kwh
         FROM pts WHERE pt IS NOT NULL GROUP BY 1 ORDER BY 1"
    };
    let rows: Vec<(String, Option<f64>)> = sqlx::query_as(sql).bind(d.id).bind(since).bind(&tz).fetch_all(&s.db).await?;
    Ok(rows.into_iter().map(|(day, k)| (day, k.unwrap_or(0.0).max(0.0))).collect())
}

fn meter_value(d: &Device) -> Option<f64> {
    d.state.get("value").and_then(Value::as_f64)
}

/// Pemakaian kWh sejak `since`. Untuk meter kWh dipakai selisih dengan angka meter saat itu.
async fn used_since(s: &AppState, d: &Device, since: DateTime<Utc>, at_meter: Option<f64>) -> sqlx::Result<f64> {
    if is_kwh_meter(d) {
        if let (Some(now), Some(then)) = (meter_value(d), at_meter) {
            return Ok((now - then).max(0.0));
        }
    }
    Ok(daily(s, d, since).await?.iter().map(|(_, k)| k).sum())
}

#[derive(Deserialize)]
pub struct EnergyQuery {
    days: Option<i64>,
}

pub async fn report(State(s): State<AppState>, Path(id): Path<Uuid>, Query(q): Query<EnergyQuery>) -> ApiResult<Value> {
    let d = s.get_device(id).await?.ok_or_else(not_found)?;
    let days = q.days.unwrap_or(30).clamp(1, 366);
    let rows = daily(&s, &d, Utc::now() - Duration::days(days)).await?;
    let tariff = tariff(&s).await;
    let list: Vec<Value> = rows.iter().map(|(day, kwh)| json!({ "day": day, "kwh": kwh, "cost": kwh * tariff })).collect();
    let total: f64 = rows.iter().map(|(_, k)| k).sum();
    Ok(Json(json!({ "device": d.name, "tariff": tariff, "days": list, "total_kwh": total, "total_cost": total * tariff })))
}

async fn config(s: &AppState) -> Value {
    let mut c = s.setting("energy").await.unwrap_or(json!({}));
    if !c.is_object() {
        c = json!({});
    }
    let o = c.as_object_mut().unwrap();
    o.entry("plan").or_insert(json!("postpaid"));
    o.entry("budget").or_insert(json!(0));
    o.entry("warn_pct").or_insert(json!(80));
    o.entry("low_kwh").or_insert(json!(20));
    o.entry("meter_id").or_insert(Value::Null);
    c
}

/// Meter yang dipakai: pilihan pengguna, atau sensor kWh/W pertama.
async fn meter(s: &AppState, cfg: &Value) -> sqlx::Result<Option<Device>> {
    if let Some(id) = cfg.get("meter_id").and_then(Value::as_str).and_then(|x| x.parse::<Uuid>().ok()) {
        if let Some(d) = s.get_device(id).await? {
            return Ok(Some(d));
        }
    }
    sqlx::query_as::<_, Device>(
        "SELECT * FROM devices WHERE kind='sensor' AND lower(config->>'unit') IN ('kwh','w')
         ORDER BY (lower(config->>'unit')='kwh') DESC, created_at LIMIT 1",
    )
    .fetch_optional(&s.db)
    .await
}

/// Ringkasan bulan ini dan saldo token. Dipakai halaman Energi dan pemeriksaan peringatan.
pub async fn compute_summary(s: &AppState) -> anyhow::Result<Value> {
    let cfg = config(s).await;
    let tariff = tariff(s).await;
    let Some(d) = meter(s, &cfg).await? else {
        return Ok(json!({ "config": cfg, "tariff": tariff, "meter": null }));
    };
    let tz = s.tz();
    let now = Utc::now().with_timezone(&tz);
    let month_start = tz
        .with_ymd_and_hms(now.year(), now.month(), 1, 0, 0, 0)
        .single()
        .map(|t| t.with_timezone(&Utc))
        .unwrap_or_else(Utc::now);
    let days_in_month = {
        let (y, m) = if now.month() == 12 { (now.year() + 1, 1) } else { (now.year(), now.month() + 1) };
        chrono::NaiveDate::from_ymd_opt(y, m, 1).unwrap().pred_opt().unwrap().day() as f64
    };
    let month_rows = daily(s, &d, month_start).await?;
    let month_kwh: f64 = month_rows.iter().map(|(_, k)| k).sum();
    let elapsed_days = ((Utc::now() - month_start).num_seconds() as f64 / 86400.0).max(0.04);
    let projected_kwh = month_kwh / elapsed_days * days_in_month;
    let budget = cfg.get("budget").and_then(Value::as_f64).unwrap_or(0.0);

    // Rata-rata harian 7 hari terakhir untuk perkiraan sisa hari token.
    let week = daily(s, &d, Utc::now() - Duration::days(7)).await?;
    let week_kwh: f64 = week.iter().map(|(_, k)| k).sum();
    let first = sqlx::query_scalar::<_, DateTime<Utc>>(
        "SELECT min(recorded_at) FROM device_history WHERE device_id=$1 AND recorded_at > now() - interval '7 days'",
    )
    .bind(d.id)
    .fetch_optional(&s.db)
    .await?;
    let span_days = first.map(|f| ((Utc::now() - f).num_seconds() as f64 / 86400.0).clamp(0.04, 7.0)).unwrap_or(1.0);
    let avg_daily = week_kwh / span_days;

    let prepaid = match s.setting("prepaid").await {
        Some(p) if p.get("balance_kwh").is_some() => {
            let at = p.get("at").and_then(Value::as_str).and_then(|t| t.parse::<DateTime<Utc>>().ok()).unwrap_or_else(Utc::now);
            let at_meter = p.get("at_meter").and_then(Value::as_f64);
            let used = used_since(s, &d, at, at_meter).await?;
            let balance = p["balance_kwh"].as_f64().unwrap_or(0.0);
            let remaining = balance - used;
            json!({
                "balance_kwh": balance, "at": at, "used_kwh": used, "remaining_kwh": remaining,
                "remaining_rp": remaining.max(0.0) * tariff,
                "days_left": if avg_daily > 0.01 { Some(remaining.max(0.0) / avg_daily) } else { None },
            })
        }
        _ => Value::Null,
    };

    Ok(json!({
        "config": cfg,
        "tariff": tariff,
        "meter": { "id": d.id, "name": d.name, "unit": d.config.get("unit"), "value": meter_value(&d) },
        "month": {
            "label": now.format("%Y-%m").to_string(),
            "kwh": month_kwh, "cost": month_kwh * tariff,
            "projected_kwh": projected_kwh, "projected_cost": projected_kwh * tariff,
            "budget": budget,
            "pct": if budget > 0.0 { Some(month_kwh * tariff / budget * 100.0) } else { None },
            "projected_pct": if budget > 0.0 { Some(projected_kwh * tariff / budget * 100.0) } else { None },
            "days_in_month": days_in_month, "elapsed_days": elapsed_days,
        },
        "avg_daily_kwh": avg_daily,
        "prepaid": prepaid,
    }))
}

pub async fn summary(State(s): State<AppState>) -> ApiResult<Value> {
    Ok(Json(compute_summary(&s).await.map_err(|e| bad(e.to_string()))?))
}

pub async fn save_config(State(s): State<AppState>, Extension(u): Extension<CurrentUser>, Json(body): Json<Value>) -> ApiResult<Value> {
    let mut cfg = config(&s).await;
    if let Some(p) = body.get("plan").and_then(Value::as_str) {
        if !["postpaid", "prepaid"].contains(&p) {
            return Err(bad("plan harus postpaid atau prepaid"));
        }
        cfg["plan"] = json!(p);
    }
    for k in ["budget", "warn_pct", "low_kwh"] {
        if let Some(v) = body.get(k).and_then(Value::as_f64) {
            if v < 0.0 {
                return Err(bad(format!("{k} tidak boleh negatif")));
            }
            cfg[k] = json!(v);
        }
    }
    if let Some(m) = body.get("meter_id") {
        cfg["meter_id"] = m.clone();
    }
    s.set_setting("energy", &cfg).await?;
    s.log("energy", "Pengaturan energi diubah", Some(&u.username), None).await;
    let _ = check(&s).await;
    summary(State(s)).await
}

#[derive(Deserialize)]
pub struct TokenInput {
    kwh: Option<f64>,
    rupiah: Option<f64>,
}

async fn set_balance(s: &AppState, kwh: f64) -> anyhow::Result<()> {
    let cfg = config(s).await;
    let at_meter = meter(s, &cfg).await?.as_ref().filter(|d| is_kwh_meter(d)).and_then(meter_value);
    s.set_setting("prepaid", &json!({ "balance_kwh": kwh, "at": Utc::now(), "at_meter": at_meter })).await?;
    // Saldo baru: peringatan token menipis boleh dikirim lagi nanti.
    let mut al = s.setting("energy_alerts").await.unwrap_or(json!({}));
    al["low_warned"] = json!(false);
    s.set_setting("energy_alerts", &al).await?;
    Ok(())
}

/// Isi token: kWh dari struk (atau nominal Rupiah) ditambahkan ke sisa saldo.
pub async fn topup(State(s): State<AppState>, Extension(u): Extension<CurrentUser>, Json(i): Json<TokenInput>) -> ApiResult<Value> {
    let tariff = tariff(&s).await;
    let add = match (i.kwh, i.rupiah) {
        (Some(k), _) if k > 0.0 => k,
        (_, Some(r)) if r > 0.0 => r / tariff,
        _ => return Err(bad("isi jumlah kWh atau nominal Rupiah")),
    };
    let sum = compute_summary(&s).await.map_err(|e| bad(e.to_string()))?;
    let remaining = sum.pointer("/prepaid/remaining_kwh").and_then(Value::as_f64).unwrap_or(0.0).max(0.0);
    let new_balance = remaining + add;
    set_balance(&s, new_balance).await.map_err(|e| bad(e.to_string()))?;
    let msg = format!("Token listrik diisi {:.1} kWh, saldo sekarang {:.1} kWh", add, new_balance);
    s.log("energy", &msg, Some(&u.username), None).await;
    summary(State(s)).await
}

/// Samakan saldo dengan angka sisa kWh yang tampil di meteran PLN.
pub async fn calibrate(State(s): State<AppState>, Extension(u): Extension<CurrentUser>, Json(i): Json<TokenInput>) -> ApiResult<Value> {
    let Some(k) = i.kwh.filter(|k| *k >= 0.0) else { return Err(bad("isi sisa kWh di meteran")) };
    set_balance(&s, k).await.map_err(|e| bad(e.to_string()))?;
    s.log("energy", &format!("Saldo token disamakan dengan meteran: {k:.1} kWh"), Some(&u.username), None).await;
    let _ = check(&s).await;
    summary(State(s)).await
}

/// Periksa batas biaya dan saldo token setiap 5 menit, kirim notifikasi sekali per ambang.
pub fn start(s: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(300));
        loop {
            tick.tick().await;
            if let Err(e) = check(&s).await {
                tracing::warn!("cek energi gagal: {e}");
            }
        }
    });
}

pub async fn check(s: &AppState) -> anyhow::Result<()> {
    let sum = compute_summary(s).await?;
    if sum["meter"].is_null() {
        return Ok(());
    }
    let cfg = &sum["config"];
    let mut al = s.setting("energy_alerts").await.unwrap_or(json!({}));
    let month = sum.pointer("/month/label").and_then(Value::as_str).unwrap_or("").to_string();
    if al.get("month").and_then(Value::as_str) != Some(month.as_str()) {
        al["month"] = json!(month);
        al["warned"] = json!([]);
    }
    let mut changed = false;
    let mut messages = vec![];
    if cfg["plan"] == "prepaid" {
        let low = cfg["low_kwh"].as_f64().unwrap_or(20.0);
        if let Some(rem) = sum.pointer("/prepaid/remaining_kwh").and_then(Value::as_f64) {
            let warned = al.get("low_warned").and_then(Value::as_bool).unwrap_or(false);
            if rem <= low && !warned {
                let days = sum.pointer("/prepaid/days_left").and_then(Value::as_f64);
                let extra = days.map(|d| format!(", cukup untuk sekitar {:.0} hari lagi", d.max(0.0))).unwrap_or_default();
                messages.push(format!("🔌 Token listrik tinggal {:.1} kWh{extra}. Waktunya isi token.", rem.max(0.0)));
                al["low_warned"] = json!(true);
                changed = true;
            }
        }
    } else if let Some(pct) = sum.pointer("/month/pct").and_then(Value::as_f64) {
        let warn = cfg["warn_pct"].as_f64().unwrap_or(80.0);
        let warned: Vec<i64> = al["warned"].as_array().map(|a| a.iter().filter_map(Value::as_i64).collect()).unwrap_or_default();
        let cost = sum.pointer("/month/cost").and_then(Value::as_f64).unwrap_or(0.0);
        let budget = sum.pointer("/month/budget").and_then(Value::as_f64).unwrap_or(0.0);
        let mut levels = vec![warn.round() as i64, 100];
        levels.dedup();
        // Kirim satu pesan untuk ambang tertinggi yang baru terlewati.
        let crossed: Vec<i64> = levels.into_iter().filter(|l| pct >= *l as f64 && !warned.contains(l)).collect();
        if let Some(&level) = crossed.iter().max() {
            messages.push(if level >= 100 {
                format!("💸 Biaya listrik bulan ini {} sudah melewati batas {}.", rupiah(cost), rupiah(budget))
            } else {
                format!("💡 Biaya listrik bulan ini {} sudah {:.0}% dari batas {}.", rupiah(cost), pct, rupiah(budget))
            });
            if let Some(a) = al["warned"].as_array_mut() {
                a.extend(crossed.iter().map(|l| json!(l)));
            }
            changed = true;
        }
    }
    if changed {
        s.set_setting("energy_alerts", &al).await?;
    }
    for m in messages {
        s.log("alert", &m, None, None).await;
        let _ = notify::send(s, &m, None).await;
    }
    Ok(())
}

pub fn rupiah(n: f64) -> String {
    let s = (n.round() as i64).abs().to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 {
            out.push('.');
        }
        out.push(c);
    }
    format!("Rp{}{out}", if n < 0.0 { "-" } else { "" })
}

#[cfg(test)]
mod tests {
    #[test]
    fn format_rupiah() {
        assert_eq!(super::rupiah(300000.0), "Rp300.000");
        assert_eq!(super::rupiah(1444.7), "Rp1.445");
        assert_eq!(super::rupiah(12.0), "Rp12");
    }
}
