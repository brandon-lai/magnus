//! A scripted golfer, for tests and tools only: never part of play, never on a leaderboard.
//!
//! It picks each shot by simulating candidates (club, swing length, aim) and playing the one
//! that leaves the fewest expected strokes, then swings it with a human-shaped trace and
//! human noise: whole-pixel positions, event times that wander by a millisecond, a little
//! tremor, and a downswing time that varies from swing to swing. The determinism test,
//! the verify tests and the replay tool use its rounds as recorded input.

use crate::clubs::ClubId;
use crate::course::{Course, Hole, Surface, P2};
use crate::math::{hypot2, rad};
use crate::rng::Rng;
use crate::round::{heading, play, shot_seed, Conditions, HoleState, Player, RoundTrace, ShotInput};
use crate::shot::End;
use crate::swing::{reference_speed, synth_trace, Device, Setup, Trace};
use crate::SIM_VERSION;

/// Pixels across a full backswing on the pad the bot "uses" (a 300 px drag).
const PAD_PX: f64 = 300.0;

/// Make a computed stroke look like a sensor read it: whole pixels and wandering times.
pub fn humanize(mut t: Trace, rng: &mut Rng) -> Trace {
    let mut last = f64::MIN;
    for p in &mut t.samples {
        p.x = (p.x * PAD_PX).round() / PAD_PX;
        p.y = (p.y * PAD_PX).round() / PAD_PX;
        let mut tt = p.t + rng.range(-1.5, 1.5);
        if tt <= last + 0.5 {
            tt = last + 0.5;
        }
        p.t = tt;
        last = tt;
    }
    t
}

/// A stroke on `device`: backswing length `b`, downswing `down_ms`, tempo `tempo`.
pub fn stroke(device: Device, b: f64, down_ms: f64, tempo: f64, dir_deg: f64, rng: &mut Rng) -> Trace {
    let dt = match device {
        Device::Touch => 16.7,
        Device::Gamepad => 16.7,
        _ => 8.0,
    };
    let seed = rng.next_u64();
    let t = synth_trace(device, b, tempo * down_ms, down_ms, dir_deg, 0.0, 0.6, dt, 0.0015, seed);
    humanize(t, rng)
}

/// Expected strokes to hole out from a spot (after Broadie's strokes-gained baselines,
/// coarsely: a putt from 1 m is about 1.0, from 10 m about 1.9; 100 m from the fairway
/// about 2.7; rough, sand and the outer surface each cost a fraction of a shot more).
pub fn expected(hole: &Hole, p: P2, pin: P2) -> f64 {
    let d = hypot2(p[0] - pin[0], p[1] - pin[1]);
    let s = hole.surface(p);
    if s == Surface::Green {
        return if d < 0.6 { 1.0 } else { 1.0 + (0.9 * (d / 10.0)).min(1.2) + 0.05 };
    }
    let base = 2.2 + 0.0045 * d;
    base + match s {
        Surface::Fringe => -0.25,
        Surface::Fairway | Surface::Tee => 0.0,
        Surface::FirstCut => 0.1,
        Surface::Rough => 0.3,
        Surface::DeepRough => 0.65,
        Surface::Bunker => 0.4,
        Surface::PineStraw | Surface::Waste => 0.3,
        Surface::Water | Surface::OutOfBounds => 1.5,
        _ => 0.0,
    }
}

const FULL: [ClubId; 15] = [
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
    ClubId::LobWedge,
    ClubId::Putter,
];

