//! Club–ball impact: from the delivery (what the hands did) to the launch (what the ball does).
//!
//! An impulse model of a ball (mass m, radius r, I = 2/5·m·r²) struck by a club head at a
//! point on its face. Frame: X toward the target, Y up, Z to a right-handed golfer's right.
//!
//! - Normal: u_n = (1 + e)·v_n / (1 + m/M_eff), the two-body collision with restitution e.
//!   M_eff is the head's effective mass at the strike point:
//!   1/M_eff = 1/M + x²/I_twist + y²/I_tilt for a strike x across and y above the CG.
//!   Off-centre, the head twists, M_eff falls and so does ball speed (smash drops).
//! - Tangential: the ball grips the face, rolls and recoils elastically:
//!   u_t = (1 + e_t)·v_t / (7/2 + m/M), with e_t the tangential restitution (Cross 2002,
//!   "Grip-slip behavior of a bouncing ball", Am. J. Phys. 70, 1093), capped by
//!   friction |u_t| ≤ μ·u_n. Grass or water between face and ball lowers μ: the ball
//!   slides, spin drops and the shot flies (a "flyer").
//! - Spin: ω = k·(5/2)·u_t/r about t̂ × n, the axis set by the face and the path together
//!   (the D-plane). k < 1 is the shorter lever arm of a compressed ball and the real
//!   ball's moment of inertia; fitted to Trackman in `calibration.rs`.
//! - Gear effect: a strike off the CG twists the head (Ω = J_n·offset/I); the face at the
//!   strike point, a CG-depth in front of the axis, drags the ball's back across and spins
//!   it the other way (Cross & Nathan 2007, "Experimental study of the gear effect in ball
//!   collisions", Am. J. Phys. 75, 658). Toe strikes hook, heel strikes slice, high strikes
//!   spin less. Deep-CG woods show it; shallow-CG irons barely do.
//! - Bulge and roll: a wood's curved face turns the normal at the strike point, which
//!   offsets the gear effect (a toe strike starts right and draws back).

use crate::calibration as cal;
use crate::clubs::{spec, ClubId, ClubSpec};
use crate::flight::{BALL_MASS, BALL_RADIUS};
use crate::math::{acos, atan2, clamp, cos, deg, hypot2, rad, sin, V3};
use serde::{Deserialize, Serialize};

pub const RPM: f64 = 60.0 / (2.0 * crate::math::PI);

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Delivery {
    pub club: ClubId,
    /// Club head speed at impact, m/s.
    pub speed: f64,
    /// Club path to the target line, degrees; + is in-to-out (right, for a right-hander).
    pub path_deg: f64,
    /// Attack angle, degrees; + is upward.
    pub attack_deg: f64,
    /// Face angle to the target line, degrees; + is open (right, for a right-hander).
    pub face_deg: f64,
    /// Dynamic loft at impact, degrees.
    pub dloft_deg: f64,
    /// Strike location from the sweet spot, metres: + toward the toe.
    pub strike_toe: f64,
    /// Strike location from the sweet spot, metres: + higher on the face.
    pub strike_high: f64,
}

/// How clean the contact was. The lie and a fat strike set these; the hands never do.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Contact {
    /// Face–ball friction. Dry and clean is 0.4; grass or water between them lowers it.
    pub mu: f64,
    /// Fraction of club speed left at the ball after turf, sand or grass before it.
    pub speed_keep: f64,
}

