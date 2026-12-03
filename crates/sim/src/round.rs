//! A round: the shot pipeline from a swing trace to a ball at rest, the rules that move
//! the ball (penalty areas, out of bounds), and the card.
//!
//! The browser and the server both go through `prepare` and `resolve`. The browser steps
//! the `ShotSim` in between one frame at a time; the server runs it straight through. The
//! two give the same bits (shot.rs tests that slicing equals running).

use crate::aero::Aero;
use crate::atmos::{Air, Weather};
use crate::clubs::{spec, ClubId, ClubSpec, Family};
use crate::course::{Course, Hole, Surface, P2};
use crate::flight::{FlightModel, BALL_RADIUS};
use crate::impact::{impact_with, Launch};
use crate::lie::{lie_at_rest, Lie, Stance};
use crate::math::{atan2, clamp, cos, hypot2, sin};
use crate::rng::{seed_of, Rng};
use crate::shot::{ball_centre, to_world, End, ShotEnv, ShotResult, ShotSim};
use crate::swing::{analyze, deliver, Analysis, Body, Delivered, Setup, Trace};
use crate::wind::Wind;
use serde::{Deserialize, Serialize};

/// Strokes at which a hole is picked up and scored. Stroke play has no such limit; a game
/// needs one so a bad hole ends. Twelve is far past anything a round worth keeping holds.
pub const HOLE_CAP: u32 = 12;

/// The day's conditions for everyone on the course.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Conditions {
    pub weather: Weather,
    pub wind: Wind,
    /// Ground firmness 0..1 (see ground.rs).
    pub firm: f64,
    /// Green speed, Stimpmeter feet.
    pub stimp: f64,
    /// Pin sheet: 0 Thursday … 3 Sunday.
    pub day: usize,
}

/// The equipment: 0 is a used, off-the-rack set; 1 is fitted to this golfer this season.
/// Fitting moves real things only, never the hands:
/// - heads with more forgiveness (MOI), so an off-centre strike keeps more ball speed;
/// - wood lofts matched to the golfer's speed. The stock lofts are a tour player's, and a
///   slower swing launches them too low. Fitters add about a degree of driver loft per
///   10 mph below tour speed (ours, from the usual fitting charts: 9° at 115 mph,
///   10.5–11° at 100, 12° at 90).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Kit {
    pub fit: f64,
}

impl Kit {
    pub const USED: Kit = Kit { fit: 0.0 };
    pub const FITTED: Kit = Kit { fit: 1.0 };

    /// The club as this kit has it, for a golfer with this driver speed (mph).
    pub fn club(&self, id: ClubId, driver_mph: f64) -> ClubSpec {
        let mut s = *spec(id);
        let f = clamp(self.fit, 0.0, 1.0);
        // An older, unfitted head: about 20 % less MOI (ours: the spread between game-
        // improvement heads of ten years ago and current ones).
        let moi = 0.8 + 0.2 * f;
        s.moi_twist *= moi;
        s.moi_tilt *= moi;
        if s.family == Family::Wood {
            let tour = spec(ClubId::Driver).tour_speed_mph;
            let share = if id == ClubId::Driver { 1.0 } else { 0.6 };
            s.loft_deg += f * share * clamp(0.1 * (tour - driver_mph), -1.5, 3.0);
        }
        s
    }
}

/// The golfer as the sim sees them.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Player {
    pub body: Body,
    pub kit: Kit,
    #[serde(default)]
    pub left_handed: bool,
}

/// Where the ball is and how it sits.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Ball {
    pub p: P2,
    pub lie: Lie,
    pub surface: Surface,
}

/// One shot's line on the card.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ShotLog {
    pub club: ClubId,
    pub from: Ball,
    pub to: Ball,
    pub end: End,
    pub penalty: u32,
    pub carry_m: f64,
    pub total_m: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct HoleState {
    pub number: u32,
    pub par: u32,
    pub ball: Ball,
    /// Where the last shot was played from (stroke and distance goes back there).
    pub prev: Option<Ball>,
    /// Strokes taken, penalties included.
    pub strokes: u32,
    pub penalties: u32,
    pub putts: u32,
    pub holed: bool,
    /// Reached the cap without holing out.
    pub picked_up: bool,
    pub log: Vec<ShotLog>,
}

