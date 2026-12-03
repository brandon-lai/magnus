//! The weekly event: one setup per ISO week, the same for everyone. The week's seed picks
//! the course, the nine, the pin sheet and the weather; the server rebuilds the same setup
//! from the same week and refuses a round played under any other.
//!
//! Everyone plays as the same golfer (the event golfer below), not their career character.
//! A leaderboard is only fair if the one thing that differs between entries is the hands,
//! and the server cannot verify a career it never saw.

use crate::atmos::Weather;
use crate::course::CourseSpec;
use crate::rng::{hash_str, js_safe, Rng};
use crate::round::{Conditions, Kit, Player};
use crate::swing::Body;
use crate::wind::Wind;
use serde::{Deserialize, Serialize};

/// The event golfer: a strong amateur's speed (105 mph driver, about a scratch player's,
/// from Trackman's published amateur averages by handicap) with fitted clubs.
pub const EVENT_PLAYER: Player = Player { body: Body { driver_mph: 105.0, composure: 1.0, fatigue: 0.0 }, kit: Kit::FITTED, left_handed: false };

/// The tee the weekly event plays from.
pub const EVENT_TEE: &str = "medal";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WeeklySetup {
    /// "2025-W49".
    pub week: String,
    pub year: i32,
    pub number: u32,
    pub seed: u64,
    pub course: String,
    pub holes: Vec<u32>,
    pub tee: String,
    pub conditions: Conditions,
    pub player: Player,
    /// Unix ms when the week opens (Monday 00:00 UTC) and closes.
    pub opens_ms: f64,
    pub closes_ms: f64,
}

/// Days since 1970-01-01 to a civil date (Howard Hinnant's algorithm).
pub fn civil(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    (y, m, d)
}

/// Days since 1970-01-01 of a civil date.
pub fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let m = m as i64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// ISO-8601 week of a day (days since 1970-01-01): (ISO year, week 1..=53, Monday's day).
pub fn iso_week(days: i64) -> (i64, u32, i64) {
    // 1970-01-01 was a Thursday; ISO weekday 1 = Monday.
    let wd = (days + 3).rem_euclid(7) + 1;
    let monday = days - (wd - 1);
    let thursday = monday + 3;
    let (y, _, _) = civil(thursday);
    let jan1 = days_from_civil(y, 1, 1);
    let week = ((thursday - jan1) / 7 + 1) as u32;
    (y, week, monday)
}

/// The setup for the ISO week containing `days`, over the courses in rotation.
pub fn setup(days: i64, courses: &[&CourseSpec]) -> WeeklySetup {
    let (year, number, monday) = iso_week(days);
    let week = format!("{year}-W{number:02}");
    let seed = js_safe(hash_str(&format!("magnus-weekly-{week}")));
    let mut r = Rng::new(seed);
    let course = courses[(((year * 53) + number as i64).rem_euclid(courses.len() as i64)) as usize];
    let n = course.holes.len() as u32;
    // Nine holes: a session, not an afternoon. Front nine on odd weeks, back on even.
    let holes: Vec<u32> = if n >= 18 && number % 2 == 0 { (10..=18).collect() } else { (1..=n.min(9)).collect() };
    let (t_lo, t_hi, w_lo, w_hi, h_lo, h_hi) = match course.style.as_str() {
        // Links by the North Sea: cool, and the wind is the course's defence.
        "links" => (9.0, 19.0, 3.0, 10.0, 0.6, 0.9),
        // Inland heath: mild, sheltered by pines.
        "heathland" => (10.0, 24.0, 1.0, 6.0, 0.5, 0.8),
        // High desert: warm, dry, afternoon breeze.
        _ => (18.0, 34.0, 1.5, 7.0, 0.12, 0.35),
    };
    let weather = Weather { temp_c: r.range(t_lo, t_hi), altitude_m: course.altitude_m, humidity: r.range(h_lo, h_hi) };
    let wind = Wind {
        speed10: r.range(w_lo, w_hi),
        toward: r.range(-core::f64::consts::PI, core::f64::consts::PI),
        gustiness: r.range(0.15, 0.4),
        seed: js_safe(r.next_u64()),
    };
    let firm = (course.firmness + r.range(-0.12, 0.12)).clamp(0.05, 0.95);
    let stimp = course.stimp_ft + r.range(-0.8, 0.8);
    let day = r.below(4) as usize;
    let opens = monday as f64 * 86_400_000.0;
    WeeklySetup {
        week,
        year: year as i32,
        number,
        seed,
        course: course.id.clone(),
        holes,
        tee: EVENT_TEE.into(),
        conditions: Conditions { weather, wind, firm, stimp, day },
        player: EVENT_PLAYER,
        opens_ms: opens,
        closes_ms: opens + 7.0 * 86_400_000.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_weeks_match_the_calendar() {
        // 2026-01-01 is a Thursday: week 1 of 2026. 2027-01-01 is a Friday: week 53 of 2026.
        assert_eq!(iso_week(days_from_civil(2026, 1, 1)).0, 2026);
        assert_eq!(iso_week(days_from_civil(2026, 1, 1)).1, 1);
        assert_eq!(iso_week(days_from_civil(2027, 1, 1)), (2026, 53, days_from_civil(2026, 12, 28)));
        // 2024-12-30 (a Monday) is week 1 of 2025.
        assert_eq!(iso_week(days_from_civil(2024, 12, 30)), (2025, 1, days_from_civil(2024, 12, 30)));
        assert_eq!(iso_week(days_from_civil(2025, 12, 3)).1, 49);
        assert_eq!(civil(days_from_civil(2028, 2, 29)), (2028, 2, 29));
    }

    #[test]
    fn seeds_survive_a_trip_through_javascript() {
        let spec: CourseSpec = serde_json::from_str(
            r#"{"id":"x","name":"X","style":"links","lat":56,"lon":-2,"altitude_m":5,"utc_offset_h":0,
               "firmness":0.5,"stimp_ft":10,"outer":"DeepRough","holes":[]}"#,
        )
        .unwrap();
        for d in 0..400 {
            let w = setup(20_000 + 7 * d, &[&spec]);
            assert!(w.seed <= crate::rng::JS_MAX_SAFE && w.conditions.wind.seed <= crate::rng::JS_MAX_SAFE);
        }
    }
}