impl Contact {
    /// A dry face on a dry ball: rubber-like polyurethane on steel grips at μ ≈ 0.4.
    pub const CLEAN: Contact = Contact { mu: 0.4, speed_keep: 1.0 };
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Launch {
    /// m/s
    pub ball_speed: f64,
    pub launch_deg: f64,
    /// Horizontal launch direction, degrees; + is right.
    pub direction_deg: f64,
    pub spin_rpm: f64,
    /// Spin-axis tilt, degrees; + tilts right (fade or slice spin for anyone).
    pub spin_axis_deg: f64,
    pub smash: f64,
    pub spin_loft_deg: f64,
    pub face_to_path_deg: f64,
    /// Ball velocity, local frame, m/s.
    pub v: V3,
    /// Ball spin, local frame, rad/s.
    pub w: V3,
    /// True when friction capped the grip: the ball slid up the face.
    pub slid: bool,
}

/// Unit face normal for a loft (up from vertical face) and face angle (+ right).
#[inline]
pub fn face_normal(loft: f64, face: f64) -> V3 {
    V3::new(cos(loft) * cos(face), sin(loft), cos(loft) * sin(face))
}

/// Unit club-head velocity direction for an attack angle (+ up) and path (+ right).
#[inline]
pub fn club_direction(attack: f64, path: f64) -> V3 {
    V3::new(cos(attack) * cos(path), sin(attack), cos(attack) * sin(path))
}

pub fn impact(d: &Delivery, c: &Contact) -> Launch {
    impact_with(spec(d.club), d, c)
}

pub fn impact_with(s: &ClubSpec, d: &Delivery, c: &Contact) -> Launch {
    impact_tuned(s, d, c, &Tune::NONE)
}

/// Overrides for the calibration harness: solve for the restitution, recoil and spin
/// transfer a club needs. Gameplay always uses `Tune::NONE`.
#[derive(Clone, Copy, Debug, Default)]
pub struct Tune {
    pub cor: Option<f64>,
    pub et: Option<f64>,
    pub k: Option<f64>,
}

impl Tune {
    pub const NONE: Tune = Tune { cor: None, et: None, k: None };
}

pub fn impact_tuned(s: &ClubSpec, d: &Delivery, c: &Contact, tune: &Tune) -> Launch {
    let m = BALL_MASS;
    let r = BALL_RADIUS;

    let mut face = rad(d.face_deg);
    let mut loft = rad(d.dloft_deg);
    if s.bulge_r > 0.0 {
        face += d.strike_toe / s.bulge_r;
    }
    if s.roll_r > 0.0 {
        loft += d.strike_high / s.roll_r;
    }
    let n = face_normal(loft, face);
    let speed = d.speed * clamp(c.speed_keep, 0.0, 1.0);
    let vc = club_direction(rad(d.attack_deg), rad(d.path_deg)) * speed;
    let vn = vc.dot(n);
    if speed < 1e-6 || vn <= 1e-6 {
        return Launch::none(d);
    }
    let vt_vec = vc - n * vn;
    let vt = vt_vec.len();
    let t_hat = if vt > 1e-9 {
        vt_vec * (1.0 / vt)
    } else {
        // Square, zero spin loft: "down the face" in the vertical plane.
        V3::new(sin(loft), -cos(loft), 0.0)
    };
    let spin_loft = acos(clamp(vn / speed, -1.0, 1.0));

    // Effective head mass at the strike point. The CG sits behind the sweet spot
    // horizontally and `cg_below` under it.
    let x = d.strike_toe;
    let y = d.strike_high + s.cg_below;
    let inv_m_eff = 1.0 / s.head_mass + x * x / s.moi_twist + y * y / s.moi_tilt;
    let off2 = d.strike_toe * d.strike_toe + d.strike_high * d.strike_high;
    let e = tune.cor.unwrap_or(s.cor) * cal::cor_falloff(off2);
    let un = (1.0 + e) * vn / (1.0 + m * inv_m_eff);

    let sl_deg = deg(spin_loft);
    let et = tune.et.unwrap_or_else(|| cal::tangential_restitution(sl_deg));
    let mut ut = (1.0 + et) * vt / (3.5 + m / s.head_mass);
    let ut_max = c.mu.max(0.0) * un;
    let slid = ut > ut_max;
    if slid {
        ut = ut_max;
    }

    let u = n * un + t_hat * ut;
    let spin_dir = t_hat.cross(n).norm();
    let k = tune.k.unwrap_or(s.spin_k);
    let mut w = spin_dir * (k * 2.5 * ut / r);

    // Gear effect: angular impulse J_n·offset twists the head; the strike point, a CG-depth
    // in front of the CG, moves sideways (or up) and rolls the ball the other way.
    let jn = m * un;
    let omega_twist = jn * x / s.moi_twist;
    let omega_tilt = jn * y / s.moi_tilt;
    let k_gear = cal::GEAR_TRANSFER * (5.0 / 7.0) * s.cg_depth / r;
    w = w + V3::new(0.0, omega_twist * k_gear, -omega_tilt * k_gear);

    let ball_speed = u.len();
    let horiz = hypot2(u.x, u.z);
    let launch = deg(atan2(u.y, horiz));
    let direction = deg(atan2(u.z, u.x));
    let spin_rpm = w.len() * RPM;
    let spin_axis = deg(atan2(-w.y, w.z));
    Launch {
        ball_speed,
        launch_deg: launch,
        direction_deg: direction,
        spin_rpm,
        spin_axis_deg: spin_axis,
        smash: ball_speed / d.speed.max(1e-9),
        spin_loft_deg: sl_deg,
        face_to_path_deg: d.face_deg - d.path_deg,
        v: u,
        w,
        slid,
    }
}

impl Launch {
    fn none(d: &Delivery) -> Launch {
        Launch {
            ball_speed: 0.0,
            launch_deg: 0.0,
            direction_deg: 0.0,
            spin_rpm: 0.0,
            spin_axis_deg: 0.0,
            smash: 0.0,
            spin_loft_deg: 0.0,
            face_to_path_deg: d.face_deg - d.path_deg,
            v: V3::ZERO,
            w: V3::ZERO,
            slid: false,
        }
    }