impl HoleState {
    pub fn start(hole: &Hole, tee: Option<&str>) -> HoleState {
        let t = hole.tee(tee);
        HoleState {
            number: hole.spec.number,
            par: hole.spec.par,
            ball: Ball { p: t.c, lie: Lie::Tee, surface: Surface::Tee },
            prev: None,
            strokes: 0,
            penalties: 0,
            putts: 0,
            holed: false,
            picked_up: false,
            log: Vec::new(),
        }
    }

    pub fn done(&self) -> bool {
        self.holed || self.picked_up
    }

    /// The score for the card.
    pub fn score(&self) -> u32 {
        if self.picked_up {
            HOLE_CAP
        } else {
            self.strokes
        }
    }

    /// Fairway hit: the tee shot on a par 4 or 5 finished on the fairway.
    pub fn fairway(&self) -> Option<bool> {
        if self.par < 4 {
            return None;
        }
        self.log.first().map(|s| s.penalty == 0 && s.to.surface == Surface::Fairway)
    }

    /// Green in regulation: on the green (or holed) in par − 2 strokes or fewer.
    pub fn gir(&self) -> bool {
        let mut n = 0;
        for s in &self.log {
            n += 1 + s.penalty;
            if s.end == End::Holed || s.to.surface == Surface::Green {
                return n + 2 <= self.par;
            }
        }
        false
    }
}

/// What the player sends for one shot.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ShotInput {
    pub setup: Setup,
    pub trace: Trace,
    /// Heading of the target line, radians (x east, z south; + turns right).
    pub aim: f64,
    /// Seconds since the round began: the wind's gust clock, and a plausibility check.
    pub t_round: f64,
    /// 0..1, from the leaderboard situation (0 on the range and in weekly events).
    #[serde(default)]
    pub pressure: f64,
}

/// Everything decided at impact, before the ball moves.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Prepared {
    pub analysis: Analysis,
    pub stance: Stance,
    /// None when no swing was read (no stroke is counted).
    pub delivered: Option<Delivered>,
    pub launch: Option<Launch>,
    pub start: [f64; 3],
    pub v: [f64; 3],
    pub w: [f64; 3],
    pub aim: f64,
    pub seed: u64,
    pub t0: f64,
}

/// Height of the ball on a tee above a ball on the ground, by club, m.
pub fn tee_height(club: ClubId) -> f64 {
    match club {
        // Half the ball above the crown of a 460 cc driver.
        ClubId::Driver => 0.032,
        ClubId::Wood3 | ClubId::Wood5 => 0.012,
        ClubId::Hybrid => 0.008,
        _ => 0.004,
    }
}

pub fn env(hole: &Hole, cond: &Conditions, t0: f64) -> ShotEnv {
    ShotEnv {
        model: FlightModel::new(Aero::TOUR_BALL, Air::from_weather(&cond.weather)),
        wind: cond.wind,
        firm: cond.firm,
        stimp: cond.stimp,
        pin: hole.pin(cond.day),
        t0,
    }
}

/// The aim as a unit vector on the ground.
pub fn aim_vec(aim: f64) -> P2 {
    [cos(aim), sin(aim)]
}

/// The heading from a point to another.
pub fn heading(from: P2, to: P2) -> f64 {
    atan2(to[1] - from[1], to[0] - from[0])
}

