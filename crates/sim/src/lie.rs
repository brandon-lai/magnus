//! Lies: what the ground does to the strike. Physics, never a penalty number.
//!
//! A lie changes four things the impact model already understands:
//! - friction between face and ball (grass, water or sand trapped between them lowers it,
//!   so the ball slides up the face with less spin: the flyer);
//! - club speed lost to grass or sand before the ball;
//! - the face, when long grass wraps the hosel and shuts it;
//! - where the ball sits (perched up, sitting down, below the surface), which moves the
//!   strike up or down the face and decides whether the club meets turf or sand first.
//!
//! Slopes come from the terrain under the ball: uphill adds loft and attack, downhill
//! takes them away; a ball above the feet points a lofted face left (its normal tilts
//! with the toe up by atan(tan(loft)·sin(slope))), below the feet points it right.

use crate::course::Surface;
use crate::math::{atan, deg, rad, sin, tan};
use crate::rng::Rng;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Lie {
    Tee,
    /// A tight fairway lie.
    Fairway,
    FirstCut,
    Rough,
    /// In the rough and sitting down.
    RoughDown,
    /// In the rough and perched up on the grass.
    Fluffy,
    DeepRough,
    BunkerClean,
    /// Plugged: the ball is buried below the sand surface.
    BunkerBuried,
    /// Half buried in its own crater.
    FriedEgg,
    PineStraw,
    Hardpan,
    /// In an old divot: below the turf around it.
    Divot,
    Fringe,
    Green,
}

impl Lie {
    pub fn label(self) -> &'static str {
        match self {
            Lie::Tee => "Tee",
            Lie::Fairway => "Fairway, tight",
            Lie::FirstCut => "First cut",
            Lie::Rough => "Rough",
            Lie::RoughDown => "Rough, sitting down",
            Lie::Fluffy => "Rough, sitting up",
            Lie::DeepRough => "Deep rough",
            Lie::BunkerClean => "Bunker, clean",
            Lie::BunkerBuried => "Bunker, plugged",
            Lie::FriedEgg => "Bunker, fried egg",
            Lie::PineStraw => "Pine straw",
            Lie::Hardpan => "Hardpan",
            Lie::Divot => "In a divot",
            Lie::Fringe => "Fringe",
            Lie::Green => "Green",
        }
    }

    pub fn is_sand(self) -> bool {
        matches!(self, Lie::BunkerClean | Lie::BunkerBuried | Lie::FriedEgg)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct LieEffect {
    /// Face–ball friction.
    pub mu: f64,
    /// Club speed kept after grass before the ball (before any fat strike).
    pub speed_keep: f64,
    /// Grass shutting the face, degrees (closed, right-handed).
    pub face_close_deg: f64,
    /// Ball height versus sitting on firm turf, m (+ perched, − sitting down).
    pub perch: f64,
    /// Ground drag for a club entering before the ball: speed kept is
    /// exp(−distance × depth / area); a larger area means the club cuts through easier.
    pub drag_area: f64,
    /// Extra depth the golfer's arc goes below the surface (feet dug into sand), m.
    pub dig: f64,
    /// True on firm ground: a club that bottoms out early bounces into the ball (thin)
    /// rather than digging (fat).
    pub skids: bool,
}

/// Turf drag area: a 5 cm chunk 8 mm deep keeps about 56 % of club speed.
const TURF_AREA: f64 = 0.000_7;
/// Sand drag area: entering 9–10 cm behind the ball 12 mm deep keeps about 45 %, a
/// textbook splash.
const SAND_AREA: f64 = 0.001_4;

pub fn effect(lie: Lie) -> LieEffect {
    let base = LieEffect { mu: 0.4, speed_keep: 1.0, face_close_deg: 0.0, perch: 0.0, drag_area: TURF_AREA, dig: 0.0, skids: false };
    match lie {
        Lie::Tee => base,
        Lie::Fairway => LieEffect { perch: -0.002, ..base },
        Lie::FirstCut => LieEffect { mu: 0.3, speed_keep: 0.99, perch: 0.002, face_close_deg: 0.4, ..base },
        // Grass between face and ball: less spin and the ball jumps (a flyer).
        Lie::Rough => LieEffect { mu: 0.16, speed_keep: 0.94, face_close_deg: 2.0, perch: -0.004, ..base },
        Lie::RoughDown => LieEffect { mu: 0.12, speed_keep: 0.86, face_close_deg: 3.5, perch: -0.012, drag_area: TURF_AREA * 0.8, ..base },
        // Perched up: the club can slide under, the strike rides up the face.
        Lie::Fluffy => LieEffect { mu: 0.2, speed_keep: 0.97, face_close_deg: 1.0, perch: 0.016, ..base },
        Lie::DeepRough => LieEffect { mu: 0.08, speed_keep: 0.74, face_close_deg: 6.5, perch: -0.018, drag_area: TURF_AREA * 0.6, ..base },
        // Sand between face and ball on any splash; the arc digs in with the feet.
        Lie::BunkerClean => LieEffect { mu: 0.24, speed_keep: 1.0, perch: 0.0, drag_area: SAND_AREA, dig: 0.012, ..base },
        Lie::BunkerBuried => LieEffect { mu: 0.06, speed_keep: 0.78, perch: -0.03, drag_area: SAND_AREA * 0.75, dig: 0.03, ..base },
        Lie::FriedEgg => LieEffect { mu: 0.1, speed_keep: 0.88, perch: -0.015, drag_area: SAND_AREA * 0.85, dig: 0.022, ..base },
        Lie::PineStraw => LieEffect { mu: 0.3, speed_keep: 0.98, perch: 0.004, drag_area: TURF_AREA * 0.6, ..base },
        Lie::Hardpan => LieEffect { mu: 0.4, perch: -0.003, skids: true, ..base },
        Lie::Divot => LieEffect { mu: 0.34, perch: -0.012, drag_area: TURF_AREA * 0.9, ..base },
        Lie::Fringe => LieEffect { mu: 0.36, perch: 0.001, ..base },
        Lie::Green => LieEffect { mu: 0.4, ..base },
    }
}

/// The lie a ball comes to rest in. `plunged` means it landed and stopped within about a
/// metre (it went in from above rather than rolling in); `land_vn` is its speed into the
/// ground at its last landing on this surface, m/s.
pub fn lie_at_rest(s: Surface, plunged: bool, land_vn: f64, rng: &mut Rng) -> Lie {
    match s {
        Surface::Tee | Surface::Fairway => {
            // Old divots pock landing areas: about one fairway lie in thirty.
            if rng.chance(1.0 / 30.0) {
                Lie::Divot
            } else {
                Lie::Fairway
            }
        }
        Surface::FirstCut => Lie::FirstCut,
        Surface::Rough => {
            let down = if plunged { 0.45 } else { 0.2 };
            let x = rng.f64();
            if x < down {
                Lie::RoughDown
            } else if x < down + 0.15 {
                Lie::Fluffy
            } else {
                Lie::Rough
            }
        }
        Surface::DeepRough | Surface::OutOfBounds | Surface::Water => Lie::DeepRough,
        Surface::Bunker => {
            if !plunged {
                Lie::BunkerClean
            } else if land_vn > 15.0 {
                if rng.chance(0.65) {
                    Lie::BunkerBuried
                } else {
                    Lie::FriedEgg
                }
            } else if land_vn > 9.0 {
                if rng.chance(0.55) {
                    Lie::FriedEgg
                } else {
                    Lie::BunkerClean
                }
            } else {
                Lie::BunkerClean
            }
        }
        Surface::PineStraw => Lie::PineStraw,
        Surface::Waste => Lie::Hardpan,
        Surface::Fringe => Lie::Fringe,
        Surface::Green => Lie::Green,
    }
}

/// Slope at the ball, relative to the golfer.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Stance {
    /// Degrees; + uphill (ground rises toward the target).
    pub uphill_deg: f64,
    /// Degrees; + ball above the feet.
    pub above_feet_deg: f64,
}

