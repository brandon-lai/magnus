//! The sim's one door: JSON commands in, JSON out. The browser's physics worker and the
//! server's verifier load the same .wasm and talk to it the same way (wasm.rs), and the
//! native replay tool calls `Engine::handle` directly, so all three run one code path.
//!
//! Interactive play keeps the round in the engine: the worker starts a shot, steps it once
//! per frame (`shot_step`), and finishes it (`shot_finish`), which applies the rules and
//! records the input in the round's trace. The trace is the only thing a ranked round
//! sends to the server, which replays it from scratch.

use crate::caddie;
use crate::clubs::ClubId;
use crate::impact::impact_with;
use crate::putt;
use crate::course::{Course, CourseSpec, Hole, P2};
use crate::event::{EventSpec, Entrant};
use crate::lie::Lie;
use crate::plausible::{check_round, check_trace, RoundCheck};
use crate::round::{prepare, replay, resolve, shot_seed, start_sim, Card, Conditions, HoleState, Player, Prepared, RoundTrace, ShotInput};
use crate::shot::ShotSim;
use crate::swing::{analyze, deliver, Device, Setup, Trace};
use crate::weekly::{setup as weekly_setup, WeeklySetup, EVENT_PLAYER};
use crate::SIM_VERSION;
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
enum Cmd {
    Version,
    LoadCourse { course: CourseSpec },
    HoleInfo { course: String, hole: u32 },
    /// The yardage book (book.rs): the hole's plan and its green's contours. Display only.
    Book { course: String, hole: u32 },
    RoundStart { course: String, holes: Vec<u32>, tee: Option<String>, conditions: Conditions, player: Player, seed: u64 },
    ShotBegin { input: ShotInput },
    ShotStep { t: f64 },
    ShotFinish,
    ShotCancel,
    RoundTrace,
    RoundEnd,
    /// A practice swing. With `conditions`, a practice putt also reports its pace: the level
    /// putt that stroke would hole on today's greens.
    Practice { setup: Setup, trace: Trace, player: Player, #[serde(default)] lie: Option<Lie>, #[serde(default)] conditions: Option<Conditions> },
    /// The caddie's green read (putt.rs): the line and pace that hole it.
    PuttRead { course: String, hole: u32, conditions: Conditions, player: Player, ball: P2, lie: Lie, pin: P2 },
    /// The roll a stock stroke along `aim` at `club_speed` would take (Learn's putt preview).
    PuttLine { course: String, hole: u32, conditions: Conditions, player: Player, ball: P2, lie: Lie, pin: P2, aim: f64, club_speed: f64, #[serde(default)] setup: Option<Setup> },
    /// Learn's path trail (caddie.rs `trail`).
    Trail { course: String, hole: u32, conditions: Conditions, player: Player, ball: P2, lie: Lie, setup: Setup, aim: f64 },
    Caddie { course: String, hole: u32, conditions: Conditions, player: Player, ball: P2, lie: Lie, target: P2, #[serde(default)] bag: Vec<ClubId> },
    Weekly { courses: Vec<CourseSpec>, days: i64 },
    Verify { courses: Vec<CourseSpec>, days: i64, trace: RoundTrace, #[serde(default)] claimed: Option<Vec<u32>>, #[serde(default)] fingerprint: Option<String> },
    Replay { course: CourseSpec, trace: RoundTrace },
    /// Tools only (the browser driver that records and verifies the game): the scripted
    /// golfer's choice for the current ball. Play never calls it, and its stroke still has
    /// to be made through the real input path to count.
    BotShot { device: Device, seed: u64 },
    /// The career's generated field: every ranked golfer, from one seed, then the club golfers
    /// of `country` (the player's) when it is given.
    Field { seed: u64, #[serde(default)] size: Option<usize>, #[serde(default)] country: Option<String> },
    /// One simulated event: leaderboard, cut, bracket and ranking points.
    Event { spec: EventSpec, entrants: Vec<Entrant>, seed: u64 },
    /// Whether a name is a real professional's, for names other players will see.
    Blocked { name: String },
}

struct Run {
    course: &'static Course,
    trace: RoundTrace,
    hi: usize,
    state: Option<HoleState>,
    holes: Vec<HoleState>,
    card: Card,
    bits: Vec<u64>,
}

struct Active {
    hole: &'static Hole,
    input: ShotInput,
    prepared: Prepared,
    sim: ShotSim<'static>,
    sent: usize,
}

#[derive(Default)]
pub struct Engine {
    courses: Vec<&'static Course>,
    run: Option<Run>,
    shot: Option<Active>,
}

/// FNV-1a over the bits of every shot's final state: equal fingerprints mean every one of
/// those f64s matched to the last bit.
pub fn fingerprint(bits: &[u64]) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bits {
        for k in 0..8 {
            h ^= (b >> (8 * k)) & 0xff;
            h = h.wrapping_mul(0x0000_0100_0000_01b3);
        }
    }
    format!("{h:016x}")
}

fn err(msg: impl Into<String>) -> Value {
    json!({ "error": msg.into() })
}

impl Engine {
    pub fn new() -> Engine {
        Engine::default()
    }

    /// Handle one JSON command; always returns JSON (errors as `{"error": …}`).
    pub fn handle(&mut self, req: &str) -> String {
        let v = match serde_json::from_str::<Cmd>(req) {
            Ok(cmd) => self.dispatch(cmd),
            Err(e) => err(format!("bad command: {e}")),
        };
        v.to_string()
    }

    fn course(&self, id: &str) -> Option<&'static Course> {
        self.courses.iter().rev().find(|c| c.spec.id == id).copied()
    }

    /// Courses live for the life of the module: a session loads at most a handful, and a
    /// shot in flight borrows its hole, so they are leaked rather than freed.
    pub fn load(&mut self, spec: CourseSpec) -> &'static Course {
        if let Some(c) = self.course(&spec.id) {
            if serde_json::to_string(&c.spec).ok() == serde_json::to_string(&spec).ok() {
                return c;
            }
        }
        let c: &'static Course = Box::leak(Box::new(Course::new(spec)));
        self.courses.push(c);
        c
    }

    pub fn bake(&mut self, course: &str, hole: u32, x0: f64, z0: f64, nx: usize, nz: usize, step: f64) -> Option<Vec<u8>> {
        let h = self.course(course)?.hole(hole)?;
        let n = nx * nz;
        let mut out = Vec::with_capacity(n * 5);
        let mut surf = Vec::with_capacity(n);
        for j in 0..nz {
            for i in 0..nx {
                let x = x0 + i as f64 * step;
                let z = z0 + j as f64 * step;
                out.extend_from_slice(&(h.height(x, z) as f32).to_le_bytes());
                surf.push(h.surface([x, z]) as u8);
            }
        }
        out.extend_from_slice(&surf);
        Some(out)
    }

    fn dispatch(&mut self, cmd: Cmd) -> Value {
        match cmd {
            Cmd::Version => json!({ "sim_version": SIM_VERSION }),
            Cmd::LoadCourse { course } => {
                let c = self.load(course);
                let holes: Vec<Value> = c
                    .holes
                    .iter()
                    .map(|h| {
                        let t = h.tee(None);
                        let g = h.green_center();
                        json!({ "number": h.spec.number, "par": h.spec.par, "name": h.spec.name,
                                "length_m": crate::math::hypot2(g[0] - t.c[0], g[1] - t.c[1]) })
                    })
                    .collect();
                json!({ "id": c.spec.id, "name": c.spec.name, "style": c.spec.style, "holes": holes })
            }
            Cmd::HoleInfo { course, hole } => {
                let Some(h) = self.course(&course).and_then(|c| c.hole(hole)) else { return err("no such hole") };
                let pins: Vec<P2> = (0..4).map(|d| h.pin(d)).collect();
                json!({ "spec": h.spec, "trees": h.trees, "pins": pins, "green_c": h.green_center(),
                        "h_max": h.h_max, "tree_top": h.tree_top })
            }
            Cmd::Book { course, hole } => {
                let Some(h) = self.course(&course).and_then(|c| c.hole(hole)) else { return err("no such hole") };
                json!(crate::book::book(h))
            }
            Cmd::RoundStart { course, holes, tee, conditions, player, seed } => {
                let Some(c) = self.course(&course) else { return err("course not loaded") };
                if holes.is_empty() || holes.iter().any(|n| c.hole(*n).is_none()) {
                    return err("no such hole");
                }
                let first = c.hole(holes[0]).unwrap();
                let state = HoleState::start(first, tee.as_deref());
                let trace = RoundTrace { sim_version: SIM_VERSION, course, holes: holes.clone(), tee, conditions, player, seed, shots: Vec::new() };
                let card = Card { holes: holes.clone(), pars: holes.iter().map(|n| c.hole(*n).unwrap().spec.par).collect(), scores: Vec::new() };
                self.shot = None;
                let out = json!({ "state": state, "pin": first.pin(conditions.day), "index": 0 });
                self.run = Some(Run { course: c, trace, hi: 0, state: Some(state), holes: Vec::new(), card, bits: Vec::new() });
                out
            }
            Cmd::ShotBegin { input } => {
                let Some(run) = self.run.as_mut() else { return err("no round") };
                if self.shot.is_some() {
                    return err("a shot is already in the air");
                }
                let Some(st) = run.state.as_ref() else { return err("the round is over") };
                let hole = run.course.hole(run.trace.holes[run.hi]).unwrap();
                let seed = shot_seed(run.trace.seed, hole.spec.number, st.log.len() as u32);
                let p = prepare(hole, &run.trace.player, st, &input, seed);
                let Some(sim) = start_sim(hole, &run.trace.conditions, &p) else {
                    // No swing was read: no stroke, and nothing joins the trace.
                    return json!({ "prepared": p, "fault": p.analysis.fault });
                };
                let out = json!({ "prepared": p });
                self.shot = Some(Active { hole, input, prepared: p, sim, sent: 1 });
                out
            }
            Cmd::ShotStep { t } => {
                let Some(a) = self.shot.as_mut() else { return err("no shot") };
                a.sim.advance_to(t);
                let b = a.sim.ball();
                let ev = &a.sim.events[a.sent.min(a.sim.events.len())..];
                let out = json!({ "t": a.sim.time(), "p": [b.x, b.y, b.z], "done": a.sim.done(), "events": ev });
                a.sent = a.sim.events.len();
                out
            }
            Cmd::BotShot { device, seed } => {
                let Some(run) = self.run.as_ref() else { return err("no round") };
                let Some(st) = run.state.as_ref() else { return err("the round is over") };
                let hole = run.course.hole(run.trace.holes[run.hi]).unwrap();
                let mut rng = crate::rng::Rng::new(seed);
                let input = crate::bot::next_shot(hole, &run.trace.conditions, &run.trace.player, st, run.trace.seed, 0.0, device, &mut rng);
                json!({ "input": input })
            }
            Cmd::ShotCancel => {
                self.shot = None;
                json!({ "ok": true })
            }
            Cmd::ShotFinish => {
                let Some(mut a) = self.shot.take() else { return err("no shot") };
                let Some(run) = self.run.as_mut() else { return err("no round") };
                let r = a.sim.run().clone();
                let st = run.state.as_mut().unwrap();
                let o = resolve(a.hole, &run.trace.conditions, st, &a.prepared, &r);
                run.trace.shots.push(a.input);
                for x in r.rest {
                    run.bits.push(x.to_bits());
                }
                run.bits.push(r.t_end.to_bits());
                run.bits.push(r.flight.carry_m.to_bits());
                run.bits.push(r.flight.apex_m.to_bits());
                let finished = st.clone();
                let mut next = None;
                if finished.done() {
                    run.card.scores.push(finished.score());
                    run.holes.push(finished.clone());
                    run.hi += 1;
                    run.state = if run.hi < run.trace.holes.len() {
                        let h = run.course.hole(run.trace.holes[run.hi]).unwrap();
                        let s = HoleState::start(h, run.trace.tee.as_deref());
                        next = Some(json!({ "state": s, "pin": h.pin(run.trace.conditions.day), "index": run.hi }));
                        Some(s)
                    } else {
                        None
                    };
                }
                json!({ "result": r, "outcome": o, "hole": finished, "card": run.card, "next": next,
                        "round_over": run.state.is_none(), "fingerprint": fingerprint(&run.bits) })
            }
            Cmd::RoundTrace => {
                let Some(run) = self.run.as_ref() else { return err("no round") };
                json!({ "trace": run.trace, "card": run.card, "fingerprint": fingerprint(&run.bits) })
            }
            Cmd::RoundEnd => {
                self.shot = None;
                self.run = None;
                json!({ "ok": true })
            }
            Cmd::Practice { setup, trace, player, lie, conditions } => {
                let a = analyze(&trace, player.left_handed);
                if !a.ok() {
                    return json!({ "analysis": a, "check": check_trace(&trace) });
                }
                let lie = lie.unwrap_or(Lie::Fairway);
                let d = deliver(&a, trace.device, &setup, &player.body, lie, &Default::default(), 0.0, 0);
                let pace = match conditions {
                    Some(cond) if setup.club == ClubId::Putter => {
                        let club = player.kit.club(ClubId::Putter, player.body.driver_mph);
                        let l = impact_with(&club, &d.delivery, &d.contact);
                        Some(putt::pace_of(&cond, l.v, l.w))
                    }
                    _ => None,
                };
                json!({ "analysis": a, "delivered": d, "pace_m": pace })
            }
            Cmd::Trail { course, hole, conditions, player, ball, lie, setup, aim } => {
                let Some(h) = self.course(&course).and_then(|c| c.hole(hole)) else { return err("no such hole") };
                json!(caddie::trail(h, &conditions, &player, ball, lie, &setup, aim))
            }
            Cmd::PuttRead { course, hole, conditions, player, ball, lie, pin } => {
                let Some(h) = self.course(&course).and_then(|c| c.hole(hole)) else { return err("no such hole") };
                json!(putt::read(h, &conditions, &player, ball, lie, pin))
            }
            Cmd::PuttLine { course, hole, conditions, player, ball, lie, pin, aim, club_speed, setup } => {
                let Some(h) = self.course(&course).and_then(|c| c.hole(hole)) else { return err("no such hole") };
                json!(putt::line(h, &conditions, &player, ball, lie, pin, aim, club_speed, setup.as_ref()))
            }
            Cmd::Caddie { course, hole, conditions, player, ball, lie, target, bag } => {
                let Some(h) = self.course(&course).and_then(|c| c.hole(hole)) else { return err("no such hole") };
                json!(caddie::read(h, &conditions, &player, ball, lie, target, &bag))
            }
            Cmd::Weekly { courses, days } => {
                let refs: Vec<&CourseSpec> = courses.iter().collect();
                if refs.is_empty() {
                    return err("no courses");
                }
                json!(weekly_setup(days, &refs))
            }
            Cmd::Verify { courses, days, trace, claimed, fingerprint: fp } => {
                let refs: Vec<&CourseSpec> = courses.iter().collect();
                if refs.is_empty() {
                    return err("no courses");
                }
                verify(self, &refs, days, &trace, claimed, fp)
            }
            Cmd::Replay { course, trace } => {
                let c = self.load(course);
                let r = replay(c, &trace);
                json!({ "card": r.card, "complete": r.complete, "ignored": r.ignored,
                        "bits": r.bits.iter().map(|b| format!("{b:016x}")).collect::<Vec<_>>(),
                        "fingerprint": fingerprint(&r.bits) })
            }
            Cmd::Field { seed, size, country } => {
                let mut f = crate::field::generate(seed, size.unwrap_or(crate::field::FIELD_SIZE).min(6000));
                if let Some(country) = country {
                    let club = crate::field::club(seed, &country, crate::field::CLUB_SIZE, &f);
                    f.extend(club);
                }
                json!(f)
            }
            Cmd::Blocked { name } => json!({ "blocked": crate::field::is_blocked(&name) }),
            Cmd::Event { spec, entrants, seed } => {
                if entrants.len() < 2 || entrants.len() > 400 {
                    return err("an event needs 2 to 400 entrants");
                }
                json!(crate::event::simulate(&spec, &entrants, seed))
            }
        }
    }
}

/// Verify a weekly round: it must be this week's setup, every shot must read as human, and
/// the score is whatever the replay says, never what the client claims.
fn verify(e: &mut Engine, courses: &[&CourseSpec], days: i64, t: &RoundTrace, claimed: Option<Vec<u32>>, fp: Option<String>) -> Value {
    let w: WeeklySetup = weekly_setup(days, courses);
    let mut reasons: Vec<String> = Vec::new();
    if t.sim_version != SIM_VERSION {
        reasons.push(format!("played on sim version {}, the server runs {}", t.sim_version, SIM_VERSION));
    }
    if t.course != w.course || t.holes != w.holes || t.tee.as_deref() != Some(w.tee.as_str()) {
        reasons.push(format!("not this week’s course and holes ({})", w.week));
    }
    if t.conditions != w.conditions || t.seed != w.seed {
        reasons.push("not this week’s conditions".into());
    }
    if t.player != EVENT_PLAYER {
        reasons.push("not the event golfer".into());
    }
    let spec = courses.iter().find(|c| c.id == w.course).unwrap();
    let course = e.load((*spec).clone());
    let r = replay(course, t);
    let check: RoundCheck = check_round(t);
    if !check.ok {
        reasons.extend(check.reasons.iter().cloned());
    }
    if !r.complete {
        reasons.push(format!("{} of {} holes finished", r.card.scores.len(), t.holes.len()));
    }
    let server_fp = fingerprint(&r.bits);
    let matches_claim = claimed.as_ref().map(|c| *c == r.card.scores);
    let matches_fp = fp.as_ref().map(|f| *f == server_fp);
    if matches_claim == Some(false) {
        reasons.push(format!("the card sent ({:?}) is not the card the swings produce ({:?})", claimed.unwrap(), r.card.scores));
    }
    if matches_fp == Some(false) {
        reasons.push("the shots reported are not the shots these swings produce".into());
    }
    json!({
        "ok": reasons.is_empty(),
        "week": w.week,
        "card": r.card,
        "total": r.card.total(),
        "to_par": r.card.to_par(),
        "complete": r.complete,
        "fingerprint": server_fp,
        "matches_claim": matches_claim,
        "matches_fingerprint": matches_fp,
        "plausibility": check,
        "reasons": reasons,
    })
}