/// Read the swing and strike the ball. `seed` is the shot's seed (round, hole, stroke).
pub fn prepare(hole: &Hole, player: &Player, state: &HoleState, input: &ShotInput, seed: u64) -> Prepared {
    let lh = player.left_handed;
    let mut setup = input.setup;
    setup.left_handed = lh;
    let analysis = analyze(&input.trace, lh);
    let b = state.ball;
    let grad = if b.lie == Lie::Tee { [0.0, 0.0] } else { hole.grad(b.p[0], b.p[1]) };
    let stance = Stance::from_grad(grad, aim_vec(input.aim), lh);
    let teed = b.lie == Lie::Tee;
    let th = if teed { tee_height(setup.club) } else { 0.0 };
    let c = ball_centre(hole, b.p, b.lie, th);
    let mut p = Prepared {
        analysis,
        stance,
        delivered: None,
        launch: None,
        start: [c.x, c.y, c.z],
        v: [0.0; 3],
        w: [0.0; 3],
        aim: input.aim,
        seed,
        t0: input.t_round,
    };
    if !analysis.ok() {
        return p;
    }
    let d = deliver(&analysis, input.trace.device, &setup, &player.body, b.lie, &stance, input.pressure, seed_of(&[seed, 1]));
    let club = player.kit.club(setup.club, player.body.driver_mph);
    let mut l = impact_with(&club, &d.delivery, &d.contact);
    if lh {
        l = l.mirrored();
    }
    let (v, w) = to_world(&l, input.aim);
    p.v = [v.x, v.y, v.z];
    p.w = [w.x, w.y, w.z];
    p.delivered = Some(d);
    p.launch = Some(l);
    p
}

/// The ball's flight and run, ready to step.
pub fn start_sim<'h>(hole: &'h Hole, cond: &Conditions, p: &Prepared) -> Option<ShotSim<'h>> {
    p.launch?;
    let e = env(hole, cond, p.t0);
    let v3 = |a: [f64; 3]| crate::math::V3::new(a[0], a[1], a[2]);
    Some(ShotSim::new(hole, e, v3(p.start), v3(p.v), v3(p.w), p.aim, seed_of(&[p.seed, 2])))
}

/// What the rules did with the ball.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Outcome {
    pub end: End,
    pub penalty: u32,
    /// Where the next shot is played from.
    pub next: Ball,
    /// Plain words for the caddie and the commentary line.
    pub ruling: Option<String>,
    pub holed: bool,
    pub picked_up: bool,
}

/// Count the stroke and apply the rules to where the ball finished.
pub fn resolve(hole: &Hole, cond: &Conditions, state: &mut HoleState, p: &Prepared, r: &ShotResult) -> Outcome {
    let club = p.delivered.map(|d| d.delivery.club).unwrap_or(ClubId::Putter);
    let from = state.ball;
    let on_green = from.surface == Surface::Green;
    state.strokes += 1;
    if on_green {
        state.putts += 1;
    }
    let mut rng = Rng::new(seed_of(&[p.seed, 3]));
    let pin = hole.pin(cond.day);
    let mut penalty = 0;
    let mut ruling = None;
    let mut holed = false;
    let next = match r.end {
        End::Holed => {
            holed = true;
            Ball { p: pin, lie: Lie::Green, surface: Surface::Green }
        }
        End::Rest => Ball { p: [r.rest[0], r.rest[2]], lie: r.lie, surface: r.surface },
        End::Water => {
            penalty = 1;
            let entry = r.water_entry.unwrap_or([r.rest[0], r.rest[2]]);
            match back_on_the_line(hole, entry, pin) {
                Some(d) => {
                    let s = hole.surface(d);
                    ruling = Some("Penalty area. One stroke, dropped back on the line from the flag.".into());
                    Ball { p: d, lie: lie_at_rest(s, false, 0.0, &mut rng), surface: s }
                }
                None => {
                    ruling = Some("Penalty area. One stroke, replayed from where it was hit.".into());
                    from
                }
            }
        }
        End::OutOfBounds => {
            penalty = 1;
            ruling = Some("Out of bounds. Stroke and distance: one stroke, replayed from where it was hit.".into());
            from
        }
    };
    state.strokes += penalty;
    state.penalties += penalty;
    state.prev = Some(from);
    state.ball = next;
    state.log.push(ShotLog {
        club,
        from,
        to: next,
        end: r.end,
        penalty,
        carry_m: r.flight.carry_m,
        total_m: r.flight.total_m,
    });
    state.holed = holed;
    if !holed && state.strokes >= HOLE_CAP {
        state.picked_up = true;
        ruling = Some(format!("Picked up at {HOLE_CAP}."));
    }
    Outcome { end: r.end, penalty, next, ruling, holed, picked_up: state.picked_up }
}

