//! The PRD's first gate, as a test: a tour-average swing reproduces tour-average results
//! within 3 % of carry (Trackman 2023 PGA Tour averages; see src/calibration.rs).

use magnus_sim::aero::Aero;
use magnus_sim::calibration::{check_a, check_b, pct, TRACKMAN_2023_PGA};
use magnus_sim::clubs::spec;

const GATE: f64 = 3.0;

#[test]
fn check_a_trackman_launch_conditions_carry_within_3pct() {
    for r in TRACKMAN_2023_PGA.iter() {
        let m = check_a(Aero::TOUR_BALL, r);
        let e = pct(m.carry_yd, r.carry_yd);
        assert!(e.abs() < GATE, "{}: carry {:.1} yd vs {} ({:+.2} %)", spec(r.club).name, m.carry_yd, r.carry_yd, e);
    }
}

#[test]
fn check_b_tour_delivery_ball_speed_and_carry_within_3pct() {
    for r in TRACKMAN_2023_PGA.iter() {
        let m = check_b(r);
        let eb = pct(m.ball_mph, r.ball_mph);
        let ec = pct(m.carry_yd, r.carry_yd);
        assert!(eb.abs() < GATE, "{}: ball {:.1} mph vs {} ({:+.2} %)", spec(r.club).name, m.ball_mph, r.ball_mph, eb);
        assert!(ec.abs() < GATE, "{}: carry {:.1} yd vs {} ({:+.2} %)", spec(r.club).name, m.carry_yd, r.carry_yd, ec);
    }
}

#[test]
fn flight_shape_stays_close_to_trackman() {
    // Not the gate, but a guard on the shape: apex and land angle within 7 % everywhere
    // (Trackman's rounded, population-averaged heights are not smooth from club to club).
    for r in TRACKMAN_2023_PGA.iter() {
        let m = check_a(Aero::TOUR_BALL, r);
        assert!(pct(m.height_yd, r.height_yd).abs() < 7.0, "{} apex {:.1} vs {}", spec(r.club).name, m.height_yd, r.height_yd);
        assert!(pct(m.land_deg, r.land_deg).abs() < 7.0, "{} land {:.1} vs {}", spec(r.club).name, m.land_deg, r.land_deg);
    }
}
