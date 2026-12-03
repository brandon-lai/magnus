//! The ground: how a ball bounces, skids, rolls and drops.
//!
//! - Bounce: Penner, A. R. (2002), "The run of a golf ball", Can. J. Phys. 80, 931–940.
//!   The landing ball dents the turf, so it rebounds off a plane tilted back toward it by
//!   the crater angle θc = 15.4° · (v/18.6 m/s) · (θi/44.4°); normal restitution
//!   e = 0.510 − 0.0375·v + 0.000903·v² (v ≤ 20 m/s), 0.120 above; friction μ = 0.43.
//!   During the impact the ball either slides throughout or grips and leaves rolling;
//!   with enough backspin on a soft surface the rolling exit runs backwards: spin-back.
//!   Penner measured a green. Every other surface scales his numbers: firmer ground
//!   (links fairways, desert hardpan) dents less and returns more; rough and sand dent
//!   more and return less. Those scales are ours, set so the run-out matches what tour
//!   players see (a driver runs 10–30 yd on a firm fairway, a 7-iron checks on a green).
//! - Skid then roll: while the contact point slips, kinetic friction μs·g slows the ball
//!   and spins it up; slip decays at (7/2)·μs·g, then it rolls without slipping
//!   (Penner 2002, "The physics of putting", Can. J. Phys. 80, 83–96).
//! - Rolling on a slope: a = (5/7)·g·sin θ downhill for a rolling sphere, plus a rolling
//!   resistance set by the surface. On greens it comes from the Stimpmeter: the ball
//!   leaves the ramp at 1.83 m/s (6 ft/s, USGA Stimpmeter Instruction Booklet) and rolls
//!   the stimp reading, so a = v0² / (2·d).
//! - The cup: radius 54 mm (4.25 in, Rules of Golf, Definitions: "Hole"). Holmes (1991),
//!   "Putting: how a golf ball and hole interact", Am. J. Phys. 59, 129: a ball crossing
//!   the hole falls in if it is over the hole long enough to drop its own radius,
//!   t = √(2r/g) = 0.0659 s, so v_max = 2√(R² − b²)/0.0659 s for an offset b from the
//!   centre (1.64 m/s dead centre; Holmes measured 1.63).

use crate::course::Surface;
use crate::flight::{BALL_RADIUS, GRAVITY};
use crate::math::{clamp, cos, lerp, rad, sin, sqrt, V3};

pub const CUP_RADIUS: f64 = 0.054;
/// Stimpmeter release speed, m/s.
pub const STIMP_V0: f64 = 1.83;
/// Time for a ball over the hole to drop its own radius, s (Holmes 1991).
pub const CUP_DROP_S: f64 = 0.0659;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GroundParams {
    /// Scales Penner's normal restitution.
    pub e_scale: f64,
    /// Scales Penner's crater angle.
    pub crater: f64,
    /// Friction during a bounce.
    pub mu: f64,
    /// Rolling resistance, m/s².
    pub roll: f64,
    /// Extra resistance growing with the square of speed, 1/m: a fast ball on grass
    /// skims and skips through the blades rather than rolling on them.
    pub roll_k: f64,
    /// Kinetic friction while skidding.
    pub slide_mu: f64,
}

/// Crater scale on greens, soft and firm (ours: set so a tour pitching wedge spins back a
/// yard or three on a soft green and a tour 7-iron checks within a few yards; Penner's own
/// constants overshoot both on soft greens, spinning a wedge back 15 yards).
pub const GREEN_CRATER_SOFT: f64 = 0.9;
pub const GREEN_CRATER_FIRM: f64 = 0.55;
/// Fairway skim term, soft and firm, 1/m (ours: fitted so a tour drive runs about 20 yd
/// at medium firmness: PGA Tour 2023 average driving distance 299.9 yd against
/// Trackman's 282 yd average carry).
pub const FAIRWAY_K_SOFT: f64 = 0.3;
pub const FAIRWAY_K_FIRM: f64 = 0.035;

/// The skim term falls geometrically with firmness: wet grass grabs hard, dry grass barely.
fn fairway_k(f: f64) -> f64 {
    FAIRWAY_K_SOFT * crate::math::pow(FAIRWAY_K_FIRM / FAIRWAY_K_SOFT, f)
}

/// Rolling deceleration for a Stimpmeter reading in feet.
pub fn stimp_decel(stimp_ft: f64) -> f64 {
    let d = stimp_ft.max(4.0) * 0.3048;
    STIMP_V0 * STIMP_V0 / (2.0 * d)
}

