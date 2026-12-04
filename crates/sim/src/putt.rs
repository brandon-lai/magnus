//! The green read: rules and the sim, never a model. A caddie reads a putt by knowing how
//! the ball will roll, and here that knowledge is the sim itself. A straight, centred stroke
//! is rolled through the same `ShotSim` the round uses, with the cup taken out, and the aim
//! and the pace are walked until the ball crosses the hole on its centre and would stop
//! 17 inches past it. Seventeen inches is the pace Dave Pelz measured holing the most putts
//! (Pelz, "Dave Pelz's Putting Bible", 2000, ch. 6): firm enough to hold its line through
//! the footprinted ring round the cup, soft enough to drop.
//!
//! Rule 10.2b(4) bars a caddie from lining a player up, so the read is words and numbers and
//! the player still aims. Everything here is deterministic: the same green, day and ball
//! give the same read on every device.

use crate::caddie::stock_analysis;
use crate::clubs::ClubId;
use crate::course::{Hole, HoleSpec, Surface, P2};
use crate::impact::impact_with;
use crate::lie::{Lie, Stance};
use crate::math::{atan2, clamp, hypot2, sqrt, V3};
use crate::round::{aim_vec, env, heading, tee_height, Conditions, Player};
use crate::shot::{ball_centre, to_world, End, ShotResult, ShotSim};
use crate::swing::{deliver, Analysis, Device, Setup};
use serde::{Deserialize, Serialize};

/// Where a holing putt would stop with the hole filled in, m past it (17 in, Pelz).
pub const PAST_M: f64 = 0.43;
/// The putter's head speed per unit of Mouse stroke speed (swing.rs `deliver`).
const PUTTER_K: f64 = 0.8;
const IN: f64 = 0.0254;
const FT: f64 = 0.3048;
/// Nowhere near any green: the pin while the cup is taken out.
const NO_CUP: P2 = [1.0e9, 1.0e9];

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PuttRead {
    pub distance_m: f64,
    /// The hole's height above the ball, m (+ uphill).
    pub rise_m: f64,
    /// The heading that holes it, radians (0 = +x, + turns right).
    pub aim: f64,
    /// Where that line passes the hole, m right (+) of the cup's centre.
    pub aim_off_m: f64,
    /// Putter head speed for the pace, m/s.
    pub club_speed: f64,
    /// The level putt the same stroke holes at the same pace, m.
    pub plays_like_m: f64,
    /// Whether the read line drops in the sim with the cup put back.
    pub holes: bool,
    /// The caddie's read, in words.
    pub line: String,
}

/// A predicted roll: the ground track, and whether it drops.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PuttLine {
    /// [x, y, z] of the ball's centre, every 50 ms, ending at rest or in the cup.
    pub points: Vec<[f64; 3]>,
    pub holed: bool,
}

/// A straight, centred putting stroke at a head speed.
fn stroke(club_speed: f64) -> Analysis {
    let mut a = stock_analysis(ClubId::Putter);
    a.speed = club_speed / PUTTER_K;
    a.peak = a.speed;
    a
}

/// The ball's start, velocity and spin for a stock stroke along `aim`, through the same
/// delivery and impact the round uses (slope, kit and handedness included). The read never
/// carries the player's tempo wobble: a caddie reads the putt, not the nerves.
fn launch(hole: &Hole, player: &Player, ball: P2, lie: Lie, aim: f64, club_speed: f64, setup: &Setup) -> (V3, V3, V3) {
    let lh = player.left_handed;
    let mut setup = *setup;
    setup.club = ClubId::Putter;
    setup.left_handed = lh;
    let teed = lie == Lie::Tee;
    let grad = if teed { [0.0, 0.0] } else { hole.grad(ball[0], ball[1]) };
    let stance = Stance::from_grad(grad, aim_vec(aim), lh);
    let mut body = player.body;
    body.fatigue = 0.0;
    let d = deliver(&stroke(club_speed), Device::Mouse, &setup, &body, lie, &stance, 0.0, 0);
    let club = player.kit.club(ClubId::Putter, body.driver_mph);
    let mut l = impact_with(&club, &d.delivery, &d.contact);
    if lh {
        l = l.mirrored();
    }
    let (v, w) = to_world(&l, aim);
    let th = if teed { tee_height(ClubId::Putter) } else { 0.0 };
    (ball_centre(hole, ball, lie, th), v, w)
}