    /// Build a launch from monitor-style numbers (check a: Trackman's launch conditions).
    pub fn from_numbers(ball_speed: f64, launch_deg: f64, direction_deg: f64, spin_rpm: f64, axis_deg: f64) -> Launch {
        let la = rad(launch_deg);
        let dir = rad(direction_deg);
        let v = V3::new(cos(la) * cos(dir), sin(la), cos(la) * sin(dir)) * ball_speed;
        let ax = rad(axis_deg);
        // Backspin about +Z (horizontal, perpendicular to the flight), tilted by the axis.
        let omega = spin_rpm / RPM;
        let side = V3::new(-sin(dir), 0.0, cos(dir));
        let w = (side * cos(ax) + V3::new(0.0, -sin(ax), 0.0)) * omega;
        Launch {
            ball_speed,
            launch_deg,
            direction_deg,
            spin_rpm,
            spin_axis_deg: axis_deg,
            smash: 0.0,
            spin_loft_deg: 0.0,
            face_to_path_deg: 0.0,
            v,
            w,
            slid: false,
        }
    }

    /// Mirror a right-handed launch for a left-handed golfer (z → −z; spin is a
    /// pseudovector, so ω → (−ωx, −ωy, ωz)).
    pub fn mirrored(&self) -> Launch {
        let mut l = *self;
        l.v = V3::new(self.v.x, self.v.y, -self.v.z);
        l.w = V3::new(-self.w.x, -self.w.y, self.w.z);
        l.direction_deg = -self.direction_deg;
        l.spin_axis_deg = -self.spin_axis_deg;
        l
    }
}

/// The tour-average delivery for a club: Trackman 2023 club speed and attack angle, a
/// square face on a straight path, a centred strike.
pub fn tour_delivery(club: ClubId) -> Delivery {
    let s = spec(club);
    Delivery {
        club,
        speed: s.tour_speed_mph * crate::calibration::MPH,
        path_deg: 0.0,
        attack_deg: s.tour_attack_deg,
        face_deg: 0.0,
        dloft_deg: s.tour_dloft_deg,
        strike_toe: 0.0,
        strike_high: 0.0,
    }
}

/// Ball speed lost for a sweet-spot strike versus a given offset, as a fraction.
pub fn smash_ratio(club: ClubId, toe: f64, high: f64) -> f64 {
    let mut d = tour_delivery(club);
    let base = impact(&d, &Contact::CLEAN).ball_speed;
    d.strike_toe = toe;
    d.strike_high = high;
    impact(&d, &Contact::CLEAN).ball_speed / base
}
