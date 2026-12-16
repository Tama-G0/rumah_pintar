//! Posisi matahari: terbit, terbenam, dan jadwal sholat (metode Kemenag RI:
//! Subuh 20°, Isya 18°, Ashar Syafi'i, ihtiyat 2 menit, 3 menit untuk Dzuhur dan Maghrib).
//! Rumus yang sama ada di frontend/solar.js.

use chrono::{Datelike, NaiveDate};

#[derive(Debug, Clone, Copy)]
pub struct Times {
    pub fajr: i32,
    pub sunrise: i32,
    pub dhuhr: i32,
    pub asr: i32,
    pub sunset: i32,
    pub maghrib: i32,
    pub isha: i32,
}

impl Times {
    /// Menit sejak tengah malam untuk nama kejadian.
    pub fn get(&self, name: &str) -> Option<i32> {
        Some(match name {
            "fajr" => self.fajr,
            "sunrise" => self.sunrise,
            "dhuhr" => self.dhuhr,
            "asr" => self.asr,
            "sunset" => self.sunset,
            "maghrib" => self.maghrib,
            "isha" => self.isha,
            _ => return None,
        })
    }
}

fn fix(a: f64, b: f64) -> f64 {
    a - b * (a / b).floor()
}

fn sun(jd: f64) -> (f64, f64) {
    let d = jd - 2451545.0;
    let g = fix(357.529 + 0.98560028 * d, 360.0);
    let q = fix(280.459 + 0.98564736 * d, 360.0);
    let l = fix(q + 1.915 * g.to_radians().sin() + 0.02 * (2.0 * g).to_radians().sin(), 360.0);
    let e = 23.439 - 0.00000036 * d;
    let ra = fix((e.to_radians().cos() * l.to_radians().sin()).atan2(l.to_radians().cos()).to_degrees() / 15.0, 24.0);
    let decl = (e.to_radians().sin() * l.to_radians().sin()).asin().to_degrees();
    let mut eqt = q / 15.0 - ra;
    eqt -= 24.0 * (eqt / 24.0).round();
    (decl, eqt)
}

fn hour_angle(alt: f64, lat: f64, decl: f64) -> f64 {
    let v = (alt.to_radians().sin() - lat.to_radians().sin() * decl.to_radians().sin())
        / (lat.to_radians().cos() * decl.to_radians().cos());
    v.clamp(-1.0, 1.0).acos().to_degrees() / 15.0
}

pub fn compute(date: NaiveDate, lat: f64, lng: f64, tz: f64) -> Times {
    let (y, m, d) = (date.year() as i64, date.month() as i64, date.day() as i64);
    let a = (14 - m) / 12;
    let yy = y + 4800 - a;
    let mm = m + 12 * a - 3;
    let jdn = d + (153 * mm + 2) / 5 + 365 * yy + yy / 4 - yy / 100 + yy / 400 - 32045;
    let jd = jdn as f64 - lng / 360.0;
    let (decl, eqt) = sun(jd);
    let dhuhr = 12.0 + tz - lng / 15.0 - eqt;
    let asr_alt = (1.0 / (1.0 + (lat - decl).abs().to_radians().tan())).atan().to_degrees();
    let ih = 2.0 / 60.0;
    let m = |h: f64| (h * 60.0 - 0.0001).ceil() as i32;
    Times {
        fajr: m(dhuhr - hour_angle(-20.0, lat, decl) + ih),
        sunrise: m(dhuhr - hour_angle(-0.833, lat, decl) - ih),
        dhuhr: m(dhuhr + ih + 1.0 / 60.0),
        asr: m(dhuhr + hour_angle(asr_alt, lat, decl) + ih),
        sunset: m(dhuhr + hour_angle(-0.833, lat, decl)),
        maghrib: m(dhuhr + hour_angle(-0.833, lat, decl) + ih + 1.0 / 60.0),
        isha: m(dhuhr + hour_angle(-18.0, lat, decl) + ih),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jakarta_desember() {
        // Pembanding: jadwal Kemenag Kota Jakarta 16 Des 2026 (Subuh 04:11, Dzuhur 11:52, Ashar 15:18, Maghrib 18:06, Isya 19:21)
        let t = compute(NaiveDate::from_ymd_opt(2026, 12, 16).unwrap(), -6.2088, 106.8456, 7.0);
        let hm = |v: i32| format!("{:02}:{:02}", v / 60, v % 60);
        assert_eq!(hm(t.fajr), "04:11");
        assert_eq!(hm(t.dhuhr), "11:52");
        assert_eq!(hm(t.asr), "15:18");
        assert_eq!(hm(t.maghrib), "18:06");
        assert_eq!(hm(t.isha), "19:21");
    }
}