/// Roll a stock stroke to rest, into the cup at `cup` or, with None, with the cup taken out
/// so a read can see the whole line. The wind is the day's mean: gusts don't move a ball on
/// the ground.
#[allow(clippy::too_many_arguments)]
fn roll(hole: &Hole, cond: &Conditions, player: &Player, ball: P2, lie: Lie, aim: f64, club_speed: f64, cup: Option<P2>, setup: &Setup) -> ShotResult {
    let (start, v, w) = launch(hole, player, ball, lie, aim, club_speed, setup);
    let mut e = env(hole, cond, 0.0);
    e.wind.gustiness = 0.0;
    e.pin = cup.unwrap_or(NO_CUP);
    let mut sim = ShotSim::new(hole, e, start, v, w, aim, 0);
    sim.run().clone()
}

/// The miss as the ball crosses the hole's distance (m right of the hole, +), the rest
/// point's distance along the line, and whether it got there.
fn measure(r: &ShotResult, ball: P2, pin: P2) -> (f64, f64, bool) {
    let d = hypot2(pin[0] - ball[0], pin[1] - ball[1]).max(1e-6);
    let u = [(pin[0] - ball[0]) / d, (pin[1] - ball[1]) / d];
    let n = [-u[1], u[0]];
    let at = |x: f64, z: f64| {
        let q = [x - ball[0], z - ball[1]];
        (q[0] * u[0] + q[1] * u[1], q[0] * n[0] + q[1] * n[1])
    };
    let rest = at(r.rest[0], r.rest[2]);
    let mut prev: Option<(f64, f64)> = None;
    for s in &r.samples {
        let p = at(s[1], s[3]);
        if let Some(a) = prev {
            if a.0 < d && p.0 >= d {
                let f = (d - a.0) / (p.0 - a.0);
                return (a.1 + (p.1 - a.1) * f, rest.0, true);
            }
        }
        prev = Some(p);
    }
    // Short: scale the miss at rest out to the hole's distance.
    let miss = if rest.0 > 0.05 { rest.1 * d / rest.0 } else { rest.1 };
    (miss, rest.0, false)
}

/// A level, ordinary green for "plays like": the same stimp and firmness, no slope.
fn level_green() -> Hole {
    let spec: HoleSpec = serde_json::from_value(serde_json::json!({
        "number": 1, "par": 3,
        "tees": [{"c": [-150, 0], "elev": 0}],
        "green": {"c": [0, 0], "rx": 90, "rz": 90, "elev": 0},
        "pins": [[80, 0], [80, 0], [80, 0], [80, 0]],
        "base": {"elev": 0},
        "bounds": [[-200, -200], [200, -200], [200, 200], [-200, 200]]
    }))
    .expect("level green spec");
    Hole::new(&spec, Surface::Rough, 1)
}

/// How far a launch rolls on a level green under `cond`, m from the ball to rest.
fn level_roll(level: &Hole, cond: &Conditions, start_height: f64, v: V3, w: V3) -> f64 {
    let ball = [-80.0, 0.0];
    let aim = atan2(v.z, v.x);
    let mut e = env(level, cond, 0.0);
    e.wind.gustiness = 0.0;
    e.wind.speed10 = 0.0;
    e.pin = NO_CUP;
    let start = V3::new(ball[0], start_height, ball[1]);
    let mut sim = ShotSim::new(level, e, start, v, w, aim, 0);
    let r = sim.run();
    hypot2(r.rest[0] - ball[0], r.rest[2] - ball[1])
}

/// The level putt a launch holes at Pelz pace: its level roll less the 17 inches.
pub fn pace_of(cond: &Conditions, v: V3, w: V3) -> f64 {
    let level = level_green();
    let h = level.height(-80.0, 0.0) + crate::flight::BALL_RADIUS;
    (level_roll(&level, cond, h, v, w) - PAST_M).max(0.0)
}

