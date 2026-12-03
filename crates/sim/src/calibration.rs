//! Calibration against Trackman's 2023 PGA Tour averages, and every fitted constant.
//!
//! Source: Trackman, "Introducing Updated Tour Averages" (2 May 2024),
//! https://www.trackman.com/blog/introducing-updated-tour-averages — PGA Tour 2023 table.
//! Trackman normalises to 77 °F (25 °C), sea level, no wind; we fly the checks in the same air.
//!
//! Two checks, both run by `cargo test` (tests/calibration.rs) and printed by
//! `cargo run --release -p magnus-sim --example calibrate`:
//!   (a) Trackman's launch conditions (ball speed, launch, spin) through the flight model:
//!       carry within 3 % — the PRD's success metric, "same launch conditions".
//!   (b) A tour-average delivery (club speed, attack angle, dynamic loft, centred strike)
//!       through the impact model, then the flight model: ball speed and carry within 3 %.
//!
//! What is fitted, what is derived, what is predicted:
//! - Fitted (flight): one ball for all twelve clubs — drag and lift against spin ratio,
//!   the drag crisis and its loss of lift, a Reynolds-number term (`FIT_AERO`). Spin decay
//!   is held at a literature value, not fitted.
//! - Fitted (impact): per club, an effective COR (from Trackman's smash factor) and a
//!   spin-transfer factor (from Trackman's spin rate); the tangential restitution e_t is a
//!   two-knot curve in spin loft, solved at the two clubs whose dynamic loft Trackman
//!   publishes (driver, 6-iron).
//! - Derived: dynamic loft for the other ten clubs, by inverting the launch angle with
//!   the fitted impact model.
//! - Predicted: carry, apex and land angle in (a) and (b); everything off-centre, open,
//!   closed, steep or shallow — the model's structure, not a fit, carries those.

use crate::aero::Aero;
use crate::atmos::{Air, Weather};
use crate::clubs::ClubId;
use crate::flight::{fly_flat, Body, FlightModel};
use crate::impact::{impact, tour_delivery, Contact, Launch};
use crate::math::{piecewise, V3};

pub const MPH: f64 = 0.447_04;
pub const YD: f64 = 0.914_4;

// ---- Fitted constants: generated into fitted.rs by the calibrate example -----------------

pub use crate::fitted::{ClubFit, E_T_KNOTS, FIT_AERO, FIT_CLUBS};

/// Share of the full rolling gear-effect spin that a real (brief, deforming) contact
/// passes on.
pub const GEAR_TRANSFER: f64 = 0.5;
/// COR falls away from the sweet spot: −6 % at 20 mm, the shape of published face maps.
pub const COR_FALLOFF_PER_M2: f64 = 0.06 / (0.02 * 0.02);

#[inline]
pub fn tangential_restitution(spin_loft_deg: f64) -> f64 {
    piecewise(&E_T_KNOTS, spin_loft_deg)
}

#[inline]
pub fn cor_falloff(offset_sq_m2: f64) -> f64 {
    let f = 1.0 - COR_FALLOFF_PER_M2 * offset_sq_m2;
    if f < 0.5 {
        0.5
    } else {
        f
    }
}

// ---- The published table ---------------------------------------------------------------

#[derive(Clone, Copy, Debug)]
pub struct TourRow {
    pub club: ClubId,
    pub club_mph: f64,
    pub attack_deg: f64,
    pub ball_mph: f64,
    pub smash: f64,
    pub launch_deg: f64,
    pub spin_rpm: f64,
    pub height_yd: f64,
    pub land_deg: f64,
    pub carry_yd: f64,
}

const fn row(
    club: ClubId,
    club_mph: f64,
    attack_deg: f64,
    ball_mph: f64,
    smash: f64,
    launch_deg: f64,
    spin_rpm: f64,
    height_yd: f64,
    land_deg: f64,
    carry_yd: f64,
) -> TourRow {
    TourRow { club, club_mph, attack_deg, ball_mph, smash, launch_deg, spin_rpm, height_yd, land_deg, carry_yd }
}

/// Trackman PGA Tour averages, 2023 season (published 2 May 2024).
pub const TRACKMAN_2023_PGA: [TourRow; 12] = [
    row(ClubId::Driver, 115.0, -0.9, 171.0, 1.49, 10.4, 2545.0, 35.0, 39.0, 282.0),
    row(ClubId::Wood3, 110.0, -2.3, 162.0, 1.47, 9.3, 3663.0, 32.0, 44.0, 249.0),
    row(ClubId::Wood5, 106.0, -2.5, 156.0, 1.47, 9.7, 4322.0, 33.0, 48.0, 236.0),
    row(ClubId::Hybrid, 102.0, -2.4, 149.0, 1.47, 10.2, 4587.0, 31.0, 49.0, 231.0),
    row(ClubId::Iron3, 100.0, -2.5, 145.0, 1.46, 10.3, 4404.0, 30.0, 48.0, 218.0),
    row(ClubId::Iron4, 98.0, -2.9, 140.0, 1.44, 10.8, 4782.0, 31.0, 49.0, 209.0),
    row(ClubId::Iron5, 96.0, -3.4, 135.0, 1.41, 11.9, 5280.0, 33.0, 50.0, 199.0),
    row(ClubId::Iron6, 94.0, -3.7, 130.0, 1.39, 14.0, 6204.0, 32.0, 50.0, 188.0),
    row(ClubId::Iron7, 92.0, -3.9, 123.0, 1.34, 16.1, 7124.0, 34.0, 51.0, 176.0),
    row(ClubId::Iron8, 89.0, -4.2, 118.0, 1.33, 17.8, 8078.0, 33.0, 51.0, 164.0),
    row(ClubId::Iron9, 87.0, -4.3, 112.0, 1.29, 20.0, 8793.0, 32.0, 52.0, 152.0),
    row(ClubId::PitchingWedge, 84.0, -4.7, 104.0, 1.24, 23.7, 9316.0, 32.0, 52.0, 142.0),
];

