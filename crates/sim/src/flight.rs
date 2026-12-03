//! Ball flight: RK4 at a fixed 1 ms step.
//!
//! Frame: right-handed, Y up. Shots are computed in a local frame (X toward the target,
//! Z to the golfer's right) and rotated into the world by the caller.

use crate::aero::Aero;
use crate::atmos::Air;
use crate::math::{V3, PI};

/// USGA Equipment Rules, Part 3: ball weight at most 1.620 oz (45.93 g).
pub const BALL_MASS: f64 = 0.045_93;
/// USGA Equipment Rules, Part 3: diameter at least 1.680 in (42.67 mm).
pub const BALL_RADIUS: f64 = 0.021_335;
pub const BALL_DIAMETER: f64 = 2.0 * BALL_RADIUS;
pub const BALL_AREA: f64 = PI * BALL_RADIUS * BALL_RADIUS;
/// Standard gravity (CGPM 1901).
pub const GRAVITY: f64 = 9.806_65;
/// The step is fixed so every platform takes exactly the same steps (PRD: "RK4 at 1 ms").
pub const DT: f64 = 0.001;

#[derive(Clone, Copy, Debug, Default)]
pub struct Body {
    pub p: V3,
    pub v: V3,
    /// Spin vector, rad/s.
    pub w: V3,
}

#[derive(Clone, Copy, Debug)]
pub struct FlightModel {
    pub aero: Aero,
    pub air: Air,
}

#[derive(Clone, Copy)]
struct Deriv {
    dp: V3,
    dv: V3,
    dw: V3,
}

impl FlightModel {
    pub fn new(aero: Aero, air: Air) -> FlightModel {
        FlightModel { aero, air }
    }

    #[inline]
    fn deriv(&self, v: V3, w: V3, wind: V3) -> Deriv {
        let vr = v - wind;
        let speed = vr.len();
        let g = V3::new(0.0, -GRAVITY, 0.0);
        if speed < 1e-6 {
            return Deriv { dp: v, dv: g, dw: V3::ZERO };
        }
        let re = speed * BALL_DIAMETER / self.air.nu;
        let inv = 1.0 / speed;
        let w_par = vr * (w.dot(vr) * inv * inv);
        let w_perp = w - w_par;
        let s_total = w.len() * BALL_RADIUS * inv;
        let s_lift = w_perp.len() * BALL_RADIUS * inv;
        let (cd, cl) = self.aero.coefficients(re, s_total, s_lift);
        let k = 0.5 * self.air.rho * BALL_AREA / BALL_MASS;
        let drag = vr * (-k * cd * speed);
        let lift_dir = w_perp.cross(vr).norm();
        let lift = lift_dir * (k * cl * speed * speed);
        let dw = w * (-self.aero.spin_decay * speed / BALL_RADIUS);
        Deriv { dp: v, dv: drag + lift + g, dw }
    }

    /// One classical RK4 step. `wind(t, p)` gives the air velocity at a time and place.
    #[inline]
    pub fn step<W: Fn(f64, V3) -> V3>(&self, b: &Body, t: f64, dt: f64, wind: &W) -> Body {
        let h2 = dt * 0.5;
        let k1 = self.deriv(b.v, b.w, wind(t, b.p));
        let p2 = b.p + k1.dp * h2;
        let v2 = b.v + k1.dv * h2;
        let w2 = b.w + k1.dw * h2;
        let k2 = self.deriv(v2, w2, wind(t + h2, p2));
        let p3 = b.p + k2.dp * h2;
        let v3 = b.v + k2.dv * h2;
        let w3 = b.w + k2.dw * h2;
        let k3 = self.deriv(v3, w3, wind(t + h2, p3));
        let p4 = b.p + k3.dp * dt;
        let v4 = b.v + k3.dv * dt;
        let w4 = b.w + k3.dw * dt;
        let k4 = self.deriv(v4, w4, wind(t + dt, p4));
        let s = dt / 6.0;
        Body {
            p: b.p + (k1.dp + k2.dp * 2.0 + k3.dp * 2.0 + k4.dp) * s,
            v: b.v + (k1.dv + k2.dv * 2.0 + k3.dv * 2.0 + k4.dv) * s,
            w: b.w + (k1.dw + k2.dw * 2.0 + k3.dw * 2.0 + k4.dw) * s,
        }
    }
}

/// Summary of a flight to the launch height on flat ground, Trackman-style.
#[derive(Clone, Copy, Debug)]
pub struct FlatFlight {
    pub carry_m: f64,
    pub side_m: f64,
    pub apex_m: f64,
    pub land_angle_deg: f64,
    pub flight_time_s: f64,
    pub land_speed: f64,
    pub land: Body,
}

/// Fly from the origin until the ball returns to launch height (y = 0), no wind.
/// This is how Trackman's carry, height and land angle are defined.
pub fn fly_flat(model: &FlightModel, launch: Body) -> FlatFlight {
    let calm = |_t: f64, _p: V3| V3::ZERO;
    let mut b = launch;
    let mut t = 0.0;
    let mut apex = 0.0f64;
    let mut steps: u32 = 0;
    loop {
        let nb = model.step(&b, t, DT, &calm);
        steps += 1;
        t = steps as f64 * DT;
        if nb.p.y > apex {
            apex = nb.p.y;
        }
        if nb.p.y < 0.0 && nb.v.y < 0.0 && steps > 10 {
            // Linear interpolation of the crossing inside the last step.
            let f = b.p.y / (b.p.y - nb.p.y);
            let p = b.p + (nb.p - b.p) * f;
            let v = b.v + (nb.v - b.v) * f;
            let w = b.w + (nb.w - b.w) * f;
            let horiz = crate::math::hypot2(v.x, v.z);
            let land_angle = crate::math::atan2(-v.y, horiz) * (180.0 / PI);
            return FlatFlight {
                carry_m: crate::math::hypot2(p.x, p.z),
                side_m: p.z,
                apex_m: apex,
                land_angle_deg: land_angle,
                flight_time_s: t - DT + f * DT,
                land_speed: v.len(),
                land: Body { p, v, w },
            };
        }
        if steps > 30_000 {
            return FlatFlight {
                carry_m: crate::math::hypot2(nb.p.x, nb.p.z),
                side_m: nb.p.z,
                apex_m: apex,
                land_angle_deg: 0.0,
                flight_time_s: t,
                land_speed: nb.v.len(),
                land: nb,
            };
        }
        b = nb;
    }
}
