//! The PRD's first gate, as a test: a tour-average swing reproduces tour-average results
//! within 3 % of carry (Trackman 2023 PGA Tour averages; see src/calibration.rs).

use magnus_sim::aero::Aero;
use magnus_sim::calibration::{check_a, check_b, pct, wind_response, HEAD_BAND, TAIL_BAND, TRACKMAN_2023_PGA, WIND_LAUNCHES};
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
fn wind_helps_and_hurts_the_way_golfers_know() {
    // Every launch: a tailwind adds carry, a headwind costs more than a tailwind gives.
    // Tour launches also sit inside the coaching bands. Slow amateur launches get less from
    // a tailwind than the rule of thumb (they fly near the drag crisis, where losing
    // airspeed costs lift), so they are held to the sign and the asymmetry only.
    for &(name, ball, launch, spin) in WIND_LAUNCHES.iter() {
        let (head, tail) = wind_response(Aero::TOUR_BALL, ball, launch, spin);
        assert!(tail > 0.1, "{name}: a tailwind gives {tail:.2} % per mph");
        assert!(head > tail, "{name}: headwind {head:.2} vs tailwind {tail:.2} % per mph");
        if name.starts_with("tour") {
            assert!(head >= HEAD_BAND.0 && head <= HEAD_BAND.1, "{name}: headwind {head:.2} % per mph");
            assert!(tail >= TAIL_BAND.0 && tail <= TAIL_BAND.1, "{name}: tailwind {tail:.2} % per mph");
        }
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