impl Stance {
    /// From the terrain gradient, the aim direction (unit, xz) and handedness.
    pub fn from_grad(grad: [f64; 2], aim: [f64; 2], left_handed: bool) -> Stance {
        let along = grad[0] * aim[0] + grad[1] * aim[1];
        // A right-hander stands on the left of the line looking at the target: the ball is
        // to the golfer's front, which is the aim's right-hand side (−aim.z, aim.x).
        let right = [-aim[1], aim[0]];
        let mut toward_ball = grad[0] * right[0] + grad[1] * right[1];
        if left_handed {
            toward_ball = -toward_ball;
        }
        Stance { uphill_deg: deg(atan(along)), above_feet_deg: deg(atan(toward_ball)) }
    }

    /// Face aim change from a side slope for a club with this dynamic loft, degrees
    /// (+ open/right for a right-hander).
    pub fn face_shift_deg(&self, dloft_deg: f64) -> f64 {
        -deg(atan(tan(rad(dloft_deg.min(70.0))) * sin(rad(self.above_feet_deg))))
    }

    pub fn label(&self) -> String {
        let mut parts: Vec<String> = Vec::new();
        if self.uphill_deg > 1.5 {
            parts.push(format!("uphill {:.0}°", self.uphill_deg));
        } else if self.uphill_deg < -1.5 {
            parts.push(format!("downhill {:.0}°", -self.uphill_deg));
        }
        if self.above_feet_deg > 1.5 {
            parts.push(format!("ball above feet {:.0}°", self.above_feet_deg));
        } else if self.above_feet_deg < -1.5 {
            parts.push(format!("ball below feet {:.0}°", -self.above_feet_deg));
        }
        if parts.is_empty() {
            "flat".into()
        } else {
            parts.join(", ")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ball_above_feet_points_a_lofted_face_left() {
        let s = Stance { uphill_deg: 0.0, above_feet_deg: 6.0 };
        assert!(s.face_shift_deg(50.0) < -6.0);
        assert!(s.face_shift_deg(12.0).abs() < 1.5, "a driver barely notices");
    }

    #[test]
    fn stance_reads_the_slope_relative_to_the_golfer() {
        // Aim east (+x); the ground rises to the south (+z), which is the ball side for a
        // right-hander aiming east.
        let s = Stance::from_grad([0.0, 0.1], [1.0, 0.0], false);
        assert!(s.above_feet_deg > 5.0);
        let l = Stance::from_grad([0.0, 0.1], [1.0, 0.0], true);
        assert!(l.above_feet_deg < -5.0);
        let up = Stance::from_grad([0.08, 0.0], [1.0, 0.0], false);
        assert!(up.uphill_deg > 4.0);
    }
}