/// Rule 17.1d(2): drop on the line from the flag through where the ball last crossed into
/// the penalty area, as far back as you like. We take the first dry, in-bounds spot at
/// least a metre behind the edge that is not in a bunker.
pub fn back_on_the_line(hole: &Hole, entry: P2, pin: P2) -> Option<P2> {
    let dx = entry[0] - pin[0];
    let dz = entry[1] - pin[1];
    let d = hypot2(dx, dz);
    let (ux, uz) = if d > 1e-6 { (dx / d, dz / d) } else { (1.0, 0.0) };
    let mut k = 0.5;
    while k < 400.0 {
        let q = [entry[0] + ux * k, entry[1] + uz * k];
        if hole.water_at(q).is_none() && hole.in_bounds(q) {
            let q2 = [q[0] + ux, q[1] + uz];
            if hole.water_at(q2).is_none() && hole.in_bounds(q2) && hole.surface(q2) != Surface::Bunker {
                return Some(q2);
            }
        }
        k += 0.5;
    }
    None
}

/// Play one shot straight through (the server's path, and tests).
pub fn play(hole: &Hole, cond: &Conditions, player: &Player, state: &mut HoleState, input: &ShotInput, seed: u64) -> (Prepared, Option<ShotResult>, Option<Outcome>) {
    let p = prepare(hole, player, state, input, seed);
    let Some(mut sim) = start_sim(hole, cond, &p) else {
        return (p, None, None);
    };
    let r = sim.run().clone();
    let o = resolve(hole, cond, state, &p, &r);
    (p, Some(r), Some(o))
}

/// A hole's seed for a round.
pub fn shot_seed(round_seed: u64, hole: u32, stroke: u32) -> u64 {
    seed_of(&[round_seed, hole as u64, stroke as u64])
}

/// A round's card.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Card {
    pub holes: Vec<u32>,
    pub pars: Vec<u32>,
    pub scores: Vec<u32>,
}

impl Card {
    pub fn total(&self) -> u32 {
        self.scores.iter().sum()
    }
    pub fn to_par(&self) -> i32 {
        let n = self.scores.len();
        self.total() as i32 - self.pars[..n].iter().sum::<u32>() as i32
    }
}

/// A recorded round: the inputs only. Everything else is re-simulated from these.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RoundTrace {
    pub sim_version: u32,
    pub course: String,
    pub holes: Vec<u32>,
    pub tee: Option<String>,
    pub conditions: Conditions,
    pub player: Player,
    pub seed: u64,
    /// Every shot, in order, across all holes.
    pub shots: Vec<ShotInput>,
}

/// Replay a recorded round through the sim. Returns the card, every hole's state and the
/// bits of each shot's resting place (for the determinism test).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Replay {
    pub card: Card,
    pub holes: Vec<HoleState>,
    /// Swings read but with no stroke (faults), and shots sent after the round ended.
    pub ignored: u32,
    /// Every f64 of each shot's final ball state, as bits, in order.
    pub bits: Vec<u64>,
    pub complete: bool,
}