/// The bot's next shot. Candidates are simulated exactly (same seed as the real shot), so
/// the bot sees the future; its noise is in the swing, not the judgment.
pub fn next_shot(hole: &Hole, cond: &Conditions, player: &Player, state: &HoleState, round_seed: u64, t_round: f64, device: Device, rng: &mut Rng) -> ShotInput {
    let pin = hole.pin(cond.day);
    let from = state.ball.p;
    let seed = shot_seed(round_seed, hole.spec.number, state.log.len() as u32);
    let d_pin = hypot2(pin[0] - from[0], pin[1] - from[1]);
    let on_green = state.ball.surface == Surface::Green || (state.ball.surface == Surface::Fringe && d_pin < 12.0);
    // Downswing times scale with how fast each device is swung: a stick snaps back about
    // three times faster than a mouse is pushed.
    let pace = reference_speed(Device::Mouse) / reference_speed(device);
    let down_ms = rng.range(270.0, 330.0) * pace;
    let base = heading(from, pin);
    let mut best: Option<(f64, ShotInput)> = None;
    let consider = |input: ShotInput, best: &mut Option<(f64, ShotInput)>| {
        let mut st = state.clone();
        let (_, r, o) = play(hole, cond, player, &mut st, &input, seed);
        let (Some(_), Some(o)) = (r, o) else { return };
        let score = if o.holed { 0.0 } else { o.penalty as f64 + expected(hole, o.next.p, pin) } + if o.end == End::Water { 0.5 } else { 0.0 };
        if best.as_ref().map(|b| score < b.0).unwrap_or(true) {
            *best = Some((score, input));
        }
    };
    if on_green {
        // Putts: a ladder of strengths, then aims either side of the line for break.
        let pdown = rng.range(330.0, 380.0) * pace;
        for k in 0..24 {
            let b = 0.06 + 0.04 * k as f64;
            for a in -6..=6 {
                let aim = base + rad(1.5 * a as f64);
                let trace = stroke(device, b, pdown, 2.0, 0.0, &mut rng.clone());
                consider(ShotInput { setup: Setup::standard(ClubId::Putter), trace, aim, t_round, pressure: 0.0 }, &mut best);
            }
        }
    } else {
        for &club in FULL.iter().take(14) {
            for b in [0.45, 0.6, 0.75, 0.88, 1.0] {
                for a in [-5.0, -2.5, 0.0, 2.5, 5.0] {
                    let aim = base + rad(a);
                    let trace = stroke(device, b, down_ms, 3.0, 0.0, &mut rng.clone());
                    consider(ShotInput { setup: Setup::standard(club), trace, aim, t_round, pressure: 0.0 }, &mut best);
                }
            }
        }
        // Round the green: the short swings a half wedge can't make, and the putter from
        // the fringe or a tight lie (the "Texas wedge").
        if d_pin < 60.0 {
            for club in [ClubId::PitchingWedge, ClubId::GapWedge, ClubId::SandWedge, ClubId::LobWedge] {
                for b in [0.18, 0.24, 0.3, 0.36, 0.41] {
                    for a in [-4.0, -2.0, 0.0, 2.0, 4.0] {
                        let aim = base + rad(a);
                        let trace = stroke(device, b, down_ms, 3.0, 0.0, &mut rng.clone());
                        consider(ShotInput { setup: Setup::standard(club), trace, aim, t_round, pressure: 0.0 }, &mut best);
                    }
                }
            }
        }
        let tight = matches!(state.ball.surface, Surface::Fringe | Surface::Fairway | Surface::FirstCut);
        if tight && d_pin < 30.0 {
            let pdown = rng.range(330.0, 380.0) * pace;
            for k in 0..16 {
                let b = 0.2 + 0.06 * k as f64;
                for a in [-4.5, -3.0, -1.5, 0.0, 1.5, 3.0, 4.5] {
                    let aim = base + rad(a);
                    let trace = stroke(device, b, pdown, 2.0, 0.0, &mut rng.clone());
                    consider(ShotInput { setup: Setup::standard(ClubId::Putter), trace, aim, t_round, pressure: 0.0 }, &mut best);
                }
            }
        }
    }
    // Advance the bot's own noise so the next shot's trace differs.
    let _ = rng.next_u64();
    best.map(|b| b.1).unwrap_or_else(|| ShotInput {
        setup: Setup::standard(ClubId::Putter),
        trace: stroke(device, 0.3, 350.0 * reference_speed(Device::Mouse) / reference_speed(device), 2.0, 0.0, rng),
        aim: base,
        t_round,
        pressure: 0.0,
    })
}

/// Play a whole round and return its trace.
pub fn play_round(course: &Course, holes: &[u32], tee: Option<&str>, cond: Conditions, player: Player, seed: u64, device: Device, bot_seed: u64) -> RoundTrace {
    let mut rng = Rng::new(bot_seed);
    let mut shots = Vec::new();
    let mut t_round = 5.0;
    for &n in holes {
        let Some(hole) = course.hole(n) else { continue };
        let mut st = HoleState::start(hole, tee);
        while !st.done() {
            let input = next_shot(hole, &cond, &player, &st, seed, t_round, device, &mut rng);
            let s = shot_seed(seed, hole.spec.number, st.log.len() as u32);
            let (_, r, _) = play(hole, &cond, &player, &mut st, &input, s);
            shots.push(input);
            t_round += if r.is_some() { rng.range(25.0, 60.0) } else { rng.range(3.0, 6.0) };
        }
        t_round += rng.range(60.0, 120.0);
    }
    RoundTrace { sim_version: SIM_VERSION, course: course.spec.id.clone(), holes: holes.to_vec(), tee: tee.map(|s| s.to_string()), conditions: cond, player, seed, shots }
}
