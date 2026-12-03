//! A shot on a hole: launch, flight through the wind and the trees, bounces, skid, roll and
//! the cup, on the same terrain the renderer draws.
//!
//! `ShotSim` is a stepper. The worker advances it a frame at a time (so the physics cost
//! per frame stays small and the ball flies in real time) and the server runs it straight
//! to the end; both take exactly the same 1 ms steps, so they reach the same bits.
//!
//! - Flight: `FlightModel` (RK4, 1 ms). Wind is read once per step at the ball's height
//!   above the ground (ground height refreshed every 10 ms); within 1 ms it cannot change
//!   enough to matter, and reading it once keeps the step cheap.
//! - Contact: when the ball's bottom passes the terrain, the crossing is found by
//!   bisection on the straight segment of the step, and the ball bounces off the local
//!   normal with Penner's model (`ground::bounce`).
//! - Roll: once a bounce leaves the ground slower than 0.4 m/s along the normal, the ball
//!   skids and rolls on the surface (`ground`), down the slope, against the surface's
//!   rolling resistance, until it stops, drops, or leaves the playing area.
//! - Trees: a trunk is a cylinder that returns the ball with e = 0.4; a canopy is an
//!   ellipsoid the ball may pass through, meeting a branch with a chance per metre set by
//!   the tree (`Tree::density`) and losing 30–70 % of its speed in a random direction.

use crate::course::{Hole, Surface, P2};
use crate::flight::{Body as Ball, FlightModel, BALL_RADIUS, DT, GRAVITY};
use crate::ground::{self, capture_speed, GroundParams, CUP_RADIUS};
use crate::impact::Launch;
use crate::lie::{lie_at_rest, Lie};
use crate::math::{atan2, clamp, cos, deg, exp, hypot2, sin, sqrt, V3};
use crate::rng::{seed_of, Rng};
use crate::wind::Wind;
use serde::{Deserialize, Serialize};

