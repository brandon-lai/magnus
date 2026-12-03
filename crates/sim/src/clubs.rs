//! The bag: club geometry, mass properties and tour-average delivery.
//!
//! Sources:
//! - Lofts and lengths: typical current tour-player specs (driver 9.5°, irons in 4°
//!   steps from a 33° 7-iron), the "standard" column of Maltby, *Golf Club Design,
//!   Fitting, Alteration & Repair* (4th ed.), adjusted to today's stronger lofts.
//! - Head masses: Maltby's standard head weights, rising about 7 g per iron
//!   (driver 200 g, 7-iron 268 g, sand wedge 300 g).
//! - COR and spin transfer: fitted per club to Trackman's smash factor and spin rate
//!   (calibration.rs, fitted.rs). The driver's effective COR comes out above the USGA's
//!   0.830 pendulum limit: a rigid two-body model with no shaft can't reach the tour's
//!   1.49 smash at 13.7° of spin loft, so the gap is lumped into that one number.
//! - Moments of inertia and CG depth: driver at 5,000 g·cm² heel-toe (USGA's cap is
//!   5,900), irons about 2,600 g·cm²; CG 38 mm behind a driver face, 8 mm behind an iron.
//! - Bulge and roll: 12 in (0.305 m) on drivers, 14 in on woods, 15 in on hybrids.
//! - Tour delivery (club speed, attack angle): Trackman 2023 PGA Tour averages.
//!   Dynamic loft: Trackman publishes 12.8° (driver) and 20.2° (6-iron); the rest are
//!   derived in calibration.rs and marked as such.

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum ClubId {
    Driver,
    Wood3,
    Wood5,
    Hybrid,
    Iron3,
    Iron4,
    Iron5,
    Iron6,
    Iron7,
    Iron8,
    Iron9,
    PitchingWedge,
    GapWedge,
    SandWedge,
    LobWedge,
    Putter,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Family {
    Wood,
    Hybrid,
    Iron,
    Wedge,
    Putter,
}

#[derive(Clone, Copy, Debug)]
pub struct ClubSpec {
    pub id: ClubId,
    pub name: &'static str,
    pub short: &'static str,
    pub family: Family,
    pub loft_deg: f64,
    pub length_in: f64,
    /// kg
    pub head_mass: f64,
    /// Effective coefficient of restitution at the face centre (fitted per club to
    /// Trackman's smash factor; see calibration.rs).
    pub cor: f64,
    /// Spin transfer: share of the rolling-contact spin the ball leaves with (fitted per
    /// club to Trackman's spin rate).
    pub spin_k: f64,
    /// kg·m², about the vertical axis through the CG (heel-toe twisting).
    pub moi_twist: f64,
    /// kg·m², about the heel-toe axis through the CG (high/low strikes).
    pub moi_tilt: f64,
    /// m, CG behind the face.
    pub cg_depth: f64,
    /// m, CG below the face centre.
    pub cg_below: f64,
    /// m, horizontal face curvature radius (0 = flat).
    pub bulge_r: f64,
    /// m, vertical face curvature radius (0 = flat).
    pub roll_r: f64,
    /// Tour-average club speed, mph (Trackman 2023; wedges below PW extrapolated).
    pub tour_speed_mph: f64,
    /// Tour-average attack angle, degrees (Trackman 2023).
    pub tour_attack_deg: f64,
    /// Tour-average dynamic loft, degrees (Trackman where published, else derived).
    pub tour_dloft_deg: f64,
    /// Sole bounce angle, degrees (turf and sand interaction).
    pub bounce_deg: f64,
}

const fn club(
    id: ClubId,
    name: &'static str,
    short: &'static str,
    family: Family,
    loft_deg: f64,
    length_in: f64,
    head_mass: f64,
    fit: cal::ClubFit,
    tour_speed_mph: f64,
    tour_attack_deg: f64,
    bounce_deg: f64,
) -> ClubSpec {
    let (moi_twist, moi_tilt, cg_depth, cg_below, bulge_r, roll_r) = match family {
        Family::Wood => {
            if loft_deg < 12.0 {
                (5.0e-4, 3.0e-4, 0.038, 0.004, 0.305, 0.305)
            } else {
                (3.0e-4, 1.8e-4, 0.026, 0.006, 0.356, 0.356)
            }
        }
        Family::Hybrid => (2.8e-4, 1.4e-4, 0.018, 0.005, 0.381, 0.381),
        Family::Iron => (2.6e-4, 0.9e-4, 0.008, 0.001, 0.0, 0.0),
        Family::Wedge => (2.7e-4, 0.9e-4, 0.006, 0.000, 0.0, 0.0),
        Family::Putter => (4.5e-4, 1.5e-4, 0.020, 0.000, 0.0, 0.0),
    };
    ClubSpec {
        id,
        name,
        short,
        family,
        loft_deg,
        length_in,
        head_mass,
        cor: fit.cor,
        spin_k: fit.spin_k,
        moi_twist,
        moi_tilt,
        cg_depth,
        cg_below,
        bulge_r,
        roll_r,
        tour_speed_mph,
        tour_attack_deg,
        tour_dloft_deg: fit.dloft_deg,
        bounce_deg,
    }
}

use crate::calibration as cal;

pub const CLUBS: [ClubSpec; 16] = [
    club(ClubId::Driver, "Driver", "D", Family::Wood, 9.5, 45.5, 0.200, cal::FIT_CLUBS[0], 115.0, -0.9, 0.0),
    club(ClubId::Wood3, "3-wood", "3W", Family::Wood, 15.0, 43.0, 0.212, cal::FIT_CLUBS[1], 110.0, -2.3, 0.0),
    club(ClubId::Wood5, "5-wood", "5W", Family::Wood, 18.0, 42.0, 0.218, cal::FIT_CLUBS[2], 106.0, -2.5, 0.0),
    club(ClubId::Hybrid, "Hybrid", "H", Family::Hybrid, 21.0, 40.5, 0.232, cal::FIT_CLUBS[3], 102.0, -2.4, 2.0),
    club(ClubId::Iron3, "3-iron", "3i", Family::Iron, 21.0, 39.0, 0.240, cal::FIT_CLUBS[4], 100.0, -2.5, 2.0),
    club(ClubId::Iron4, "4-iron", "4i", Family::Iron, 23.0, 38.5, 0.247, cal::FIT_CLUBS[5], 98.0, -2.9, 3.0),
    club(ClubId::Iron5, "5-iron", "5i", Family::Iron, 26.0, 38.0, 0.254, cal::FIT_CLUBS[6], 96.0, -3.4, 3.0),
    club(ClubId::Iron6, "6-iron", "6i", Family::Iron, 29.5, 37.5, 0.261, cal::FIT_CLUBS[7], 94.0, -3.7, 4.0),
    club(ClubId::Iron7, "7-iron", "7i", Family::Iron, 33.0, 37.0, 0.268, cal::FIT_CLUBS[8], 92.0, -3.9, 5.0),
    club(ClubId::Iron8, "8-iron", "8i", Family::Iron, 37.0, 36.5, 0.275, cal::FIT_CLUBS[9], 89.0, -4.2, 6.0),
    club(ClubId::Iron9, "9-iron", "9i", Family::Iron, 41.0, 36.0, 0.282, cal::FIT_CLUBS[10], 87.0, -4.3, 7.0),
    club(ClubId::PitchingWedge, "Pitching wedge", "PW", Family::Wedge, 45.5, 35.75, 0.289, cal::FIT_CLUBS[11], 84.0, -4.7, 8.0),
    // Below the pitching wedge Trackman publishes nothing: speeds and attack angles are
    // extrapolated (about −3 mph and −0.2° per club), fits carried from the PW.
    club(ClubId::GapWedge, "Gap wedge", "GW", Family::Wedge, 50.0, 35.5, 0.295, cal::FIT_CLUBS[12], 81.0, -4.9, 10.0),
    club(ClubId::SandWedge, "Sand wedge", "SW", Family::Wedge, 56.0, 35.25, 0.300, cal::FIT_CLUBS[13], 78.0, -5.1, 12.0),
    club(ClubId::LobWedge, "Lob wedge", "LW", Family::Wedge, 60.0, 35.0, 0.300, cal::FIT_CLUBS[14], 75.0, -5.2, 8.0),
    club(ClubId::Putter, "Putter", "P", Family::Putter, 3.0, 34.0, 0.350, cal::ClubFit { dloft_deg: 4.0, cor: 0.70, spin_k: 0.5 }, 0.0, 2.0, 0.0),
];

pub fn spec(id: ClubId) -> &'static ClubSpec {
    &CLUBS[id as usize]
}

/// The 14 clubs of the standard bag (no 3-iron, no lob wedge); the starter's used bag is
/// a subset of this.
pub const STANDARD_BAG: [ClubId; 14] = [
    ClubId::Driver,
    ClubId::Wood3,
    ClubId::Wood5,
    ClubId::Hybrid,
    ClubId::Iron4,
    ClubId::Iron5,
    ClubId::Iron6,
    ClubId::Iron7,
    ClubId::Iron8,
    ClubId::Iron9,
    ClubId::PitchingWedge,
    ClubId::GapWedge,
    ClubId::SandWedge,
    ClubId::Putter,
];

impl ClubId {
    pub fn from_short(s: &str) -> Option<ClubId> {
        CLUBS.iter().find(|c| c.short == s).map(|c| c.id)
    }
}
