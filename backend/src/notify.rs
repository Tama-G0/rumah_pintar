//! Notifikasi ke HP lewat bot Telegram.
//! Atur di halaman Pengaturan: token bot (dari @BotFather) dan chat id.

use anyhow::{bail, Context, Result};
use uuid::Uuid;

use crate::{models::Event, state::AppState};

/// Kirim pesan. Jika `camera` diisi, sertakan foto terbaru dari kamera tersebut.
pub async fn send(s: &AppState, text: &str, camera: Option<Uuid>) -> Result<()> {
    let _ = s.events.send(Event::Notification { message: text.to_string() });
    let token = s.setting_str("telegram_token").await;
    let chat = s.setting_str("telegram_chat_id").await;
    let (Some(token), Some(chat)) = (token, chat) else {
        s.log("notify", &format!("Notifikasi (Telegram belum diatur): {text}"), None, None).await;
        return Ok(());
    };
    let base = format!("https://api.telegram.org/bot{token}");
    let photo = match camera {
        Some(id) => snapshot(s, id).await.ok(),
        None => None,
    };
    let res = match photo {
        Some(bytes) => {
            let part = reqwest::multipart::Part::bytes(bytes).file_name("cctv.jpg").mime_str("image/jpeg")?;
            let form = reqwest::multipart::Form::new().text("chat_id", chat).text("caption", text.to_string()).part("photo", part);
            s.http.post(format!("{base}/sendPhoto")).multipart(form).send().await?
        }
        None => {
            s.http
                .post(format!("{base}/sendMessage"))
                .json(&serde_json::json!({ "chat_id": chat, "text": text }))
                .send()
                .await?
        }
    };
    if !res.status().is_success() {
        let body = res.text().await.unwrap_or_default();
        s.log("notify", &format!("Telegram gagal: {body}"), None, None).await;
        bail!("Telegram menolak: {body}");
    }
    s.log("notify", &format!("Notifikasi terkirim: {text}"), None, None).await;
    Ok(())
}

/// Ambil satu foto JPG dari kamera (snapshot, MJPEG lewat go2rtc, dll).
async fn snapshot(s: &AppState, id: Uuid) -> Result<Vec<u8>> {
    let d = s.get_device(id).await?.context("kamera tidak ditemukan")?;
    let url = d.cfg_str("url").context("URL kamera kosong")?;
    let snap_url = match d.cfg_str("stream") {
        Some("go2rtc") => format!(
            "{}/api/frame.jpeg?src={}",
            url.trim_end_matches('/'),
            d.cfg_str("src").unwrap_or(&d.name)
        ),
        Some("snapshot") => url.to_string(),
        _ => d.cfg_str("snapshot_url").context("kamera ini tidak punya URL snapshot")?.to_string(),
    };
    let bytes = s.http.get(snap_url).send().await?.error_for_status()?.bytes().await?;
    Ok(bytes.to_vec())
}
