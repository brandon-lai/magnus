//! Lift and drag coefficients of a dimpled golf ball.
//!
//! Form (Smits & Smith 1994, "A new aerodynamic model of a golf ball in flight", Science
//! and Golf II, pp. 340–347): drag linear in spin ratio S = ωr/V, lift a power of S, spin
//! decaying in proportion to spin and speed:
//!
//!   C_D = C_d1 + C_d2·S + C_d3·f(Re) + C_dc·crisis(Re)
//!   C_L = C_l·S^p · (1 − C_lc·crisis(Re))
//!   dω/dt = −R_1·ω·V/r
//!
//! Their published constants (C_d1 0.24, C_d2 0.18, C_d3 0.06 with f(Re) a quarter sine
//! falling from Re = 9e4 over 2e5, C_l 0.54, p 0.4, R_1 2e-5) are kept as `SMITS_SMITH`
//! and reported in the calibration table, unfitted.
//!
//! The game's ball (`TOUR_BALL`) replaces their Reynolds term with the drag crisis that
//! still-air measurements of thirteen current production balls show: C_D near 0.5 at
//! Re = 5e4 falling to about 0.2 by Re = 1e5, with spinning balls showing "a drag crisis
//! similar to non-rotating balls" (Lyu, Kensrud, Smith & Tosaya 2018, "Aerodynamics of
//! golf balls in still air", Proceedings 2(6), 238). That crisis sits at 18–35 m/s: iron
//! shots slow into it near the apex and fall steeply; drivers stay above it and land
//! flatter, which is the pattern in Trackman's land angles. `crisis(Re)` is 1 below the
//! crisis and 0 above it, a smoothstep across it.
//!
//! The remaining constants are fitted to Trackman's 2023 tour averages (calibration.rs)
//! inside the ranges those sources report; spin decay stays within the 3–5 % per second
//! radar measurements show (Tavares, Shannon & Melvin 1999, "Golf ball spin decay model
//! based on radar measurements", Science and Golf III; Trackman Newsletter #7, as cited by
//! Lyu et al.).

use crate::math::{clamp, pow, sin, smoothstep, PI};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Aero {
    pub cd1: f64,
    pub cd2: f64,
    /// Smits & Smith's Reynolds term (quarter sine from `re_a1` over `re_a2`).
    pub cd3: f64,
    pub re_a1: f64,
    pub re_a2: f64,
    /// Drag-crisis amplitude and the Reynolds numbers where it begins and ends.
    pub cd_crisis: f64,
    pub re_crisis_lo: f64,
    pub re_crisis_hi: f64,
    pub cl: f64,
    pub cl_exp: f64,
    /// Fraction of lift lost below the crisis (laminar separation weakens the Magnus force).
    pub cl_crisis: f64,
    pub spin_decay: f64,
}

impl Aero {
    /// Smits & Smith's published constants, unfitted. Kept for the calibration report.
    pub const SMITS_SMITH: Aero = Aero {
        cd1: 0.24,
        cd2: 0.18,
        cd3: 0.06,
        re_a1: 90_000.0,
        re_a2: 200_000.0,
        cd_crisis: 0.0,
        re_crisis_lo: 50_000.0,
        re_crisis_hi: 100_000.0,
        cl: 0.54,
        cl_exp: 0.4,
        cl_crisis: 0.0,
        spin_decay: 2e-5,
    };

    /// The ball the game flies: fitted in calibration.rs (`cargo run --release -p
    /// magnus-sim --example calibrate fit`).
    pub const TOUR_BALL: Aero = crate::calibration::FIT_AERO;

    #[inline]
    pub fn crisis(&self, re: f64) -> f64 {
        1.0 - smoothstep(self.re_crisis_lo, self.re_crisis_hi, re)
    }

    /// (C_D, C_L) for a Reynolds number and spin ratios. `s_total` uses the whole spin
    /// vector (skin friction acts whatever the axis); `s_lift` only the part of spin
    /// perpendicular to the airflow, because spin along the flow makes no lift.
    #[inline]
    pub fn coefficients(&self, re: f64, s_total: f64, s_lift: f64) -> (f64, f64) {
        let f_re = 1.0 - sin(0.5 * PI * clamp((re - self.re_a1) / self.re_a2, 0.0, 1.0));
        let cr = self.crisis(re);
        // The published fits span S up to about 0.4; hold S there so a flop shot stays sane.
        let st = clamp(s_total, 0.0, 0.45);
        let sl = clamp(s_lift, 0.0, 0.45);
        let cd = self.cd1 + self.cd2 * st + self.cd3 * f_re + self.cd_crisis * cr;
        let cl = if sl > 0.0 { self.cl * pow(sl, self.cl_exp) * (1.0 - self.cl_crisis * cr) } else { 0.0 };
        (cd, cl)
    }
}