/// Read the putt from `ball` to `pin`.
pub fn read(hole: &Hole, cond: &Conditions, player: &Player, ball: P2, lie: Lie, pin: P2) -> PuttRead {
    let d = hypot2(pin[0] - ball[0], pin[1] - ball[1]);
    let rise = hole.height(pin[0], pin[1]) - hole.height(ball[0], ball[1]);
    let base = heading(ball, pin);
    let target = d + PAST_M;

    // A first pace from the level green: distance goes with the square of speed.
    let level = level_green();
    let lh0 = level.height(-80.0, 0.0) + crate::flight::BALL_RADIUS;
    let standard = Setup::standard(ClubId::Putter);
    let unit = {
        let (_, v, w) = launch(hole, player, ball, lie, 0.0, 1.0, &standard);
        level_roll(&level, cond, lh0, v, w).max(0.01)
    };
    let mut c = clamp(sqrt(target / unit), 0.06, 4.9);
    let mut th = base;
    // The pace is bracketed as the search goes, so a slick downhill putt can't oscillate.
    let mut lo = 0.0f64;
    let mut hi = 5.0f64;
    let mut best = (f64::MAX, th, c);
    for _ in 0..16 {
        let r = roll(hole, cond, player, ball, lie, th, c, None, &standard);
        let (miss, along, _) = measure(&r, ball, pin);
        let gone = r.end != End::Rest;
        let score = miss.abs() + 0.3 * (along - target).abs();
        if score < best.0 && !gone {
            best = (score, th, c);
        }
        if miss.abs() < 0.004 && (along - target).abs() < 0.02 {
            break;
        }
        th -= atan2(miss, d.max(0.3));
        if along < target || gone && along < d {
            lo = lo.max(c);
        } else {
            hi = hi.min(c);
        }
        let k = clamp(target / along.max(0.05), 0.4, 2.5);
        let mut nc = c * sqrt(k);
        if nc <= lo || nc >= hi {
            nc = 0.5 * (lo + hi);
        }
        c = clamp(nc, 0.06, 4.9);
    }
    let (_, aim, club_speed) = best;
    let holes = roll(hole, cond, player, ball, lie, aim, club_speed, Some(pin), &standard).end == End::Holed;
    let (_, v, w) = launch(hole, player, ball, lie, aim, club_speed, &standard);
    let plays = (level_roll(&level, cond, lh0, v, w) - PAST_M).max(0.0);
    // The line passes the hole at this offset, measured square to the line to the hole.
    let turn = aim - base;
    let off = d * crate::math::tan(turn);
    let line = putt_line(d, rise, off, plays, holes);
    PuttRead { distance_m: d, rise_m: rise, aim, aim_off_m: off, club_speed, plays_like_m: plays, holes, line }
}

/// The predicted roll of a stroke along `aim` at `club_speed` with the player's putter setup
/// (face and ball position; standard if None), into the cup at `pin`.
#[allow(clippy::too_many_arguments)]
pub fn line(hole: &Hole, cond: &Conditions, player: &Player, ball: P2, lie: Lie, pin: P2, aim: f64, club_speed: f64, setup: Option<&Setup>) -> PuttLine {
    let standard = Setup::standard(ClubId::Putter);
    let r = roll(hole, cond, player, ball, lie, aim, club_speed, Some(pin), setup.unwrap_or(&standard));
    let mut points: Vec<[f64; 3]> = r.samples.iter().step_by(5).map(|s| [s[1], s[2], s[3]]).collect();
    if let Some(last) = r.samples.last() {
        points.push([last[1], last[2], last[3]]);
    }
    PuttLine { points, holed: r.end == End::Holed }
}

fn feet(m: f64) -> i64 {
    (m / FT).round() as i64
}