pub fn replay(course: &Course, t: &RoundTrace) -> Replay {
    let mut holes = Vec::new();
    let mut card = Card { holes: t.holes.clone(), pars: Vec::new(), scores: Vec::new() };
    for n in &t.holes {
        card.pars.push(course.hole(*n).map(|h| h.spec.par).unwrap_or(4));
    }
    let mut bits = Vec::new();
    let mut ignored = 0;
    let mut hi = 0;
    let mut state: Option<HoleState> = None;
    for shot in &t.shots {
        if hi >= t.holes.len() {
            ignored += 1;
            continue;
        }
        let Some(hole) = course.hole(t.holes[hi]) else {
            ignored += 1;
            continue;
        };
        let st = state.get_or_insert_with(|| HoleState::start(hole, t.tee.as_deref()));
        let seed = shot_seed(t.seed, hole.spec.number, st.log.len() as u32);
        let (_, r, o) = play(hole, &t.conditions, &t.player, st, shot, seed);
        match (r, o) {
            (Some(r), Some(_)) => {
                for x in r.rest {
                    bits.push(x.to_bits());
                }
                bits.push(r.t_end.to_bits());
                bits.push(r.flight.carry_m.to_bits());
                bits.push(r.flight.apex_m.to_bits());
            }
            _ => ignored += 1,
        }
        if st.done() {
            card.scores.push(st.score());
            holes.push(state.take().unwrap());
            hi += 1;
        }
    }
    if let Some(s) = state.take() {
        holes.push(s);
    }
    let complete = card.scores.len() == t.holes.len();
    Replay { card, holes, ignored, bits, complete }
}