/// Ground behaviour of a surface for a course firmness (0 soft … 1 firm) and green speed.
pub fn params(s: Surface, firm: f64, stimp_ft: f64) -> GroundParams {
    let f = clamp(firm, 0.0, 1.0);
    let green_roll = stimp_decel(stimp_ft);
    match s {
        // Penner measured greens of ordinary firmness; a soft green dents more.
        Surface::Green => GroundParams {
            e_scale: lerp(0.85, 1.15, f),
            crater: lerp(GREEN_CRATER_SOFT, GREEN_CRATER_FIRM, f),
            mu: 0.43,
            roll: green_roll,
            roll_k: 0.0,
            slide_mu: 0.3,
        },
        Surface::Fringe => GroundParams {
            e_scale: lerp(0.82, 1.1, f),
            crater: lerp(GREEN_CRATER_SOFT + 0.1, GREEN_CRATER_FIRM + 0.1, f),
            mu: 0.45,
            roll: green_roll * 2.4,
            roll_k: 0.02,
            slide_mu: 0.35,
        },
        Surface::Fairway | Surface::Tee => GroundParams {
            e_scale: lerp(0.8, 1.3, f),
            crater: lerp(1.4, 0.42, f),
            mu: 0.4,
            roll: lerp(1.45, 0.62, f),
            roll_k: fairway_k(f),
            slide_mu: 0.4,
        },
        Surface::FirstCut => GroundParams {
            e_scale: lerp(0.7, 1.0, f),
            crater: lerp(1.5, 0.7, f),
            mu: 0.5,
            roll: lerp(2.8, 1.8, f),
            roll_k: fairway_k(f) * 1.6,
            slide_mu: 0.45,
        },
        Surface::Rough => GroundParams { e_scale: 0.55, crater: 1.6, mu: 0.55, roll: lerp(6.5, 4.5, f), roll_k: 0.2, slide_mu: 0.6 },
        Surface::DeepRough => GroundParams { e_scale: 0.3, crater: 2.0, mu: 0.6, roll: 14.0, roll_k: 0.4, slide_mu: 0.8 },
        Surface::Bunker => GroundParams { e_scale: 0.06, crater: 3.0, mu: 0.75, roll: 22.0, roll_k: 0.0, slide_mu: 1.0 },
        Surface::PineStraw => GroundParams { e_scale: 0.45, crater: 1.4, mu: 0.5, roll: 4.2, roll_k: 0.15, slide_mu: 0.55 },
        Surface::Waste => GroundParams {
            e_scale: 1.35,
            crater: 0.35,
            mu: 0.38,
            roll: lerp(1.1, 0.75, f),
            roll_k: 0.03,
            slide_mu: 0.35,
        },
        Surface::Water | Surface::OutOfBounds => {
            GroundParams { e_scale: 0.55, crater: 1.6, mu: 0.55, roll: 6.0, roll_k: 0.2, slide_mu: 0.6 }
        }
    }
}