/// Trackman's normalised air: 25 °C, sea level. Humidity isn't stated; 50 % is assumed.
pub fn trackman_air() -> Air {
    Air::from_weather(&Weather { temp_c: 25.0, altitude_m: 0.0, humidity: 0.5 })
}

#[derive(Clone, Copy, Debug)]
pub struct Measured {
    pub ball_mph: f64,
    pub launch_deg: f64,
    pub spin_rpm: f64,
    pub height_yd: f64,
    pub land_deg: f64,
    pub carry_yd: f64,
}

pub fn fly_launch(aero: Aero, l: &Launch) -> Measured {
    let model = FlightModel::new(aero, trackman_air());
    let f = fly_flat(&model, Body { p: V3::ZERO, v: l.v, w: l.w });
    Measured {
        ball_mph: l.ball_speed / MPH,
        launch_deg: l.launch_deg,
        spin_rpm: l.spin_rpm,
        height_yd: f.apex_m / YD,
        land_deg: f.land_angle_deg,
        carry_yd: f.carry_m / YD,
    }
}

/// Check (a): Trackman's launch conditions through the flight model.
pub fn check_a(aero: Aero, r: &TourRow) -> Measured {
    let l = Launch::from_numbers(r.ball_mph * MPH, r.launch_deg, 0.0, r.spin_rpm, 0.0);
    fly_launch(aero, &l)
}

/// Check (b): the tour-average delivery through impact and flight.
pub fn check_b(r: &TourRow) -> Measured {
    let l = impact(&tour_delivery(r.club), &Contact::CLEAN);
    fly_launch(Aero::TOUR_BALL, &l)
}

pub fn pct(measured: f64, target: f64) -> f64 {
    (measured - target) / target * 100.0
}

// ---- Wind response ---------------------------------------------------------------------

/// Launches the wind check flies: three tour rows and three slower amateur deliveries
/// (ball mph, launch °, spin rpm). The slower ones matter most: they spend the longest
/// near the drag crisis, where a tailwind could otherwise rob lift instead of adding carry.
pub const WIND_LAUNCHES: [(&str, f64, f64, f64); 6] = [
    ("tour driver", 171.0, 10.4, 2545.0),
    ("tour 7-iron", 123.0, 16.1, 7124.0),
    ("tour pitching wedge", 104.0, 23.7, 9316.0),
    ("amateur driver", 130.0, 13.0, 3000.0),
    ("amateur 7-iron", 104.0, 19.0, 5800.0),
    ("slow 7-iron", 95.0, 20.0, 5500.0),
];

/// Carry change per mph of uniform wind along the line, in percent of still-air carry.
/// The coaching rule of thumb, which launch-monitor flight models reproduce: a headwind
/// costs about 1 % of carry per mph and a tailwind gives back about half that (for
/// example the wind charts at cubicalgolfer.com/golf-wind-adjustment-chart and
/// shouldiplaygolf.com/how-much-does-wind-affect-a-golf-ball). The bands are generous on
/// purpose: what they rule out is a tailwind that shortens a shot, or a headwind that
/// barely matters.
pub const HEAD_BAND: (f64, f64) = (0.6, 1.5);
pub const TAIL_BAND: (f64, f64) = (0.3, 0.8);

/// (headwind loss, tailwind gain), % of carry per mph, for a 10 mph wind.
pub fn wind_response(aero: Aero, ball_mph: f64, launch_deg: f64, spin_rpm: f64) -> (f64, f64) {
    let l = Launch::from_numbers(ball_mph * MPH, launch_deg, 0.0, spin_rpm, 0.0);
    let model = FlightModel::new(aero, trackman_air());
    let carry = |wind_mph: f64| {
        let w = V3::new(wind_mph * MPH, 0.0, 0.0);
        let air = |_t: f64, _p: V3| w;
        let mut b = Body { p: V3::ZERO, v: l.v, w: l.w };
        let mut n: u32 = 0;
        loop {
            let nb = model.step(&b, n as f64 * crate::flight::DT, crate::flight::DT, &air);
            n += 1;
            if nb.p.y < 0.0 && nb.v.y < 0.0 && n > 10 {
                let f = b.p.y / (b.p.y - nb.p.y);
                return b.p.x + (nb.p.x - b.p.x) * f;
            }
            if n > 30_000 {
                return nb.p.x;
            }
            b = nb;
        }
    };
    let c0 = carry(0.0);
    let head = (c0 - carry(-10.0)) / c0 * 10.0;
    let tail = (carry(10.0) - c0) / c0 * 10.0;
    (head, tail)
}

/// Squared distance outside the bands, summed over `WIND_LAUNCHES`.
pub fn wind_miss(aero: Aero) -> f64 {
    let out = |v: f64, b: (f64, f64)| if v < b.0 { b.0 - v } else if v > b.1 { v - b.1 } else { 0.0 };
    WIND_LAUNCHES
        .iter()
        .map(|&(_, b, l, s)| {
            let (h, t) = wind_response(aero, b, l, s);
            let (dh, dt) = (out(h, HEAD_BAND), out(t, TAIL_BAND));
            dh * dh + dt * dt
        })
        .sum()
}