/// The ball's centre for a ball at rest (used by the renderer to place it).
pub fn rest_height(hole: &Hole, b: &Ball) -> f64 {
    hole.height(b.p[0], b.p[1]) + BALL_RADIUS
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::course::HoleSpec;
    use crate::swing::{synth_trace, Device};

    fn hole() -> Hole {
        let spec: HoleSpec = serde_json::from_str(
            r#"{
            "number": 1, "par": 4,
            "tees": [{"c": [0, 0], "elev": 0}],
            "green": {"c": [360, 0], "rx": 16, "rz": 14, "elev": 0, "bank": 6},
            "pins": [[0, 0], [3, 2], [-4, -3], [5, -2]],
            "fairways": [{"spine": [[30, 0], [330, 0]], "width": [34, 30]}],
            "water": [{"shape": {"t": "blob", "c": [250, 0], "rx": 10, "rz": 40}, "level": -0.6}],
            "base": {"elev": 0},
            "bounds": [[-60, -120], [460, -120], [460, 120], [-60, 120]],
            "rough": 14
        }"#,
        )
        .unwrap();
        Hole::new(&spec, Surface::DeepRough, 3)
    }

    fn cond() -> Conditions {
        Conditions { weather: Weather::default(), wind: Wind::CALM, firm: 0.4, stimp: 11.0, day: 0 }
    }

    fn player() -> Player {
        Player { body: Body { driver_mph: 113.0, composure: 1.0, fatigue: 0.0 }, kit: Kit::FITTED, left_handed: false }
    }

    fn input(club: ClubId, b: f64, down_ms: f64, dir: f64, aim: f64, seed: u64) -> ShotInput {
        let trace = synth_trace(Device::Mouse, b, 3.0 * down_ms, down_ms, dir, 0.0, 0.6, 8.0, 0.0, seed);
        ShotInput { setup: Setup::standard(club), trace, aim, t_round: 30.0 * seed as f64, pressure: 0.0 }
    }

    #[test]
    fn a_fault_counts_no_stroke() {
        let h = hole();
        let mut st = HoleState::start(&h, None);
        let mut i = input(ClubId::Driver, 1.0, 300.0, 0.0, 0.0, 1);
        i.trace.samples.truncate(3);
        let (p, r, o) = play(&h, &cond(), &player(), &mut st, &i, 1);
        assert!(!p.analysis.ok() && r.is_none() && o.is_none());
        assert_eq!(st.strokes, 0);
    }

    #[test]
    fn water_costs_a_stroke_and_drops_back_on_the_line() {
        let h = hole();
        let mut st = HoleState::start(&h, None);
        // A short, soft swing that lands in the creek about 250 m out.
        let mut found = false;
        for b in [0.82, 0.86, 0.9, 0.94, 0.98] {
            let mut s = HoleState::start(&h, None);
            let (_, r, o) = play(&h, &cond(), &player(), &mut s, &input(ClubId::Driver, b, 300.0, 0.0, 0.0, 2), 2);
            let o = o.unwrap();
            if o.end == End::Water {
                let r = r.unwrap();
                assert_eq!(o.penalty, 1);
                assert_eq!(s.strokes, 2);
                // Back on the line from the flag (x = 360) through the entry: the drop is
                // short of the creek's near bank and on the fairway side.
                assert!(o.next.p[0] < 240.0 && o.next.p[0] > 200.0, "drop {:?} entry {:?}", o.next.p, r.water_entry);
                assert!(h.water_at(o.next.p).is_none());
                found = true;
                st = s;
                break;
            }
        }
        assert!(found, "no swing found the water");
        assert_eq!(st.log.len(), 1);
    }

    #[test]
    fn out_of_bounds_is_stroke_and_distance_from_the_tee() {
        let h = hole();
        let mut st = HoleState::start(&h, None);
        let aim = crate::math::rad(-60.0);
        let (_, _, o) = play(&h, &cond(), &player(), &mut st, &input(ClubId::Driver, 1.0, 300.0, 0.0, aim, 3), 3);
        let o = o.unwrap();
        assert_eq!(o.end, End::OutOfBounds);
        assert_eq!(st.strokes, 2);
        assert_eq!(st.ball.lie, Lie::Tee);
        assert_eq!(st.ball.p, h.tee(None).c);
    }

    #[test]
    fn a_round_replays_to_the_same_bits() {
        let h = hole();
        let course = Course { spec: serde_json::from_str(&format!(
            r#"{{"id":"t","name":"T","style":"links","lat":56,"lon":-2.8,"altitude_m":10,"utc_offset_h":0,"firmness":0.6,"stimp_ft":10,"outer":"DeepRough","holes":[]}}"#
        )).unwrap(), holes: vec![h], seed: 1 };
        let mut shots = Vec::new();
        for k in 0..6 {
            shots.push(input(if k == 0 { ClubId::Driver } else { ClubId::Iron9 }, 0.7 + 0.04 * k as f64, 280.0, 2.0 - k as f64, 0.0, k + 10));
        }
        let t = RoundTrace { sim_version: crate::SIM_VERSION, course: "t".into(), holes: vec![1], tee: None, conditions: cond(), player: player(), seed: 77, shots };
        let a = replay(&course, &t);
        let b = replay(&course, &t);
        assert_eq!(a.bits, b.bits);
        assert!(!a.bits.is_empty());
    }

    #[test]
    fn fitting_adds_carry_for_a_slower_swing_and_forgiveness_for_everyone() {
        let h = hole();
        // Aimed 12° right, clear of the creek.
        let aim = crate::math::rad(12.0);
        let junior = |kit: Kit| Player { body: Body { driver_mph: 95.0, composure: 1.0, fatigue: 0.0 }, kit, left_handed: false };
        let carry = |p: Player, i: &ShotInput| {
            let mut st = HoleState::start(&h, None);
            play(&h, &cond(), &p, &mut st, i, 5)
        };
        let i = input(ClubId::Driver, 1.0, 300.0, 0.0, aim, 5);
        let (_, fa, _) = carry(junior(Kit::FITTED), &i);
        let (_, ua, _) = carry(junior(Kit::USED), &i);
        let (fa, ua) = (fa.unwrap().flight.carry_m, ua.unwrap().flight.carry_m);
        // Small: the carry curve is flat near the best loft (about a metre at 95 mph).
        assert!(fa > ua && fa < ua + 15.0, "fitted {fa} vs used {ua}");
        // A toe strike keeps more ball speed from the fitted head.
        let mut toe = input(ClubId::Iron7, 1.0, 300.0, 0.0, aim, 6);
        toe.trace = synth_trace(Device::Mouse, 1.0, 900.0, 300.0, 0.0, -0.4, 0.6, 8.0, 0.0, 6);
        let (pf, _, _) = carry(player(), &toe);
        let mut used = player();
        used.kit = Kit::USED;
        let (pu, _, _) = carry(used, &toe);
        let (lf, lu) = (pf.launch.unwrap(), pu.launch.unwrap());
        assert!(pf.delivered.unwrap().delivery.strike_toe > 0.01);
        assert!(lf.ball_speed > lu.ball_speed, "{} vs {}", lf.ball_speed, lu.ball_speed);
    }
}