fn putt_line(d: f64, rise: f64, off: f64, plays: f64, holes: bool) -> String {
    let n = feet(d).max(1);
    let mut s = format!("{n} {}", if n == 1 { "foot" } else { "feet" });
    let r = (rise.abs() / IN).round() as i64;
    if r >= 1 {
        let unit = if r == 1 { "inch" } else { "inches" };
        s.push_str(&format!(", {} {r} {unit}", if rise > 0.0 { "uphill" } else { "downhill" }));
    } else {
        s.push_str(", level");
    }
    let side = if off > 0.0 { "right" } else { "left" };
    let way = if off > 0.0 { "right to left" } else { "left to right" };
    let a = off.abs();
    let edge = crate::ground::CUP_RADIUS;
    if a < 0.6 * IN {
        s.push_str(". Straight: the middle of the hole");
    } else if a < edge - 0.25 * IN {
        s.push_str(&format!(". Breaks a touch {way}: inside the {side} edge"));
    } else if a < edge + 1.0 * IN {
        s.push_str(&format!(". Breaks {way}: the {side} edge"));
    } else if a < 24.0 * IN {
        let i = (a / IN).round() as i64;
        s.push_str(&format!(". Breaks {way}: aim {i} inches {side} of the hole"));
    } else {
        let f = feet(a);
        s.push_str(&format!(". Breaks {way}: aim {f} feet {side} of the hole"));
    }
    let p = feet(plays).max(1);
    s.push_str(&format!(". Hit it like {p} {}.", if p == 1 { "foot" } else { "feet" }));
    if !holes {
        s.push_str(" Hard to hole from here: get it close.");
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::round::Kit;
    use crate::swing::Body;
    use crate::wind::Wind;

    /// A big green with an overall tilt in percent (toward +x, +z).
    fn green(tilt: [f64; 2]) -> Hole {
        let spec: HoleSpec = serde_json::from_value(serde_json::json!({
            "number": 1, "par": 3,
            "tees": [{"c": [-150, 0], "elev": 0}],
            "green": {"c": [0, 0], "rx": 25, "rz": 25, "elev": 0, "tilt": tilt},
            "pins": [[5, 0], [5, 0], [5, 0], [5, 0]],
            "base": {"elev": 0},
            "bounds": [[-200, -200], [200, -200], [200, 200], [-200, 200]]
        }))
        .unwrap();
        Hole::new(&spec, Surface::Rough, 1)
    }

    fn cond() -> Conditions {
        Conditions { weather: Default::default(), wind: Wind { speed10: 0.0, toward: 0.0, gustiness: 0.0, seed: 1 }, firm: 0.5, stimp: 11.0, day: 0 }
    }

    fn player() -> Player {
        Player { body: Body { driver_mph: 100.0, composure: 0.0, fatigue: 0.0 }, kit: Kit::FITTED, left_handed: false }
    }

    #[test]
    fn a_level_putt_is_straight_and_plays_its_length() {
        let h = green([0.0, 0.0]);
        let r = read(&h, &cond(), &player(), [-5.0, 0.0], Lie::Green, [5.0, 0.0]);
        assert!(r.holes, "{r:?}");
        assert!(r.aim_off_m.abs() < 0.01, "{r:?}");
        assert!((r.plays_like_m - 10.0).abs() < 0.3, "{r:?}");
        assert!(r.line.contains("Straight"), "{}", r.line);
    }

    #[test]
    fn a_side_slope_breaks_downhill_and_the_read_holes_it() {
        // The green falls toward −z: left of a putt toward +x. Aim right of the hole.
        let h = green([0.0, 2.0]);
        let r = read(&h, &cond(), &player(), [-3.0, 0.0], Lie::Green, [5.0, 0.0]);
        assert!(r.holes, "{r:?}");
        assert!(r.aim_off_m > 0.05, "{r:?}");
        assert!(r.line.contains("right to left"), "{}", r.line);
    }

    #[test]
    fn uphill_plays_longer_and_downhill_shorter() {
        let up = green([2.0, 0.0]);
        let down = green([-2.0, 0.0]);
        let ru = read(&up, &cond(), &player(), [-3.0, 0.0], Lie::Green, [5.0, 0.0]);
        let rd = read(&down, &cond(), &player(), [-3.0, 0.0], Lie::Green, [5.0, 0.0]);
        assert!(ru.holes && rd.holes, "{ru:?} {rd:?}");
        assert!(ru.rise_m > 0.1 && ru.plays_like_m > 9.0, "{ru:?}");
        assert!(rd.rise_m < -0.1 && rd.plays_like_m < 7.0, "{rd:?}");
        assert!(ru.line.contains("uphill") && rd.line.contains("downhill"));
    }

    #[test]
    fn the_preview_at_the_read_drops() {
        let h = green([1.0, 1.5]);
        let c = cond();
        let r = read(&h, &c, &player(), [-6.0, 2.0], Lie::Green, [5.0, 0.0]);
        let l = line(&h, &c, &player(), [-6.0, 2.0], Lie::Green, [5.0, 0.0], r.aim, r.club_speed, None);
        assert!(l.holed && r.holes, "{r:?}");
        let miss = line(&h, &c, &player(), [-6.0, 2.0], Lie::Green, [5.0, 0.0], r.aim + 0.08, r.club_speed, None);
        assert!(!miss.holed);
        // The preview follows the putter setup: a face aimed 3° right of the aim starts it
        // right and it misses right.
        let open = Setup { face_deg: 3.0, ..Setup::standard(ClubId::Putter) };
        let o = line(&h, &c, &player(), [-6.0, 2.0], Lie::Green, [5.0, 0.0], r.aim, r.club_speed, Some(&open));
        let end = |p: &PuttLine| *p.points.last().unwrap();
        let side = |p: [f64; 3]| {
            let (dx, dz) = (5.0 - -6.0, 0.0 - 2.0);
            let n = (dx * dx + dz * dz as f64).sqrt();
            ((p[0] - -6.0) * -dz + (p[2] - 2.0) * dx) / n
        };
        assert!(!o.holed && side(end(&o)) > 0.1, "{:?}", end(&o));
    }
}

