//! Wind: a log-law profile with seeded gusts and lulls on the round clock.
//!
//! - Profile: u(h) = u10·ln((h + z0)/z0)/ln((10 + z0)/z0), the neutral atmospheric surface
//!   layer, with z0 = 0.03 m for open grassland ("open flat terrain; grass, few isolated
//!   obstacles" in the Davenport–Wieringa roughness classification, WMO Guide to
//!   Instruments and Methods of Observation, WMO-No. 8, Annex). A ball on the ground feels
//!   little of the wind; a ball at 30 m feels more than the 10 m reading.
//! - Gusts: longitudinal turbulence intensity I_u = 1/ln(z/z0) (Wieringa 1973; the form
//!   Eurocode EN 1991-1-4 uses), 0.17 at 10 m over grass; lateral at 0.75·I_u (ESDU 85020).
//!   Gust factors are seeded knots every few seconds, eased between, so a player can stand
//!   on the tee and wait for a lull — and the same seed gives every player the same air.

use crate::math::{clamp, cos, ln, sin, V3};
use crate::rng::{seed_of, Rng};
use serde::{Deserialize, Serialize};

pub const Z0: f64 = 0.03;
pub const GUST_PERIOD_S: f64 = 3.0;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Wind {
    /// Mean speed at 10 m, m/s.
    pub speed10: f64,
    /// Direction the wind blows toward, radians in the world XZ plane (0 = +X).
    pub toward: f64,
    /// Turbulence scale: 1 = open-terrain intensity, 0 = steady.
    pub gustiness: f64,
    pub seed: u64,
}

impl Wind {
    pub const CALM: Wind = Wind { speed10: 0.0, toward: 0.0, gustiness: 0.0, seed: 0 };

    #[inline]
    pub fn profile(h: f64) -> f64 {
        let h = clamp(h, 0.0, 500.0);
        ln((h + Z0) / Z0) / ln((10.0 + Z0) / Z0)
    }

    /// Gust multipliers (along, across) at round time t seconds.
    pub fn gust(&self, t: f64) -> (f64, f64) {
        if self.gustiness <= 0.0 || self.speed10 <= 0.0 {
            return (1.0, 0.0);
        }
        let iu = 1.0 / ln(10.0 / Z0) * self.gustiness;
        let k = if t <= 0.0 { 0.0 } else { t / GUST_PERIOD_S };
        let i = k as u64;
        let f = k - i as f64;
        let ease = 0.5 - 0.5 * cos(crate::math::PI * f);
        let (a0, c0) = self.knot(i, iu);
        let (a1, c1) = self.knot(i + 1, iu);
        (a0 + (a1 - a0) * ease, c0 + (c1 - c0) * ease)
    }

    fn knot(&self, i: u64, iu: f64) -> (f64, f64) {
        let mut r = Rng::new(seed_of(&[self.seed, i, 0x6775_7374]));
        let along = clamp(1.0 + iu * r.normal(), 0.35, 1.8);
        let across = clamp(0.75 * iu * r.normal(), -0.6, 0.6);
        (along, across)
    }

    /// Air velocity at round time t and position p (world frame, y up, y = ground height
    /// handled by the caller passing height above ground in p.y).
    pub fn at(&self, t: f64, height_above_ground: f64) -> V3 {
        if self.speed10 <= 0.0 {
            return V3::ZERO;
        }
        let (g_along, g_across) = self.gust(t);
        let u = self.speed10 * Wind::profile(height_above_ground);
        let dir = V3::new(cos(self.toward), 0.0, sin(self.toward));
        let side = V3::new(-sin(self.toward), 0.0, cos(self.toward));
        dir * (u * g_along) + side * (u * g_across)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_is_one_at_ten_metres_and_weak_at_the_ground() {
        assert!((Wind::profile(10.0) - 1.0).abs() < 1e-12);
        assert!(Wind::profile(0.5) < 0.6);
        assert!(Wind::profile(30.0) > 1.1);
    }

    #[test]
    fn gusts_are_seeded_and_continuous() {
        let w = Wind { speed10: 6.0, toward: 0.3, gustiness: 1.0, seed: 42 };
        let a = w.at(12.34, 20.0);
        let b = w.at(12.34, 20.0);
        assert_eq!(a.x.to_bits(), b.x.to_bits());
        let c = w.at(12.341, 20.0);
        assert!((a - c).len() < 0.05);
        let other = Wind { seed: 43, ..w };
        assert!((other.at(12.34, 20.0) - a).len() > 1e-6);
    }
}
