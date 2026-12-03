//! Every miss must have a nameable cause, and each cause must push the ball the right way.

use magnus_sim::aero::Aero;
use magnus_sim::calibration::{fly_launch, MPH};
use magnus_sim::clubs::ClubId;
use magnus_sim::impact::{impact, tour_delivery, Contact, Delivery};

fn carry_side(d: &Delivery, c: &Contact) -> (f64, f64, f64) {
    let l = impact(d, c);
    let model = magnus_sim::flight::FlightModel::new(Aero::TOUR_BALL, magnus_sim::calibration::trackman_air());
    let f = magnus_sim::flight::fly_flat(&model, magnus_sim::flight::Body { p: magnus_sim::math::V3::ZERO, v: l.v, w: l.w });
    let _ = fly_launch;
    (f.carry_m, f.side_m, l.spin_rpm)
}

#[test]
fn faster_swing_more_ball_speed_and_carry() {
    let mut d = tour_delivery(ClubId::Iron7);
    let slow = impact(&d, &Contact::CLEAN);
    let (c0, _, _) = carry_side(&d, &Contact::CLEAN);
    d.speed += 5.0 * MPH;
    let fast = impact(&d, &Contact::CLEAN);
    let (c1, _, _) = carry_side(&d, &Contact::CLEAN);
    assert!(fast.ball_speed > slow.ball_speed);
    assert!(c1 > c0);
}

#[test]
fn face_open_to_path_curves_right_for_a_right_hander() {
    for club in [ClubId::Driver, ClubId::Iron7] {
        let mut d = tour_delivery(club);
        d.face_deg = 3.0;
        d.path_deg = 0.0;
        let l = impact(&d, &Contact::CLEAN);
        assert!(l.spin_axis_deg > 0.0, "open face tilts the axis right");
        assert!(l.direction_deg > 0.0, "starts right, mostly with the face");
        let (_, side, _) = carry_side(&d, &Contact::CLEAN);
        assert!(side > 0.0);
        // Start direction mostly from the face: between half and all of the face angle.
        assert!(l.direction_deg > 0.5 * d.face_deg && l.direction_deg < d.face_deg);
        d.face_deg = -3.0;
        let (_, side_closed, _) = carry_side(&d, &Contact::CLEAN);
        assert!(side_closed < 0.0);
    }
}

#[test]
fn in_to_out_path_with_square_face_draws() {
    let mut d = tour_delivery(ClubId::Iron7);
    d.path_deg = 4.0;
    d.face_deg = 0.0;
    let l = impact(&d, &Contact::CLEAN);
    assert!(l.spin_axis_deg < 0.0, "face closed to path: draw spin");
    assert!(l.direction_deg > 0.0, "starts a touch right of the face, toward the path");
}

#[test]
fn off_centre_strikes_lose_smash() {
    for club in [ClubId::Driver, ClubId::Iron7] {
        let d = tour_delivery(club);
        let centre = impact(&d, &Contact::CLEAN).smash;
        for (toe, high) in [(0.015, 0.0), (-0.015, 0.0), (0.0, -0.010)] {
            let mut q = d;
            q.strike_toe = toe;
            q.strike_high = high;
            assert!(impact(&q, &Contact::CLEAN).smash < centre, "{club:?} at {toe},{high}");
        }
    }
}

#[test]
fn driver_gear_effect_toe_draws_heel_fades() {
    let mut d = tour_delivery(ClubId::Driver);
    d.strike_toe = 0.015;
    let toe = impact(&d, &Contact::CLEAN);
    d.strike_toe = -0.015;
    let heel = impact(&d, &Contact::CLEAN);
    assert!(toe.spin_axis_deg < 0.0, "toe: hook spin, axis {}", toe.spin_axis_deg);
    assert!(heel.spin_axis_deg > 0.0, "heel: slice spin, axis {}", heel.spin_axis_deg);
    // Bulge: the toe strike starts right, the heel strike left.
    assert!(toe.direction_deg > 0.0 && heel.direction_deg < 0.0);
}

#[test]
fn high_on_the_driver_face_launches_higher_with_less_spin() {
    let d = tour_delivery(ClubId::Driver);
    let mid = impact(&d, &Contact::CLEAN);
    let mut q = d;
    q.strike_high = 0.008;
    let high = impact(&q, &Contact::CLEAN);
    assert!(high.launch_deg > mid.launch_deg);
    assert!(high.spin_rpm < mid.spin_rpm);
}

#[test]
fn grass_between_face_and_ball_cuts_spin_a_flyer() {
    let d = tour_delivery(ClubId::Iron7);
    let clean = impact(&d, &Contact::CLEAN);
    let wet = impact(&d, &Contact { mu: 0.06, speed_keep: 1.0 });
    assert!(wet.slid && wet.spin_rpm < 0.75 * clean.spin_rpm);
    let (c_clean, _, _) = carry_side(&d, &Contact::CLEAN);
    let (c_fly, _, _) = carry_side(&d, &Contact { mu: 0.06, speed_keep: 1.0 });
    // Less spin, a lower-drag flight: a 7-iron flyer goes at least as far.
    assert!(c_fly > c_clean * 0.98, "{c_fly} vs {c_clean}");
}

#[test]
fn more_dynamic_loft_more_spin_and_launch() {
    let d = tour_delivery(ClubId::Iron7);
    let a = impact(&d, &Contact::CLEAN);
    let mut q = d;
    q.dloft_deg += 4.0;
    let b = impact(&q, &Contact::CLEAN);
    assert!(b.launch_deg > a.launch_deg && b.spin_rpm > a.spin_rpm);
}

#[test]
fn left_handed_mirror_flips_curve() {
    let mut d = tour_delivery(ClubId::Iron7);
    d.face_deg = 3.0;
    let l = impact(&d, &Contact::CLEAN).mirrored();
    assert!(l.direction_deg < 0.0 && l.spin_axis_deg < 0.0);
}