/// Penner's normal coefficient of restitution for an impact (normal) speed v, m/s.
pub fn penner_e(v: f64) -> f64 {
    if v <= 20.0 {
        0.510 - 0.0375 * v + 0.000903 * v * v
    } else {
        0.120
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Bounce {
    pub v: V3,
    pub w: V3,
    /// Speed into the ground along the true normal, m/s (for lies: plugging).
    pub v_in_n: f64,
    pub spun_back: bool,
}

/// One bounce off ground with unit normal `n`. v and w are the ball's velocity and spin.
pub fn bounce(v: V3, w: V3, n: V3, g: &GroundParams) -> Bounce {
    let r = BALL_RADIUS;
    let vn0 = v.dot(n);
    let v_in_n = (-vn0).max(0.0);
    let vt0 = v - n * vn0;
    let vt_len = vt0.len();
    let speed = v.len();
    // Impact angle to the surface and the crater it digs (Penner 2002).
    let theta_i = crate::math::atan2(v_in_n, vt_len);
    let theta_i_deg = crate::math::deg(theta_i);
    let theta_c_deg = 15.4 * (speed / 18.6) * (theta_i_deg / 44.4) * g.crater;
    // Penner fitted oblique landings. The crater forms ahead of the ball, so its tilt can
    // never pass the incoming direction: a ball dropping straight down digs a level pit.
    let cap = 45.0f64.min(0.8 * (90.0 - theta_i_deg));
    let theta_c = rad(clamp(theta_c_deg, 0.0, cap.max(0.0)));
    let t_hat = if vt_len > 1e-9 { vt0 * (1.0 / vt_len) } else { V3::new(1.0, 0.0, 0.0) };
    // The effective plane tilts back toward the incoming ball.
    let n_eff = (n * cos(theta_c) - t_hat * sin(theta_c)).norm();
    let vn = v.dot(n_eff);
    if vn >= 0.0 {
        return Bounce { v, w, v_in_n, spun_back: false };
    }
    let e = clamp(penner_e(-vn) * g.e_scale, 0.0, 0.95);
    let vt = v - n_eff * vn;
    // Slip of the contact point (at −r·n): u = vt − r (ω × n).
    let slip = vt - w.cross(n_eff) * r;
    let slip_len = slip.len();
    let j_max = g.mu * (1.0 + e) * (-vn);
    // Impulse per unit mass that would end the slip: (2/7)·|slip|.
    let j_roll = (2.0 / 7.0) * slip_len;
    let j = if slip_len > 1e-12 { slip * (-j_roll.min(j_max) / slip_len) } else { V3::ZERO };
    let v_out = vt + j + n_eff * (-e * vn);
    // Δω = (−r n) × J / I, with I = (2/5) m r² and J per unit mass.
    let dw = n_eff.cross(j) * (-(5.0 / 2.0) / r);
    let mut w_out = w + dw;
    // The turf scrubs spin about the normal (the sidespin a slice lands with).
    let w_n = n.dot(w_out);
    w_out = w_out - n * (w_n * 0.5);
    let spun_back = v_out.dot(t_hat) < 0.0 && vt_len > 0.5;
    Bounce { v: v_out, w: w_out, v_in_n, spun_back }
}

/// Holmes' capture speed for a ball crossing the hole at offset b from its centre.
pub fn capture_speed(b: f64) -> f64 {
    let r2 = CUP_RADIUS * CUP_RADIUS - b * b;
    if r2 <= 0.0 {
        return 0.0;
    }
    2.0 * sqrt(r2) / CUP_DROP_S
}

/// Downhill acceleration of a ball rolling without slipping on a surface with gradient
/// (gx, gz): (5/7)·g·sin θ along −∇h.
#[inline]
pub fn rolling_slope_accel(grad: [f64; 2]) -> [f64; 2] {
    let s2 = grad[0] * grad[0] + grad[1] * grad[1];
    let k = -(5.0 / 7.0) * GRAVITY / sqrt(1.0 + s2);
    [k * grad[0], k * grad[1]]
}

/// Downhill acceleration of a sliding ball (no rotational inertia share): g·sin θ.
#[inline]
pub fn sliding_slope_accel(grad: [f64; 2]) -> [f64; 2] {
    let s2 = grad[0] * grad[0] + grad[1] * grad[1];
    let k = -GRAVITY / sqrt(1.0 + s2);
    [k * grad[0], k * grad[1]]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn penner_restitution_is_continuous_at_20() {
        assert!((penner_e(20.0) - 0.12).abs() < 0.002);
        assert!(penner_e(2.0) > 0.4);
    }

    #[test]
    fn holmes_capture_speed_dead_centre() {
        let v = capture_speed(0.0);
        assert!((v - 1.63).abs() < 0.03, "{v}");
        assert!(capture_speed(0.05) < 0.7);
        assert_eq!(capture_speed(0.06), 0.0);
    }

    #[test]
    fn stimp_ten_decelerates_about_half_a_metre_per_s2() {
        let a = stimp_decel(10.0);
        assert!((a - 0.549).abs() < 0.01, "{a}");
    }

    #[test]
    fn steep_backspin_landing_on_soft_green_spins_back() {
        let g = params(Surface::Green, 0.15, 10.0);
        let n = V3::new(0.0, 1.0, 0.0);
        // A wedge landing: 17 m/s at 52 degrees, 7,000 rpm of backspin (about +Z).
        let a = rad(52.0);
        let v = V3::new(17.0 * cos(a), -17.0 * sin(a), 0.0);
        let w = V3::new(0.0, 0.0, 7000.0 / crate::impact::RPM);
        let b = bounce(v, w, n, &g);
        assert!(b.v.x < 0.5, "wedge should check hard or spin back: vx {}", b.v.x);
    }

    #[test]
    fn shallow_driver_landing_on_firm_fairway_runs_on() {
        let g = params(Surface::Fairway, 0.9, 10.0);
        let n = V3::new(0.0, 1.0, 0.0);
        let a = rad(38.0);
        let v = V3::new(28.0 * cos(a), -28.0 * sin(a), 0.0);
        let w = V3::new(0.0, 0.0, 2200.0 / crate::impact::RPM);
        let b = bounce(v, w, n, &g);
        assert!(b.v.x > 8.0, "driver keeps running: vx {}", b.v.x);
        assert!(b.v.y > 0.0);
    }
}