const R: f64 = BALL_RADIUS;
/// A bounce that leaves the ground slower than this along the normal becomes a roll, m/s.
const ROLL_VN: f64 = 0.4;
/// On grass longer than a green the blades soak up a hop lower than about 5 cm (ours).
const ROLL_VN_GRASS: f64 = 1.0;
/// Sample spacing for the tracer and the ball's animation, steps (10 ms).
const SAMPLE_EVERY: u64 = 10;
/// Longest a shot may run, s.
const MAX_T: f64 = 90.0;
/// Coefficient of restitution of a ball against a trunk (bark and wood; our value).
const TRUNK_E: f64 = 0.4;
/// A ball that lands in the cup moving slower than this across the ground stays in, m/s
/// (faster, it hits the back of the cup or the flagstick's absence lets it hop out).
const DUNK_SPEED: f64 = 6.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum EventKind {
    Launch,
    /// Hit a trunk or a branch.
    Tree,
    /// First contact with the ground.
    Land,
    Bounce,
    /// Started rolling.
    Roll,
    /// Spun back off a bounce.
    SpinBack,
    /// Crossed the cup too fast and hopped or lipped out.
    Lip,
    Holed,
    Water,
    OutOfBounds,
    Rest,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Event {
    pub kind: EventKind,
    /// Seconds since launch.
    pub t: f64,
    pub p: [f64; 3],
    pub speed: f64,
    pub surface: Surface,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum End {
    Rest,
    Holed,
    Water,
    OutOfBounds,
}

/// The conditions a shot is played in.
#[derive(Clone, Copy, Debug)]
pub struct ShotEnv {
    pub model: FlightModel,
    pub wind: Wind,
    /// Ground firmness 0..1 for the day.
    pub firm: f64,
    /// Green speed for the day, Stimpmeter feet.
    pub stimp: f64,
    pub pin: P2,
    /// Round clock at launch, s (gusts are on the round clock).
    pub t0: f64,
}

/// What the shot did: the numbers a launch monitor and a caddie would give.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Flight {
    pub carry_m: f64,
    pub total_m: f64,
    /// Landing point's distance right (+) of the aim line, m.
    pub side_m: f64,
    /// The curve the spin gave, m right (+) of the start line: where the same launch,
    /// flown in still air for the same time, had got to when the ball landed. A launch
    /// monitor's raw curve also carries the wind (that is why Trackman offers
    /// "normalised" numbers); a player naming the cause of a miss needs the two apart.
    pub curve_m: f64,
    /// What the wind did sideways, m right (+): the landing's distance from the start
    /// line less `curve_m`. It also holds any deflection off a tree before the landing.
    pub drift_m: f64,
    pub apex_m: f64,
    pub land_angle_deg: f64,
    pub hang_s: f64,
    /// Ground covered after the first landing, m (negative after spin-back).
    pub roll_m: f64,
    /// Height of the landing above the launch, m.
    pub land_dy: f64,
    pub landed: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ShotResult {
    pub end: End,
    /// Where the ball finished (centre), world frame.
    pub rest: [f64; 3],
    pub surface: Surface,
    pub lie: Lie,
    pub flight: Flight,
    /// For a ball in the water: the last point outside the hazard on its path.
    pub water_entry: Option<P2>,
    /// Seconds from launch to rest.
    pub t_end: f64,
    /// [t, x, y, z] every 10 ms.
    pub samples: Vec<[f64; 4]>,
    pub events: Vec<Event>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase {
    Flight,
    Roll,
    Done,
}

/// Rotate a launch from its local frame (X toward the target, Y up, Z right) into the
/// world for an aim heading (radians, 0 = +x, positive turns toward +z: to the right).
pub fn to_world(l: &Launch, aim: f64) -> (V3, V3) {
    let f = V3::new(cos(aim), 0.0, sin(aim));
    let r = V3::new(-sin(aim), 0.0, cos(aim));
    let v = f * l.v.x + V3::Y * l.v.y + r * l.v.z;
    let w = f * l.w.x + V3::Y * l.w.y + r * l.w.z;
    (v, w)
}

pub struct ShotSim<'a> {
    hole: &'a Hole,
    env: ShotEnv,
    phase: Phase,
    ball: Ball,
    /// Roll state: slip of the contact point, horizontal.
    slip: [f64; 2],
    t: f64,
    steps: u64,
    rng: Rng,
    origin: V3,
    aim: f64,
    start_dir: f64,
    /// The same launch in still air, stepped alongside the ball until it first lands, so
    /// the curve the spin gave can be told from the wind's push (`Flight::curve_m`).
    still: Ball,
    gh: f64,
    flight: Flight,
    last_land: V3,
    last_land_vn: f64,
    in_cup: bool,
    pub samples: Vec<[f64; 4]>,
    pub events: Vec<Event>,
    result: Option<ShotResult>,
}

#[inline]
fn norm2(a: [f64; 2]) -> f64 {
    sqrt(a[0] * a[0] + a[1] * a[1])
}

impl<'a> ShotSim<'a> {
    /// Start a shot from `start` (the ball's centre) with velocity and spin in the world.
    pub fn new(hole: &'a Hole, env: ShotEnv, start: V3, v: V3, w: V3, aim: f64, seed: u64) -> ShotSim<'a> {
        let gh = hole.height(start.x, start.z);
        let mut s = ShotSim {
            hole,
            env,
            phase: Phase::Flight,
            ball: Ball { p: start, v, w },
            slip: [0.0, 0.0],
            t: 0.0,
            steps: 0,
            rng: Rng::new(seed_of(&[seed, 0x73686f74])),
            origin: start,
            aim,
            start_dir: atan2(v.z, v.x),
            still: Ball { p: start, v, w },
            gh,
            flight: Flight::default(),
            last_land: start,
            last_land_vn: 0.0,
            in_cup: false,
            samples: Vec::with_capacity(1024),
            events: Vec::with_capacity(16),
            result: None,
        };
        let surf = hole.surface_raw([start.x, start.z]);
        s.samples.push([0.0, start.x, start.y, start.z]);
        s.event(EventKind::Launch, start, v.len(), surf);
        if hypot2(v.x, v.z) < 1e-9 && v.y.abs() < 1e-9 {
            // A whiff: the ball never moved.
            s.phase = Phase::Roll;
        }
        s
    }

    pub fn done(&self) -> bool {
        self.phase == Phase::Done
    }

    pub fn time(&self) -> f64 {
        self.t
    }

    pub fn ball(&self) -> V3 {
        self.ball.p
    }

    pub fn result(&self) -> Option<&ShotResult> {
        self.result.as_ref()
    }

    pub fn into_result(self) -> Option<ShotResult> {
        self.result
    }

    /// Run until the shot ends.
    pub fn run(&mut self) -> &ShotResult {
        while !self.done() {
            self.step();
        }
        self.result.as_ref().expect("finished shot has a result")
    }

    /// Advance until sim time `t` (seconds since launch) or the end.
    pub fn advance_to(&mut self, t: f64) {
        while !self.done() && self.t < t {
            self.step();
        }
    }

    fn event(&mut self, kind: EventKind, p: V3, speed: f64, surface: Surface) {
        self.events.push(Event { kind, t: self.t, p: [p.x, p.y, p.z], speed, surface });
    }

    fn sample(&mut self) {
        self.samples.push([self.t, self.ball.p.x, self.ball.p.y, self.ball.p.z]);
    }

    pub fn step(&mut self) {
        match self.phase {
            Phase::Flight => self.step_flight(),
            Phase::Roll => self.step_roll(),
            Phase::Done => return,
        }
        self.steps += 1;
        if self.phase != Phase::Done && self.steps % SAMPLE_EVERY == 0 {
            self.sample();
        }
        if self.phase != Phase::Done && self.t > MAX_T {
            self.finish_rest();
        }
    }

    // ----------------------------------------------------------------------------------
    // Flight

    fn step_flight(&mut self) {
        let hole = self.hole;
        if self.steps % 10 == 0 {
            self.gh = hole.height(self.ball.p.x, self.ball.p.z);
        }
        let above = (self.ball.p.y - R - self.gh).max(0.0);
        let air = self.env.wind.at(self.env.t0 + self.t, above);
        let wind = move |_t: f64, _p: V3| air;
        let a = self.ball;
        let mut b = self.env.model.step(&a, self.t, DT, &wind);
        // The still-air twin takes the same step until the first landing.
        let still = if self.flight.landed {
            None
        } else {
            let calm = |_t: f64, _p: V3| V3::ZERO;
            Some((self.still, self.env.model.step(&self.still, self.t, DT, &calm)))
        };
        let t0 = self.t;
        self.t = t0 + DT;
        let rise = b.p.y - self.origin.y;
        if rise > self.flight.apex_m && !self.flight.landed {
            self.flight.apex_m = rise;
        }
        if b.p.y < hole.tree_top && self.hit_trees(&a, &mut b) {
            self.ball = b;
            if let Some((_, s1)) = still {
                self.still = s1;
            }
            return;
        }
        if b.p.y - R < hole.h_max {
            if let Some(level) = hole.water_at([b.p.x, b.p.z]) {
                if b.p.y - R < level {
                    let f = clamp((a.p.y - R - level) / (a.p.y - b.p.y).max(1e-12), 0.0, 1.0);
                    self.ball = lerp_ball(&a, &b, f);
                    self.t = t0 + f * DT;
                    if let Some((s0, s1)) = still {
                        self.still = lerp_ball(&s0, &s1, f);
                    }
                    self.splash();
                    return;
                }
            }
            let h = hole.height(b.p.x, b.p.z);
            if b.p.y - R <= h {
                let f = self.contact_fraction(&a, &b);
                let c = lerp_ball(&a, &b, f);
                self.t = t0 + f * DT;
                self.ball = c;
                if let Some((s0, s1)) = still {
                    self.still = lerp_ball(&s0, &s1, f);
                }
                self.contact();
                return;
            }
        }
        self.ball = b;
        if let Some((_, s1)) = still {
            self.still = s1;
        }
        // Far beyond the boundary with nothing to stop it: lost, so out of bounds.
        let fx = self.ball.p.x - self.origin.x;
        let fz = self.ball.p.z - self.origin.z;
        if fx * fx + fz * fz > 900.0 * 900.0 {
            self.finish(End::OutOfBounds, Surface::OutOfBounds, Lie::DeepRough);
        }
    }

    fn contact_fraction(&self, a: &Ball, b: &Ball) -> f64 {
        let (mut lo, mut hi) = (0.0f64, 1.0f64);
        for _ in 0..16 {
            let mid = 0.5 * (lo + hi);
            let p = a.p + (b.p - a.p) * mid;
            if p.y - R - self.hole.height(p.x, p.z) > 0.0 {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        hi
    }

    fn normal_at(&self, x: f64, z: f64) -> V3 {
        let g = self.hole.grad(x, z);
        V3::new(-g[0], 1.0, -g[1]).norm()
    }

    fn params(&self, s: Surface) -> GroundParams {
        ground::params(s, self.env.firm, self.env.stimp)
    }

    fn contact(&mut self) {
        let hole = self.hole;
        let p = self.ball.p;
        let surface = hole.surface_raw([p.x, p.z]);
        if surface == Surface::Water {
            self.splash();
            return;
        }
        let first = !self.flight.landed;
        if first {
            self.record_landing();
        }
        // Straight into the cup.
        let pin = self.env.pin;
        let dcup = hypot2(p.x - pin[0], p.z - pin[1]);
        let vh = hypot2(self.ball.v.x, self.ball.v.z);
        if dcup < CUP_RADIUS && vh < DUNK_SPEED && matches!(surface, Surface::Green | Surface::Fringe) {
            self.event(if first { EventKind::Land } else { EventKind::Bounce }, p, self.ball.v.len(), surface);
            self.holed();
            return;
        }
        let n = self.normal_at(p.x, p.z);
        let g = self.params(surface);
        let bo = ground::bounce(self.ball.v, self.ball.w, n, &g);
        self.last_land = p;
        self.last_land_vn = bo.v_in_n;
        self.event(if first { EventKind::Land } else { EventKind::Bounce }, p, self.ball.v.len(), surface);
        if bo.spun_back {
            self.event(EventKind::SpinBack, p, bo.v.len(), surface);
        }
        let vn_out = bo.v.dot(n);
        let roll_vn = match surface {
            Surface::Green | Surface::Fringe | Surface::Waste => ROLL_VN,
            _ => ROLL_VN_GRASS,
        };
        if vn_out < roll_vn {
            // Into the roll: keep the velocity along the ground, and the contact point's
            // slip from the spin (u = v + ω × (−r n), horizontal part).
            let vt = bo.v - n * vn_out;
            let rel = bo.w.cross(n) * (-R);
            self.ball = Ball { p: V3::new(p.x, hole.height(p.x, p.z) + R, p.z), v: V3::new(vt.x, 0.0, vt.z), w: bo.w };
            self.slip = [vt.x + rel.x, vt.z + rel.z];
            self.phase = Phase::Roll;
            self.event(EventKind::Roll, self.ball.p, hypot2(vt.x, vt.z), surface);
        } else {
            self.ball = Ball { p: p + n * 1e-4, v: bo.v, w: bo.w };
        }
    }

    fn record_landing(&mut self) {
        let p = self.ball.p;
        let v = self.ball.v;
        let o = self.origin;
        let dx = p.x - o.x;
        let dz = p.z - o.z;
        let f = &mut self.flight;
        f.landed = true;
        f.carry_m = hypot2(dx, dz);
        f.hang_s = self.t;
        f.land_angle_deg = deg(atan2(-v.y, hypot2(v.x, v.z)));
        f.land_dy = p.y - o.y;
        // Right of a heading θ is (−sin θ, cos θ).
        f.side_m = -dx * sin(self.aim) + dz * cos(self.aim);
        let (sn, cs) = (sin(self.start_dir), cos(self.start_dir));
        let off_line = -dx * sn + dz * cs;
        let s = self.still.p;
        f.curve_m = -(s.x - o.x) * sn + (s.z - o.z) * cs;
        f.drift_m = off_line - f.curve_m;
    }

    fn hit_trees(&mut self, a: &Ball, b: &mut Ball) -> bool {
        let hole = self.hole;
        for &i in hole.trees_near(b.p.x, b.p.z) {
            let tr = &hole.trees[i as usize];
            let dx = b.p.x - tr.x;
            let dz = b.p.z - tr.z;
            let dh = hypot2(dx, dz);
            let y = b.p.y - tr.y;
            if y < 0.0 || y > tr.h + 0.5 {
                continue;
            }
            let (cy, hv) = tr.canopy();
            let trunk = tr.trunk_r();
            let trunk_top = if hv > 0.0 { cy } else { tr.h };
            if trunk > 0.0 && dh < trunk + R && y < trunk_top && dh > 1e-9 {
                let nx = dx / dh;
                let nz = dz / dh;
                let vn = b.v.x * nx + b.v.z * nz;
                if vn < 0.0 {
                    let k = (1.0 + TRUNK_E) * vn;
                    b.v = V3::new(b.v.x - k * nx, b.v.y * 0.8, b.v.z - k * nz);
                    b.w = b.w * 0.5;
                    // Put the ball back outside the bark.
                    let out = trunk + R + 1e-3;
                    b.p = V3::new(tr.x + nx * out, b.p.y, tr.z + nz * out);
                    self.ball = *b;
                    self.event(EventKind::Tree, b.p, b.v.len(), Surface::Rough);
                    return true;
                }
            }
            if hv > 0.0 && tr.r > 0.0 {
                let q = (dh / tr.r) * (dh / tr.r) + ((y - cy) / hv) * ((y - cy) / hv);
                if q < 1.0 {
                    let ds = (b.p - a.p).len();
                    // Thinner toward the canopy's edge.
                    let dens = tr.density() * clamp(1.25 - q, 0.25, 1.0);
                    if self.rng.f64() < 1.0 - exp(-dens * ds) {
                        let keep = self.rng.range(0.3, 0.7);
                        let dir = b.v.norm();
                        let kick = V3::new(self.rng.normal(), self.rng.normal(), self.rng.normal()) * 0.75;
                        let nd = (dir + kick).norm();
                        let speed = b.v.len() * keep;
                        b.v = nd * speed;
                        b.w = b.w * 0.3;
                        self.ball = *b;
                        self.event(EventKind::Tree, b.p, speed, Surface::Rough);
                        return true;
                    }
                }
            }
        }
        false
    }

    // ----------------------------------------------------------------------------------
    // Skid and roll

    fn step_roll(&mut self) {
        let hole = self.hole;
        let x = self.ball.p.x;
        let z = self.ball.p.z;
        let h0 = hole.height(x, z);
        const E: f64 = 0.02;
        let grad = [(hole.height(x + E, z) - h0) / E, (hole.height(x, z + E) - h0) / E];
        let surface = hole.surface_raw([x, z]);
        if surface == Surface::Water {
            if let Some(level) = hole.water_at([x, z]) {
                if h0 < level {
                    self.splash();
                    return;
                }
            }
        }
        let g = self.params(surface);
        let v = [self.ball.v.x, self.ball.v.z];
        let mut nv;
        let slip_len = norm2(self.slip);
        if slip_len > 1e-3 {
            let u = [self.slip[0] / slip_len, self.slip[1] / slip_len];
            let gs = ground::sliding_slope_accel(grad);
            let f = g.slide_mu * GRAVITY;
            nv = [v[0] + (-f * u[0] + gs[0]) * DT, v[1] + (-f * u[1] + gs[1]) * DT];
            let ns = [
                self.slip[0] + (-3.5 * f * u[0] + gs[0]) * DT,
                self.slip[1] + (-3.5 * f * u[1] + gs[1]) * DT,
            ];
            self.slip = if ns[0] * self.slip[0] + ns[1] * self.slip[1] <= 0.0 { [0.0, 0.0] } else { ns };
            let sp = norm2(v);
            nv = resist(nv, (g.roll + g.roll_k * sp * sp) * DT);
        } else {
            self.slip = [0.0, 0.0];
            let gs = ground::rolling_slope_accel(grad);
            let speed = norm2(v);
            let pull = norm2(gs);
            if speed < 1e-3 && pull <= g.roll {
                self.ball.v = V3::ZERO;
                self.ball.p = V3::new(x, h0 + R, z);
                self.finish_rest();
                return;
            }
            nv = resist([v[0] + gs[0] * DT, v[1] + gs[1] * DT], (g.roll + g.roll_k * speed * speed) * DT);
        }
        let nx = x + 0.5 * (v[0] + nv[0]) * DT;
        let nz = z + 0.5 * (v[1] + nv[1]) * DT;
        self.t += DT;
        let nh = hole.height(nx, nz);
        self.ball.p = V3::new(nx, nh + R, nz);
        self.ball.v = V3::new(nv[0], 0.0, nv[1]);
        self.cup(surface);
    }

    fn cup(&mut self, surface: Surface) {
        if !matches!(surface, Surface::Green | Surface::Fringe) {
            self.in_cup = false;
            return;
        }
        let pin = self.env.pin;
        let p = self.ball.p;
        let d = [pin[0] - p.x, pin[1] - p.z];
        let dist = norm2(d);
        if dist >= CUP_RADIUS {
            self.in_cup = false;
            return;
        }
        if self.in_cup {
            return;
        }
        self.in_cup = true;
        let v = [self.ball.v.x, self.ball.v.z];
        let speed = norm2(v);
        if speed < 1e-9 {
            self.holed();
            return;
        }
        // Offset of the line of travel from the cup's centre (Holmes 1991).
        let cross = (v[0] * d[1] - v[1] * d[0]) / speed;
        let b = cross.abs();
        if speed <= capture_speed(b) {
            self.holed();
            return;
        }
        // Too fast: it catches the edge and is turned toward the side it passed on, or
        // hits the back of the cup and hops out, losing speed (our model).
        let edge = clamp(b / CUP_RADIUS, 0.0, 1.0);
        let turn = crate::math::rad(70.0) * edge * edge * if cross > 0.0 { 1.0 } else { -1.0 };
        let keep = 0.5 + 0.25 * edge;
        let (c, s) = (cos(turn), sin(turn));
        let nv = [(v[0] * c - v[1] * s) * keep, (v[0] * s + v[1] * c) * keep];
        self.ball.v = V3::new(nv[0], 0.0, nv[1]);
        self.event(EventKind::Lip, self.ball.p, speed, surface);
    }

    // ----------------------------------------------------------------------------------
    // Endings

    fn holed(&mut self) {
        let pin = self.env.pin;
        let h = self.hole.height(pin[0], pin[1]);
        self.ball = Ball { p: V3::new(pin[0], h - 0.06, pin[1]), v: V3::ZERO, w: V3::ZERO };
        self.event(EventKind::Holed, self.ball.p, 0.0, Surface::Green);
        self.finish(End::Holed, Surface::Green, Lie::Green);
    }

    fn splash(&mut self) {
        let p = self.ball.p;
        // Straight in from the air: the splash is where it carried to.
        if !self.flight.landed {
            self.record_landing();
        }
        self.event(EventKind::Water, p, self.ball.v.len(), Surface::Water);
        let entry = self.water_entry();
        self.finish(End::Water, Surface::Water, Lie::DeepRough);
        if let Some(r) = self.result.as_mut() {
            r.water_entry = entry;
        }
    }

    /// The last point on the ball's ground track outside the water, found from the
    /// samples and refined by bisection.
    fn water_entry(&self) -> Option<P2> {
        let hole = self.hole;
        let wet = |x: f64, z: f64| hole.water_at([x, z]).is_some();
        let p = self.ball.p;
        let mut inside = [p.x, p.z];
        for s in self.samples.iter().rev() {
            if !wet(s[1], s[3]) {
                let mut dry = [s[1], s[3]];
                for _ in 0..20 {
                    let m = [0.5 * (dry[0] + inside[0]), 0.5 * (dry[1] + inside[1])];
                    if wet(m[0], m[1]) {
                        inside = m;
                    } else {
                        dry = m;
                    }
                }
                return Some(dry);
            }
            inside = [s[1], s[3]];
        }
        None
    }

    fn finish_rest(&mut self) {
        let hole = self.hole;
        let p = self.ball.p;
        let at = [p.x, p.z];
        let pin = self.env.pin;
        if hypot2(p.x - pin[0], p.z - pin[1]) < CUP_RADIUS {
            self.holed();
            return;
        }
        let raw = hole.surface_raw(at);
        if raw == Surface::Water {
            if let Some(level) = hole.water_at(at) {
                if hole.height(p.x, p.z) < level {
                    self.splash();
                    return;
                }
            }
        }
        let surface = hole.surface(at);
        if surface == Surface::OutOfBounds {
            self.event(EventKind::OutOfBounds, p, 0.0, surface);
            self.finish(End::OutOfBounds, surface, Lie::DeepRough);
            return;
        }
        let plunged = (p - self.last_land).horizontal().len() < 1.0;
        let lie = lie_at_rest(raw, plunged, self.last_land_vn, &mut self.rng);
        self.event(EventKind::Rest, p, 0.0, raw);
        self.finish(End::Rest, raw, lie);
    }

    fn finish(&mut self, end: End, surface: Surface, lie: Lie) {
        let p = self.ball.p;
        let o = self.origin;
        let mut flight = self.flight;
        flight.total_m = hypot2(p.x - o.x, p.z - o.z);
        if flight.landed {
            // Along the aim line, past the landing (negative after spin-back).
            let ax = cos(self.aim);
            let az = sin(self.aim);
            let land_along = (self.last_land_x() - o.x) * ax + (self.last_land_z() - o.z) * az;
            let rest_along = (p.x - o.x) * ax + (p.z - o.z) * az;
            flight.roll_m = rest_along - land_along;
        } else {
            flight.roll_m = flight.total_m;
        }
        self.samples.push([self.t, p.x, p.y, p.z]);
        self.phase = Phase::Done;
        self.result = Some(ShotResult {
            end,
            rest: [p.x, p.y, p.z],
            surface,
            lie,
            flight,
            water_entry: None,
            t_end: self.t,
            samples: std::mem::take(&mut self.samples),
            events: std::mem::take(&mut self.events),
        });
    }

    fn last_land_x(&self) -> f64 {
        self.first_land().map(|e| e.p[0]).unwrap_or(self.origin.x)
    }

    fn last_land_z(&self) -> f64 {
        self.first_land().map(|e| e.p[2]).unwrap_or(self.origin.z)
    }

    fn first_land(&self) -> Option<&Event> {
        self.events.iter().find(|e| e.kind == EventKind::Land)
    }
}

/// Rolling resistance: take `dv` off the speed without reversing it.
#[inline]
fn resist(v: [f64; 2], dv: f64) -> [f64; 2] {
    let l = norm2(v);
    if l <= dv {
        [0.0, 0.0]
    } else {
        let k = 1.0 - dv / l;
        [v[0] * k, v[1] * k]
    }
}

#[inline]
fn lerp_ball(a: &Ball, b: &Ball, f: f64) -> Ball {
    Ball { p: a.p + (b.p - a.p) * f, v: a.v + (b.v - a.v) * f, w: a.w + (b.w - a.w) * f }
}

/// Where a ball at rest sits: its centre, perched or sitting down by the lie.
pub fn ball_centre(hole: &Hole, at: P2, lie: Lie, tee_height: f64) -> V3 {
    let h = hole.height(at[0], at[1]);
    let lift = if lie == Lie::Tee { tee_height } else { 0.0 };
    V3::new(at[0], h + R + lift, at[1])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::aero::Aero;
    use crate::atmos::{Air, Weather};
    use crate::course::{HoleSpec, Surface};
    use crate::impact::{impact, tour_delivery, Contact};
    use crate::clubs::ClubId;

    const YD: f64 = 0.9144;

    /// A long flat test hole: fairway down the middle, a big flat green at x = 400, a
    /// lake at x 150–190 off to the side, a bunker, and a stand of oaks.
    fn hole(green_tilt: [f64; 2]) -> Hole {
        let spec = format!(
            r#"{{
            "number": 1, "par": 4,
            "tees": [{{"c": [0, 0], "elev": 0}}],
            "green": {{"c": [400, 0], "rx": 30, "rz": 30, "elev": 0, "tilt": [{}, {}], "bank": 6}},
            "pins": [[0, 0], [0, 0], [0, 0], [0, 0]],
            "fairways": [{{"spine": [[20, 0], [370, 0]], "width": [60, 60]}}],
            "bunkers": [{{"shape": {{"t": "blob", "c": [330, 60], "rx": 12, "rz": 8}}, "depth": 0.8}}],
            "water": [{{"shape": {{"t": "blob", "c": [170, -120], "rx": 30, "rz": 30}}, "level": -0.6}}],
            "trees": [{{"p": [250, 120], "kind": "Oak", "h": 18, "r": 7}}],
            "base": {{"elev": 0}},
            "bounds": [[-60, -300], [520, -300], [520, 300], [-60, 300]],
            "rough": 20
        }}"#,
            green_tilt[0], green_tilt[1]
        );
        let spec: HoleSpec = serde_json::from_str(&spec).unwrap();
        Hole::new(&spec, Surface::DeepRough, 7)
    }

    fn env(hole: &Hole, firm: f64) -> ShotEnv {
        ShotEnv {
            model: FlightModel::new(Aero::TOUR_BALL, Air::from_weather(&Weather::default())),
            wind: Wind::CALM,
            firm,
            stimp: 11.0,
            pin: hole.pin(0),
            t0: 0.0,
        }
    }

    fn play(hole: &Hole, env: ShotEnv, from: V3, launch: &Launch, aim: f64) -> ShotResult {
        let (v, w) = to_world(launch, aim);
        let mut s = ShotSim::new(hole, env, from, v, w, aim, 99);
        s.run().clone()
    }

    #[test]
    fn a_tour_drive_runs_out_further_the_firmer_the_fairway() {
        let h = hole([0.0, 0.0]);
        let l = impact(&tour_delivery(ClubId::Driver), &Contact::CLEAN);
        let tee = V3::new(0.0, R + 0.03, 0.0);
        let run_at = |firm: f64| {
            let r = play(&h, env(&h, firm), tee, &l, 0.0);
            assert!(r.end == End::Rest && r.surface == Surface::Fairway, "{:?} {:?}", r.end, r.surface);
            let carry = r.flight.carry_m / YD;
            assert!((carry - 282.0).abs() < 282.0 * 0.03, "carry {carry}");
            (r.flight.total_m - r.flight.carry_m) / YD
        };
        // A typical tour week (firmness 0.35): Trackman's 282 yd carry against a 299.9 yd
        // PGA Tour average drive is about 18 yd of run.
        let typical = run_at(0.35);
        assert!(typical > 12.0 && typical < 26.0, "typical run {typical} yd");
        let soft = run_at(0.0);
        assert!(soft < typical - 5.0 && soft > 0.0, "soft run {soft} yd");
        let baked = run_at(0.9);
        assert!(baked > typical + 15.0, "baked run {baked} yd");
    }

    #[test]
    fn a_seven_iron_checks_on_the_green() {
        let h = hole([0.0, 0.0]);
        let l = impact(&tour_delivery(ClubId::Iron7), &Contact::CLEAN);
        // Launch from 160 m short of the green centre.
        let from = V3::new(400.0 - 161.0, R, 0.0);
        let r = play(&h, env(&h, 0.5), from, &l, 0.0);
        let roll = r.flight.roll_m / YD;
        assert!(r.surface == Surface::Green || r.end == End::Holed, "{:?}", r.surface);
        assert!(roll < 8.0 && roll > -3.0, "roll {roll} yd");
    }

    #[test]
    fn a_full_wedge_spins_back_on_a_soft_green_and_releases_on_a_firm_one() {
        let h = hole([0.0, 0.0]);
        let l = impact(&tour_delivery(ClubId::PitchingWedge), &Contact::CLEAN);
        let from = V3::new(400.0 - 128.0, R, 0.0);
        let soft = play(&h, env(&h, 0.0), from, &l, 0.0);
        assert_eq!(soft.surface, Surface::Green);
        assert!(soft.flight.roll_m < -0.5, "soft roll {}", soft.flight.roll_m);
        let firm = play(&h, env(&h, 0.95), from, &l, 0.0);
        assert!(firm.flight.roll_m > 0.5, "firm roll {}", firm.flight.roll_m);
    }

    fn putt(h: &Hole, speed: f64, offset: f64, from_m: f64) -> ShotResult {
        let pin = h.pin(0);
        let from = V3::new(pin[0] - from_m, h.height(pin[0] - from_m, pin[1] + offset) + R, pin[1] + offset);
        let l = Launch::from_numbers(speed, 1.0, 0.0, 0.0, 0.0);
        play(h, env(h, 0.5), from, &l, 0.0)
    }

    #[test]
    fn putts_drop_at_the_right_speed_and_lip_out_when_hit_too_hard() {
        let h = hole([0.0, 0.0]);
        // Stimp 11 rolls at 0.499 m/s². A putt leaves the face skidding with no spin and
        // keeps about 5/7 of its speed once it rolls, so skid plus roll covers about
        // 0.53·v0² m: 2.5 m/s would finish about 0.3 m past a cup 3 m away.
        let good = putt(&h, 2.5, 0.0, 3.0);
        assert_eq!(good.end, End::Holed, "{:?}", good.events);
        let charged = putt(&h, 4.0, 0.0, 3.0);
        assert_eq!(charged.end, End::Rest, "a charged putt jumps the hole");
        assert!(charged.events.iter().any(|e| e.kind == EventKind::Lip));
        let short = putt(&h, 1.8, 0.0, 3.0);
        assert_eq!(short.end, End::Rest);
        assert!(short.rest[0] < h.pin(0)[0]);
        // Arriving at about 1.3 m/s: firm but in through the middle (capture 1.63 m/s),
        // too firm on the edge (capture about 0.9 m/s at 4.5 cm off centre).
        assert_eq!(putt(&h, 3.0, 0.0, 3.0).end, End::Holed);
        let edge = putt(&h, 3.0, 0.045, 3.0);
        assert_eq!(edge.end, End::Rest);
        assert!(edge.events.iter().any(|e| e.kind == EventKind::Lip));
    }

    #[test]
    fn putts_break_down_the_slope() {
        // Green rising 2 % toward +z: a straight putt drifts to −z (downhill).
        let h = hole([0.0, 2.0]);
        let r = putt(&h, 2.5, 0.0, 4.0);
        assert!(r.rest[2] < h.pin(0)[1] - 0.05, "rest z {}", r.rest[2]);
    }

    #[test]
    fn a_ball_that_lands_in_the_lake_is_in_the_water_with_an_entry_point() {
        let h = hole([0.0, 0.0]);
        // A tour 5-wood (about 216 m carry) aimed at the lake's centre, 208 m away.
        let aim = atan2(-120.0, 170.0);
        let l = impact(&tour_delivery(ClubId::Wood5), &Contact::CLEAN);
        let r = play(&h, env(&h, 0.5), V3::new(0.0, R + 0.02, 0.0), &l, aim);
        assert_eq!(r.end, End::Water, "{:?}", r.events);
        let e = r.water_entry.expect("entry");
        assert!(h.water_at(e).is_none());
        assert!(hypot2(e[0] - 170.0, e[1] + 120.0) < 32.0);
        assert!(r.events.iter().any(|e| e.kind == EventKind::Water));
    }

    #[test]
    fn a_ball_hit_out_of_bounds_is_out() {
        let h = hole([0.0, 0.0]);
        // Heading −120° from the tee: it lands well west of the x = −60 line.
        let aim = crate::math::rad(-120.0);
        let l = impact(&tour_delivery(ClubId::Driver), &Contact::CLEAN);
        let r = play(&h, env(&h, 0.5), V3::new(0.0, R + 0.03, 0.0), &l, aim);
        assert_eq!(r.end, End::OutOfBounds);
        assert!(!h.in_bounds([r.rest[0], r.rest[2]]));
    }

    #[test]
    fn a_ball_into_a_trunk_comes_back() {
        let h = hole([0.0, 0.0]);
        // A low line drive from 10 m straight at the oak's trunk at (250, 120).
        let from = V3::new(240.0, h.height(240.0, 120.0) + 1.0, 120.0);
        let l = Launch::from_numbers(30.0, 2.0, 0.0, 0.0, 0.0);
        let r = play(&h, env(&h, 0.5), from, &l, 0.0);
        assert!(r.events.iter().any(|e| e.kind == EventKind::Tree), "{:?}", r.events);
        assert!(r.rest[0] < 249.0, "rest x {}", r.rest[0]);
    }

    #[test]
    fn a_steep_landing_in_sand_plugs() {
        let h = hole([0.0, 0.0]);
        // Drop the ball nearly vertically into the bunker at (330, 60).
        let from = V3::new(330.0, 30.0, 60.0);
        let mut s = ShotSim::new(&h, env(&h, 0.5), from, V3::new(0.5, -20.0, 0.0), V3::ZERO, 0.0, 3);
        let r = s.run().clone();
        assert_eq!(r.surface, Surface::Bunker);
        assert!(matches!(r.lie, Lie::BunkerBuried | Lie::FriedEgg), "{:?}", r.lie);
    }

    #[test]
    fn stepping_in_slices_gives_the_same_bits_as_running_through() {
        let h = hole([0.0, 0.0]);
        let mut e = env(&h, 0.7);
        e.wind = Wind { speed10: 6.0, toward: 1.0, gustiness: 1.0, seed: 5 };
        let l = impact(&tour_delivery(ClubId::Driver), &Contact::CLEAN);
        let (v, w) = to_world(&l, 0.05);
        let start = V3::new(0.0, R + 0.03, 0.0);
        let mut a = ShotSim::new(&h, e, start, v, w, 0.05, 1);
        let ra = a.run().clone();
        let mut b = ShotSim::new(&h, e, start, v, w, 0.05, 1);
        let mut t = 0.0;
        while !b.done() {
            t += 1.0 / 60.0;
            b.advance_to(t);
        }
        let rb = b.into_result().unwrap();
        assert_eq!(ra.rest.map(f64::to_bits), rb.rest.map(f64::to_bits));
        assert_eq!(ra.samples.len(), rb.samples.len());
    }

    #[test]
    fn curve_is_the_spin_and_drift_is_the_wind() {
        let h = hole([0.0, 0.0]);
        let tee = V3::new(0.0, R + 0.004, 0.0);
        let mut fade = tour_delivery(ClubId::Iron7);
        fade.face_deg = 3.0;
        let fade = impact(&fade, &Contact::CLEAN);
        let straight = impact(&tour_delivery(ClubId::Iron7), &Contact::CLEAN);

        // Still air: all of it is curve, to the bit.
        let r = play(&h, env(&h, 0.5), tee, &fade, 0.0);
        assert!(r.flight.curve_m > 2.0, "fade curve {}", r.flight.curve_m);
        assert_eq!(r.flight.drift_m, 0.0);

        // A steady wind blowing right across a straight shot: the push is drift, not curve.
        let mut e = env(&h, 0.5);
        e.wind = Wind { speed10: 8.0, toward: std::f64::consts::FRAC_PI_2, gustiness: 0.0, seed: 1 };
        let r = play(&h, e, tee, &straight, 0.0);
        assert!(r.flight.curve_m.abs() < 0.05, "straight curve {}", r.flight.curve_m);
        assert!(r.flight.drift_m > 3.0, "drift {}", r.flight.drift_m);

        // Into a wind from the right, the fade still reads as a fade.
        e.wind.toward = -std::f64::consts::FRAC_PI_2;
        let r = play(&h, e, tee, &fade, 0.0);
        assert!(r.flight.curve_m > 2.0 && r.flight.drift_m < -3.0, "{:?}", r.flight);
    }
}
