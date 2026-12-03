//! The swing: from what the hands did to a club delivery.
//!
//! The input is a trace of the pointer, finger or stick, sampled as the player moves it.
//! Pull back to take the club back; push through to swing. Nothing else is read: there is
//! no meter and no timing bar. From the trace:
//!
//! - **Backswing length** B: how far back the player pulled (1.0 = a full swing).
//! - **Stroke speed** at the ball: a least-squares fit over the 60 ms around the moment
//!   the stroke crosses its start line. Faster gives more club speed, with diminishing
//!   returns past the speed a full, committed push reaches (you cannot swing harder than
//!   your body allows).
//! - **Stroke direction** at the ball: pushing right of straight swings the path right
//!   (in-to-out for a right-hander).
//! - **Tempo**: backswing time over downswing time. Tour players keep about 3:1 on full
//!   swings and 2:1 on putts (Novosel & Garrity, *Tour Tempo*, 2004, from frame counts of
//!   tour swings). Off that ratio the face rotates: a rushed transition (the arms outrace
//!   the body) shuts it, a lingering one (the body outraces the arms) leaves it open.
//!   A dead zone around the ideal makes a smooth tempo repeatable.
//! - **Deceleration** into the ball moves the low point back: fat, or thin on firm ground.
//! - **Sideways drift** at the ball moves the strike across the face (toe or heel).
//!
//! Setup choices feed the same model: ball position and weight move the low point (and so
//! the attack angle and dynamic loft), stance width trades speed for stability, an open
//! stance swings the path left, gripping down shortens the arc, and the body line and the
//! face are aimed separately.
//!
//! Left-handed golfers are computed as right-handers in a mirror: the trace's x and the
//! aims are mirrored in, and the launch is mirrored out.

use crate::calibration::MPH;
use crate::clubs::{spec, ClubId, Family};
use crate::impact::{Contact, Delivery};
use crate::lie::{effect, Lie, Stance};
use crate::math::{asin, atan2, clamp, deg, exp, ln, pow, rad, sqrt, tan};
use crate::rng::Rng;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Device {
    Mouse,
    Touch,
    Gamepad,
    /// Hold and release: a timing input, so practice and career only, never ranked.
    Keyboard,
}

/// One input sample: time (ms), position in pad units (x right, y down = club back;
/// 1.0 = a full backswing), and the two triggers (0..1).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(from = "[f64; 5]", into = "[f64; 5]")]
pub struct Sample {
    pub t: f64,
    pub x: f64,
    pub y: f64,
    pub lt: f64,
    pub rt: f64,
}

impl From<[f64; 5]> for Sample {
    fn from(a: [f64; 5]) -> Sample {
        // `+ 0.0` turns −0 into +0 and leaves every other value alone. JavaScript's
        // JSON.stringify writes −0 as "0", so without this a trace that passed through a
        // browser could differ by one sign bit from the same trace read natively.
        Sample { t: a[0] + 0.0, x: a[1] + 0.0, y: a[2] + 0.0, lt: a[3] + 0.0, rt: a[4] + 0.0 }
    }
}

impl From<Sample> for [f64; 5] {
    fn from(s: Sample) -> [f64; 5] {
        [s.t, s.x, s.y, s.lt, s.rt]
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Trace {
    pub device: Device,
    pub samples: Vec<Sample>,
}

/// Stroke speed (pad units per second) of a full, committed push on each device. Set from
/// what people actually do: a brisk mouse or trackpad push crosses the ball at 5–6 pad
/// lengths per second, a thumb on glass a little slower, and a thumb stick snaps from
/// full back to centre about three times faster than either.
pub fn reference_speed(d: Device) -> f64 {
    match d {
        Device::Mouse => 5.5,
        Device::Touch => 4.5,
        Device::Gamepad => 14.0,
        Device::Keyboard => 5.5,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum SwingFault {
    /// Too few samples to read a swing.
    TooShort,
    /// The club never went back.
    NoBackswing,
    /// The stroke never came back through the ball.
    NoImpact,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Analysis {
    pub fault: Option<SwingFault>,
    /// Backswing length, pad units (1 = full).
    pub backswing: f64,
    pub back_ms: f64,
    pub down_ms: f64,
    /// Backswing time over downswing time.
    pub tempo: f64,
    pub start_ms: f64,
    pub top_ms: f64,
    pub impact_ms: f64,
    /// Stroke speed at the ball, pad units per second.
    pub speed: f64,
    /// Fastest the stroke went on the way down.
    pub peak: f64,
    /// 1 − speed/peak: slowing into the ball.
    pub decel: f64,
    /// How far the stroke carried on past the ball within 250 ms, pad units.
    pub follow: f64,
    /// Stroke direction at the ball, degrees right of straight.
    pub dir_deg: f64,
    /// Sideways distance from the start point at the ball, pad units (+ right).
    pub x_offset: f64,
    pub lt: f64,
    pub rt: f64,
}

impl Analysis {
    pub fn ok(&self) -> bool {
        self.fault.is_none()
    }

    fn failed(f: SwingFault) -> Analysis {
        Analysis {
            fault: Some(f),
            backswing: 0.0,
            back_ms: 0.0,
            down_ms: 0.0,
            tempo: 0.0,
            start_ms: 0.0,
            top_ms: 0.0,
            impact_ms: 0.0,
            speed: 0.0,
            peak: 0.0,
            decel: 0.0,
            follow: 0.0,
            dir_deg: 0.0,
            x_offset: 0.0,
            lt: 0.0,
            rt: 0.0,
        }
    }
}

/// How long after impact a trace must run before the swing can be read, ms: the velocity
/// fit at the ball looks 15 ms past it, and the gamepad's push-through check 30 ms. The
/// client sends the trace (and launches the ball) as soon as this much has been recorded,
/// so it is the floor of the input-to-launch latency.
pub fn read_after_impact_ms(d: Device) -> f64 {
    match d {
        Device::Gamepad => FOLLOW_MS,
        _ => 15.0,
    }
}
const FOLLOW_MS: f64 = 30.0;

/// Least-squares velocity (units per second) of x and y over samples whose time lies in
/// [t0, t1]; widened to at least three samples around `centre` if the window is sparse.
fn fit_velocity(s: &[Sample], t0: f64, t1: f64, centre: usize) -> (f64, f64) {
    let mut lo = usize::MAX;
    let mut hi = 0usize;
    for (i, p) in s.iter().enumerate() {
        if p.t >= t0 && p.t <= t1 {
            lo = lo.min(i);
            hi = hi.max(i);
        }
    }
    if lo == usize::MAX || hi < lo + 2 {
        let c = centre.min(s.len() - 1);
        lo = c.saturating_sub(1);
        hi = (c + 1).min(s.len() - 1);
        if hi < lo + 2 {
            if lo > 0 {
                lo -= 1;
            } else if hi + 1 < s.len() {
                hi += 1;
            }
        }
    }
    let n = (hi - lo + 1) as f64;
    let mut mt = 0.0;
    let mut mx = 0.0;
    let mut my = 0.0;
    for p in &s[lo..=hi] {
        mt += p.t;
        mx += p.x;
        my += p.y;
    }
    mt /= n;
    mx /= n;
    my /= n;
    let mut stt = 0.0;
    let mut stx = 0.0;
    let mut sty = 0.0;
    for p in &s[lo..=hi] {
        let dt = p.t - mt;
        stt += dt * dt;
        stx += dt * (p.x - mx);
        sty += dt * (p.y - my);
    }
    if stt <= 0.0 {
        return (0.0, 0.0);
    }
    (stx / stt * 1000.0, sty / stt * 1000.0)
}

/// Read a swing from a trace. `mirror` flips x (left-handed golfers).
pub fn analyze(trace: &Trace, mirror: bool) -> Analysis {
    let raw = &trace.samples;
    if raw.len() < 4 {
        return Analysis::failed(SwingFault::TooShort);
    }
    let x0 = raw[0].x;
    let y0 = raw[0].y;
    let sx = if mirror { -1.0 } else { 1.0 };
    let s: Vec<Sample> = raw
        .iter()
        .map(|p| Sample { t: p.t, x: sx * (p.x - x0), y: p.y - y0, lt: p.lt, rt: p.rt })
        .collect();

    // The top: the furthest point back.
    let mut i_top = 0usize;
    for (i, p) in s.iter().enumerate() {
        if p.y > s[i_top].y {
            i_top = i;
        }
    }
    let b = s[i_top].y;
    if b < 0.04 {
        return Analysis::failed(SwingFault::NoBackswing);
    }
    // Impact: the first crossing of the start line after the top.
    let mut k = 0usize;
    for i in (i_top + 1)..s.len() {
        if s[i].y <= 0.0 {
            k = i;
            break;
        }
    }
    if k == 0 {
        return Analysis::failed(SwingFault::NoImpact);
    }
    let a = &s[k - 1];
    let c = &s[k];
    let f = if a.y - c.y > 0.0 { a.y / (a.y - c.y) } else { 0.0 };
    let t_imp = a.t + (c.t - a.t) * f;
    let x_imp = a.x + (c.x - a.x) * f;
    let lt = a.lt + (c.lt - a.lt) * f;
    let rt = a.rt + (c.rt - a.rt) * f;

    // Takeaway: the last time the club was within 5 % of the start before the top. With
    // the 1.5 % plateau below, a smooth (minimum-jerk) stroke reads its true ratio to
    // within about 2 %.
    let near = 0.05 * b;
    let mut t_start = s[0].t;
    for i in (0..i_top).rev() {
        if s[i].y <= near {
            // Interpolate the crossing of `near` between i and i + 1.
            let p = &s[i];
            let q = &s[i + 1];
            let g = if q.y - p.y > 0.0 { (near - p.y) / (q.y - p.y) } else { 0.0 };
            t_start = p.t + (q.t - p.t) * clamp(g, 0.0, 1.0);
            break;
        }
    }
    // Transition: the downswing starts when the club leaves the top (a pause at the top
    // belongs to the backswing).
    let hold = 0.015 * b;
    let mut t_top = s[i_top].t;
    for i in i_top..k {
        if s[i].y >= b - hold {
            t_top = s[i].t;
        }
    }
    let back_ms = (t_top - t_start).max(1.0);
    let down_ms = (t_imp - t_top).max(1.0);

    // Stroke velocity at the ball.
    let (vx, vy) = fit_velocity(&s, t_imp - 45.0, t_imp + 15.0, k);
    let speed = sqrt(vx * vx + vy * vy);
    let dir = if vy < 0.0 { deg(atan2(vx, -vy)) } else if vx >= 0.0 { 90.0 } else { -90.0 };

    // Peak speed on the way down, by the same fit, for deceleration.
    let mut peak = speed;
    let i_down = s.iter().position(|p| p.t >= t_top).unwrap_or(i_top);
    for j in i_down..k {
        let t = s[j].t;
        let (ux, uy) = fit_velocity(&s, t - 45.0, t + 15.0, j);
        let v = sqrt(ux * ux + uy * uy);
        if uy < 0.0 && v > peak {
            peak = v;
        }
    }
    let mut decel = if peak > 0.0 { clamp(1.0 - speed / peak, 0.0, 0.9) } else { 0.0 };
    // How far the stroke carried on past the ball in the window the launch waits for, and
    // how much of that window the samples cover.
    let mut follow = 0.0f64;
    let mut span = 0.0f64;
    for p in &s[k..] {
        if p.t > t_imp + FOLLOW_MS {
            break;
        }
        follow = follow.max(-p.y);
        span = span.max(p.t - t_imp);
    }
    // A thumb stick let go springs back to centre by itself and stops there: fast, but
    // nobody swung it. A real push carries on through centre at close to its speed at the
    // ball, so by the last sample it has gone a good part of speed × time past it (a 14 u/s
    // push is 0.4 past 30 ms later). The bar scales with that, because the browser polls a
    // pad at 60 Hz and the last sample can come as little as 13 ms after the ball: a slow
    // chip that is really pushed through can't have gone 0.1 by then. Slow strokes are
    // exempt: a released spring is never slow.
    let bar = clamp(0.35 * speed * span / 1000.0, 0.03, 0.1);
    if trace.device == Device::Gamepad && speed > 3.0 && follow < bar {
        decel = decel.max(0.5);
    }

    Analysis {
        fault: None,
        backswing: b,
        back_ms,
        down_ms,
        tempo: back_ms / down_ms,
        start_ms: t_start,
        top_ms: t_top,
        impact_ms: t_imp,
        speed,
        peak,
        decel,
        follow,
        dir_deg: clamp(dir, -60.0, 60.0),
        x_offset: x_imp,
        lt: clamp(lt, 0.0, 1.0),
        rt: clamp(rt, 0.0, 1.0),
    }
}

/// How the golfer sets up. Aims are in screen terms: degrees right of the target line.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Setup {
    pub club: ClubId,
    /// Body line (feet, hips, shoulders), degrees right of target.
    #[serde(default)]
    pub body_deg: f64,
    /// Clubface aim, degrees right of target.
    #[serde(default)]
    pub face_deg: f64,
    /// Ball position, notches from the club's standard (6 cm each; + toward the target).
    #[serde(default)]
    pub ball_pos: f64,
    /// Stance width, notches from the club's standard (−2 narrow … +2 wide).
    #[serde(default)]
    pub stance_width: f64,
    /// Stance open (+) or closed (−) to the body line, degrees.
    #[serde(default)]
    pub stance_open_deg: f64,
    /// Weight, −1 on the back foot … +1 on the front foot.
    #[serde(default)]
    pub weight: f64,
    /// Inches gripped down the club (0–3).
    #[serde(default)]
    pub grip_down_in: f64,
    #[serde(default)]
    pub left_handed: bool,
}

impl Setup {
    pub fn standard(club: ClubId) -> Setup {
        Setup {
            club,
            body_deg: 0.0,
            face_deg: 0.0,
            ball_pos: 0.0,
            stance_width: 0.0,
            stance_open_deg: 0.0,
            weight: 0.0,
            grip_down_in: 0.0,
            left_handed: false,
        }
    }
}

/// The golfer's body: what training and fitting change. Never the hands.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Body {
    /// Driver club speed of a full, committed swing, mph.
    pub driver_mph: f64,
    /// 0..1: experience of playing in contention. Shrinks the pressure wobble.
    #[serde(default)]
    pub composure: f64,
    /// 0..1: weeks of competition without a rest. Widens the same tempo wobble, on every
    /// swing, and never touches speed or accuracy (the ruleset's fatigue rule).
    #[serde(default)]
    pub fatigue: f64,
}

/// The ideal tempo ratio (Tour Tempo).
pub fn ideal_tempo(club: ClubId) -> f64 {
    if club == ClubId::Putter {
        2.0
    } else {
        3.0
    }
}

/// Strike moved across the face per pad unit the stroke crosses right of the ball, m
/// (crossing right of the start point reaches past the ball: a heel strike).
pub const STRIKE_PER_UNIT: f64 = 0.05;

/// Tempo dead zone in ln-ratio: inside it the face does not rotate.
pub const TEMPO_DEAD: f64 = 0.12;
/// Face rotation per unit of ln-tempo outside the dead zone, degrees.
pub const TEMPO_FACE_DEG: f64 = 12.0;
/// Full-pressure tempo wobble (1σ, ln-ratio) with no experience in contention.
/// The PRD leaves "how much" open; see the README. At 0.15 a nervous golfer's 1-in-3
/// swing moves its tempo by more than 15 %, which only matters to a tempo already near
/// the edge of the dead zone: small, felt on the closing holes, never a dice roll.
pub const PRESSURE_SIGMA: f64 = 0.15;
/// Composure removes up to this share of the wobble.
pub const COMPOSURE_CUT: f64 = 0.75;
/// Full fatigue adds this much wobble (as a share of full pressure) to every swing. Ours:
/// a tired golfer's tempo wanders about half as much as a nervous one's.
pub const FATIGUE_TEMPO: f64 = 0.5;

/// Where each part of the delivery came from: the readout and the coach read this.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Breakdown {
    pub speed_body_mph: f64,
    /// Share of the body's speed from the backswing length.
    pub power: f64,
    /// Share from the stroke speed.
    pub stroke: f64,
    pub stance_keep: f64,
    pub grip_keep: f64,
    /// Club speed kept through grass, turf or sand.
    pub ground_keep: f64,
    pub face_aim: f64,
    pub face_tempo: f64,
    pub face_triggers: f64,
    pub face_lie: f64,
    pub face_slope: f64,
    pub path_body: f64,
    pub path_stroke: f64,
    pub path_stance: f64,
    pub path_slope: f64,
    /// Pressure's push on ln-tempo.
    pub pressure_tempo: f64,
    /// Low point ahead of the ball, m.
    pub low_point_m: f64,
    /// Ground taken before the ball, m.
    pub fat_m: f64,
    pub thin: bool,
    pub strike_toe: f64,
    pub strike_high: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Delivered {
    pub delivery: Delivery,
    pub contact: Contact,
    pub parts: Breakdown,
}

/// Radius of the club head's arc: arms plus club (about 0.62 m of arm and shoulder, plus
/// the club at the angle it is swung).
pub fn arc_radius(club: ClubId) -> f64 {
    0.62 + 0.95 * spec(club).length_in * 0.0254
}

fn power_share(b: f64) -> f64 {
    if b <= 1.0 {
        0.25 + 0.75 * pow(b.max(0.0), 0.8)
    } else {
        1.0 + 0.12 * clamp(b - 1.0, 0.0, 0.25)
    }
}

fn stroke_share(q: f64) -> f64 {
    if q <= 1.0 {
        pow(q.max(0.0), 0.6)
    } else {
        1.0 + 0.04 * (1.0 - exp(-(q - 1.0) / 0.4))
    }
}

fn tempo_face(l: f64, dead: f64, per: f64, cap: f64) -> f64 {
    let m = (l.abs() - dead).max(0.0) * per;
    let v = if l < 0.0 { -m } else { m };
    clamp(v, -cap, cap)
}

/// The delivery a swing produces. `pressure` is 0..1 (0 on the range, 1 holding a lead
/// on the last hole); `seed` drives only the pressure wobble.
pub fn deliver(a: &Analysis, device: Device, setup: &Setup, body: &Body, lie: Lie, stance: &Stance, pressure: f64, seed: u64) -> Delivered {
    let club = setup.club;
    let cs = spec(club);
    let lh = setup.left_handed;
    let m = if lh { -1.0 } else { 1.0 };
    let le = effect(lie);
    let mut p = Breakdown::default();

    // Pressure: a seeded wobble on tempo, smaller with composure and a wider base. Fatigue
    // adds its own term. The pressure product keeps its original order and the fatigue term
    // is exactly 0.0 when rested, so older traces replay to the same bits.
    let stance_k = 1.0 - 0.06 * clamp(setup.stance_width, -2.0, 2.0);
    let sigma = PRESSURE_SIGMA * clamp(pressure, 0.0, 1.0) * (1.0 - COMPOSURE_CUT * clamp(body.composure, 0.0, 1.0)) * stance_k
        + PRESSURE_SIGMA * FATIGUE_TEMPO * clamp(body.fatigue, 0.0, 1.0) * stance_k;
    let wobble = if sigma > 0.0 { sigma * Rng::new(seed).normal() } else { 0.0 };
    p.pressure_tempo = wobble;
    let l = ln(a.tempo.max(0.05) / ideal_tempo(club)) + wobble;

    let trig = (a.rt - a.lt) * m;
    let theta = clamp(a.dir_deg, -40.0, 40.0);

    if cs.family == Family::Putter {
        let k = 0.8 * reference_speed(Device::Mouse) / reference_speed(device);
        let speed = clamp(k * a.speed, 0.05, 5.0);
        p.speed_body_mph = speed / MPH;
        p.power = 1.0;
        p.stroke = 1.0;
        p.stance_keep = 1.0;
        p.grip_keep = 1.0;
        p.ground_keep = 1.0;
        p.face_aim = m * setup.face_deg;
        p.face_tempo = tempo_face(l, 0.15, 2.0, 3.0);
        p.face_triggers = 1.5 * trig;
        p.face_slope = stance.face_shift_deg(4.0);
        p.path_body = m * setup.body_deg;
        p.path_stroke = clamp(0.3 * theta, -6.0, 6.0);
        p.strike_toe = clamp(-0.04 * a.x_offset, -0.03, 0.03);
        let face = p.face_aim + p.face_tempo + p.face_triggers + p.face_slope;
        let path = p.path_body + p.path_stroke;
        let dloft = clamp(4.0 + 1.0 * setup.ball_pos - 1.0 * setup.weight + 0.5 * stance.uphill_deg, 0.0, 9.0);
        let attack = 2.0 + 0.5 * setup.ball_pos + 0.7 * stance.uphill_deg;
        let delivery = Delivery { club, speed, path_deg: path, attack_deg: attack, face_deg: face, dloft_deg: dloft, strike_toe: p.strike_toe, strike_high: 0.0 };
        return Delivered { delivery, contact: Contact { mu: le.mu, speed_keep: 1.0 }, parts: p };
    }

    // Speed.
    let v_body = body.driver_mph * MPH * cs.tour_speed_mph / spec(ClubId::Driver).tour_speed_mph;
    p.speed_body_mph = v_body / MPH;
    p.power = power_share(a.backswing);
    let q = a.speed / (reference_speed(device) * p.power.max(0.3));
    p.stroke = stroke_share(q);
    let w = clamp(setup.stance_width, -2.0, 2.0);
    p.stance_keep = 1.0 - 0.02 * w * w;
    let g = clamp(setup.grip_down_in, 0.0, 3.0);
    p.grip_keep = 1.0 - 0.015 * g;
    let speed0 = v_body * p.power * p.stroke * p.stance_keep * p.grip_keep;

    // Low point, attack angle and dynamic loft. The golfer tilts with a slope (70 %); the
    // rest of the slope tilts the ground under the arc.
    let r = arc_radius(club) - 0.0254 * g;
    let lp0 = r * crate::math::sin(rad(-cs.tour_attack_deg));
    let decel_eff = (a.decel - 0.05).max(0.0);
    let lp = lp0 - 0.06 * clamp(setup.ball_pos, -3.0, 3.0) + 0.03 * clamp(setup.weight, -1.0, 1.0) - 0.15 * decel_eff;
    p.low_point_m = lp;
    let attack_lp = deg(-asin(clamp(lp / r, -0.5, 0.5)));
    let d_attack = attack_lp - cs.tour_attack_deg;
    let attack = attack_lp + 0.7 * stance.uphill_deg;
    let open_face = (m * setup.face_deg - m * setup.body_deg).max(0.0);
    let open_loft = if cs.family == Family::Wood { 0.2 } else { 0.35 };
    let dloft = clamp(cs.tour_dloft_deg + 0.6 * d_attack + 0.7 * stance.uphill_deg + open_loft * open_face, 2.0, 75.0);

    // Ground before the ball. A teed ball is swept; anything else meets the turf (or sand)
    // where the arc first goes below it.
    let teed = lie == Lie::Tee;
    let depth0 = lp0 * lp0 / (2.0 * r);
    let depth = depth0 + le.dig;
    let s = tan(rad(0.3 * stance.uphill_deg));
    let bq = lp + r * s;
    let disc = bq * bq - lp * lp + 2.0 * r * depth;
    let entry = if disc > 0.0 { bq - sqrt(disc) } else { lp };
    let mut fat = if teed { 0.0 } else { (-entry).max(0.0) };
    let mut ground_keep = 1.0;
    let mut thin_drop = 0.0;
    if fat > 0.0 {
        if le.skids && fat > 0.005 {
            // Firm ground: the sole bounces off it into the ball's equator.
            thin_drop = (0.004 + 0.12 * fat).min(0.015);
            ground_keep = 0.97;
            p.thin = true;
            fat = 0.0;
        } else {
            ground_keep = exp(-fat * 0.67 * depth / le.drag_area);
        }
    }
    p.fat_m = fat;
    p.ground_keep = ground_keep * le.speed_keep;
    let speed = speed0 * p.ground_keep;

    // Strike height: the arc's height at the ball against where it was set to be, plus a
    // perched ball riding up the face (a ball sitting down is mostly adapted to).
    let h_le = lp * lp / (2.0 * r) - depth;
    let h_le0 = 0.0;
    let perch = if le.perch > 0.0 { 0.7 * le.perch } else { 0.25 * le.perch };
    let mut high = perch - (h_le - h_le0) - thin_drop;
    if teed {
        high = -(lp * lp - lp0 * lp0) / (2.0 * r);
    }
    if !teed && h_le - h_le0 > 0.004 && fat == 0.0 {
        p.thin = true;
    }
    p.strike_high = clamp(high, -0.025, 0.025);
    p.strike_toe = clamp(-STRIKE_PER_UNIT * a.x_offset, -0.035, 0.035);

    // Face and path.
    p.face_aim = m * setup.face_deg;
    p.face_tempo = tempo_face(l, TEMPO_DEAD, TEMPO_FACE_DEG, 8.0);
    p.face_triggers = 4.0 * trig;
    p.face_lie = -le.face_close_deg;
    p.face_slope = stance.face_shift_deg(dloft) - 0.15 * stance.uphill_deg;
    p.path_body = m * setup.body_deg;
    p.path_stroke = clamp(0.45 * theta, -12.0, 12.0);
    p.path_stance = -0.5 * setup.stance_open_deg;
    p.path_slope = 0.3 * stance.above_feet_deg;
    let face = p.face_aim + p.face_tempo + p.face_triggers + p.face_lie + p.face_slope;
    let path = p.path_body + p.path_stroke + p.path_stance + p.path_slope;

    let mut mu = le.mu;
    if fat > 0.01 && !lie.is_sand() {
        mu = mu.min(0.22);
    }
    let delivery = Delivery {
        club,
        speed,
        path_deg: path,
        attack_deg: attack,
        face_deg: face,
        dloft_deg: dloft,
        strike_toe: p.strike_toe,
        strike_high: p.strike_high,
    };
    Delivered { delivery, contact: Contact { mu, speed_keep: 1.0 }, parts: p }
}

/// Minimum-jerk position fraction at normalised time τ (Flash & Hogan 1985): the
/// bell-shaped velocity profile of a practised human reaching movement.
fn min_jerk(tau: f64) -> f64 {
    let t = clamp(tau, 0.0, 1.0);
    t * t * t * (10.0 - 15.0 * t + 6.0 * t * t)
}

/// Builds a smooth, human-shaped stroke: used by tests, the tutorial's demo swing and the
/// keyboard input. Back along a line, a pause-free transition, then a minimum-jerk push
/// through the ball to a follow-through of `follow` (share of the backswing). `dir_deg`
/// is the push direction at the ball; the backswing is taken back along the same line so
/// the stroke returns through the start point, offset by `x_offset`. `jitter` adds tremor
/// (pad units, 1σ) from `seed`.
#[allow(clippy::too_many_arguments)]
pub fn synth_trace(device: Device, backswing: f64, back_ms: f64, down_ms: f64, dir_deg: f64, x_offset: f64, follow: f64, dt_ms: f64, jitter: f64, seed: u64) -> Trace {
    let mut rng = Rng::new(seed);
    let d = rad(dir_deg);
    let (sd, cd) = (crate::math::sin(d), crate::math::cos(d));
    let tn = sd / cd;
    let b = backswing;
    let x_top = -b * tn + x_offset;
    let reach = (b * (1.0 + follow)) / cd;
    // Time share of the push spent reaching the ball.
    let share = b / (b * (1.0 + follow));
    let (mut lo, mut hi) = (0.0, 1.0);
    for _ in 0..60 {
        let mid = 0.5 * (lo + hi);
        if min_jerk(mid) < share {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let push_ms = down_ms / (0.5 * (lo + hi));
    let lead = 40.0;
    let total = lead + back_ms + push_ms + 60.0;
    let mut samples = Vec::new();
    let mut t = 0.0;
    while t <= total + 1e-9 {
        let (x, y) = if t < lead {
            (0.0, 0.0)
        } else if t < lead + back_ms {
            let u = min_jerk((t - lead) / back_ms);
            (x_top * u, b * u)
        } else {
            let dist = reach * min_jerk((t - lead - back_ms) / push_ms);
            (x_top + dist * sd, b - dist * cd)
        };
        let jx = if jitter > 0.0 { jitter * rng.normal() } else { 0.0 };
        let jy = if jitter > 0.0 { jitter * rng.normal() } else { 0.0 };
        samples.push(Sample { t, x: x + jx, y: y + jy, lt: 0.0, rt: 0.0 });
        t += dt_ms;
    }
    Trace { device, samples }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::impact::impact;

    fn body() -> Body {
        Body { driver_mph: 113.0, composure: 0.0, fatigue: 0.0 }
    }

    fn launch_of(t: &Trace, setup: &Setup) -> (Analysis, Delivered, crate::impact::Launch) {
        let a = analyze(t, setup.left_handed);
        assert!(a.ok(), "{:?}", a.fault);
        let d = deliver(&a, t.device, setup, &body(), Lie::Fairway, &Stance::default(), 0.0, 1);
        let l = impact(&d.delivery, &d.contact);
        (a, d, l)
    }

    #[test]
    fn reads_tempo_speed_and_direction() {
        let t = synth_trace(Device::Mouse, 1.0, 900.0, 300.0, 0.0, 0.0, 0.6, 8.0, 0.0, 1);
        let a = analyze(&t, false);
        assert!(a.ok());
        assert!((a.tempo - 3.0).abs() < 0.25, "tempo {}", a.tempo);
        assert!(a.speed > 3.0 && a.speed < 8.0, "speed {}", a.speed);
        assert!(a.dir_deg.abs() < 1.0);
        assert!(a.decel < 0.05);
    }

    #[test]
    fn a_faster_stroke_swings_faster() {
        let s = Setup::standard(ClubId::Iron7);
        let slow = synth_trace(Device::Mouse, 1.0, 1260.0, 420.0, 0.0, 0.0, 0.6, 8.0, 0.0, 1);
        let fast = synth_trace(Device::Mouse, 1.0, 900.0, 300.0, 0.0, 0.0, 0.6, 8.0, 0.0, 1);
        let (_, ds, ls) = launch_of(&slow, &s);
        let (_, df, lf) = launch_of(&fast, &s);
        assert!(df.delivery.speed > ds.delivery.speed * 1.08);
        assert!(lf.ball_speed > ls.ball_speed);
    }

    #[test]
    fn short_backswing_is_a_shorter_shot() {
        let s = Setup::standard(ClubId::SandWedge);
        let full = synth_trace(Device::Mouse, 1.0, 900.0, 300.0, 0.0, 0.0, 0.6, 8.0, 0.0, 1);
        let half = synth_trace(Device::Mouse, 0.45, 660.0, 220.0, 0.0, 0.0, 0.6, 8.0, 0.0, 1);
        let (_, df, _) = launch_of(&full, &s);
        let (_, dh, _) = launch_of(&half, &s);
        assert!(dh.delivery.speed < 0.8 * df.delivery.speed);
    }

    #[test]
    fn slow_transition_opens_the_face_and_a_rushed_one_shuts_it() {
        let s = Setup::standard(ClubId::Iron7);
        let lingering = synth_trace(Device::Mouse, 1.0, 1350.0, 300.0, 0.0, 0.0, 0.6, 8.0, 0.0, 1);
        let rushed = synth_trace(Device::Mouse, 1.0, 450.0, 300.0, 0.0, 0.0, 0.6, 8.0, 0.0, 1);
        let (_, dl, ll) = launch_of(&lingering, &s);
        let (_, dr, lr) = launch_of(&rushed, &s);
        assert!(dl.delivery.face_deg > 2.0, "lingering face {}", dl.delivery.face_deg);
        assert!(dr.delivery.face_deg < -2.0, "rushed face {}", dr.delivery.face_deg);
        assert!(ll.direction_deg > 1.0 && lr.direction_deg < -1.0);
    }

    #[test]
    fn pushing_right_swings_the_path_right() {
        let s = Setup::standard(ClubId::Iron7);
        let t = synth_trace(Device::Mouse, 1.0, 900.0, 300.0, 12.0, 0.0, 0.6, 8.0, 0.0, 1);
        let (a, d, l) = launch_of(&t, &s);
        assert!(a.dir_deg > 5.0, "dir {}", a.dir_deg);
        assert!(d.delivery.path_deg > 2.0);
        // Square face, path right: face closed to path, so the ball draws (axis left).
        assert!(l.spin_axis_deg < -2.0, "axis {}", l.spin_axis_deg);
    }

    #[test]
    fn left_handers_mirror() {
        let mut s = Setup::standard(ClubId::Iron7);
        let t = synth_trace(Device::Mouse, 1.0, 900.0, 300.0, 12.0, 0.0, 0.6, 8.0, 0.0, 1);
        let (_, dr, _) = launch_of(&t, &s);
        s.left_handed = true;
        let (_, dl, _) = launch_of(&t, &s);
        assert!((dr.delivery.path_deg + dl.delivery.path_deg).abs() < 1e-9);
    }

    #[test]
    fn decelerating_into_the_ball_hits_it_fat() {
        let s = Setup::standard(ClubId::Iron7);
        let good = synth_trace(Device::Mouse, 1.0, 900.0, 300.0, 0.0, 0.0, 0.6, 8.0, 0.0, 1);
        let a = analyze(&good, false);
        let mut slow = a;
        slow.decel = 0.45;
        let dg = deliver(&a, Device::Mouse, &s, &body(), Lie::Fairway, &Stance::default(), 0.0, 1);
        let df = deliver(&slow, Device::Mouse, &s, &body(), Lie::Fairway, &Stance::default(), 0.0, 1);
        assert!(df.parts.fat_m > 0.03, "fat {}", df.parts.fat_m);
        assert!(df.delivery.speed < 0.9 * dg.delivery.speed);
        // On hardpan the same fault skids into a thin strike instead.
        let dt = deliver(&slow, Device::Mouse, &s, &body(), Lie::Hardpan, &Stance::default(), 0.0, 1);
        assert!(dt.parts.thin && dt.delivery.strike_high < -0.004);
    }

    #[test]
    fn ball_forward_raises_attack_and_loft() {
        let t = synth_trace(Device::Mouse, 1.0, 900.0, 300.0, 0.0, 0.0, 0.6, 8.0, 0.0, 1);
        let mut s = Setup::standard(ClubId::Driver);
        let (_, d0, l0) = launch_of(&t, &s);
        s.ball_pos = 1.0;
        let (_, d1, l1) = launch_of(&t, &s);
        assert!(d1.delivery.attack_deg > d0.delivery.attack_deg + 1.5);
        assert!(d1.delivery.dloft_deg > d0.delivery.dloft_deg);
        assert!(l1.launch_deg > l0.launch_deg);
    }

    #[test]
    fn a_smooth_tempo_is_repeatable() {
        // Twenty strokes by the same hands: ±4 % timing, sub-pixel tremor.
        let s = Setup::standard(ClubId::Iron7);
        let mut speeds = Vec::new();
        let mut faces = Vec::new();
        let mut rng = Rng::new(99);
        for i in 0..20 {
            let back = 900.0 * (1.0 + 0.04 * rng.normal());
            let down = 300.0 * (1.0 + 0.04 * rng.normal());
            let t = synth_trace(Device::Mouse, 1.0, back, down, 2.0 * rng.normal(), 0.01 * rng.normal(), 0.6, 8.0, 0.0015, 100 + i);
            let (_, d, _) = launch_of(&t, &s);
            speeds.push(d.delivery.speed);
            faces.push(d.delivery.face_deg);
        }
        let mean = speeds.iter().sum::<f64>() / 20.0;
        let spread = speeds.iter().map(|v| (v - mean).abs()).fold(0.0, f64::max) / mean;
        assert!(spread < 0.06, "speed spread {spread}");
        let worst_face = faces.iter().map(|f| f.abs()).fold(0.0, f64::max);
        assert!(worst_face < 1.0, "face {worst_face}");
    }

    #[test]
    fn pressure_wobbles_tempo_and_composure_calms_it() {
        let a = analyze(&synth_trace(Device::Mouse, 1.0, 900.0, 300.0, 0.0, 0.0, 0.6, 8.0, 0.0, 1), false);
        let s = Setup::standard(ClubId::Iron7);
        let mut sd_raw = 0.0;
        let mut sd_calm = 0.0;
        for seed in 0..200u64 {
            let nervy = deliver(&a, Device::Mouse, &s, &Body { driver_mph: 113.0, composure: 0.0, fatigue: 0.0 }, Lie::Fairway, &Stance::default(), 1.0, seed);
            let calm = deliver(&a, Device::Mouse, &s, &Body { driver_mph: 113.0, composure: 1.0, fatigue: 0.0 }, Lie::Fairway, &Stance::default(), 1.0, seed);
            sd_raw += nervy.parts.pressure_tempo * nervy.parts.pressure_tempo;
            sd_calm += calm.parts.pressure_tempo * calm.parts.pressure_tempo;
        }
        let r = sqrt(sd_raw / 200.0);
        let c = sqrt(sd_calm / 200.0);
        assert!((r - PRESSURE_SIGMA).abs() < 0.03, "{r}");
        assert!(c < 0.4 * r);
        let still = deliver(&a, Device::Mouse, &s, &body(), Lie::Fairway, &Stance::default(), 0.0, 5);
        assert_eq!(still.parts.pressure_tempo, 0.0);
    }

    #[test]
    fn fatigue_wobbles_tempo_with_no_pressure_at_all() {
        let a = analyze(&synth_trace(Device::Mouse, 1.0, 900.0, 300.0, 0.0, 0.0, 0.6, 8.0, 0.0, 1), false);
        let s = Setup::standard(ClubId::Iron7);
        let tired = Body { driver_mph: 113.0, composure: 1.0, fatigue: 1.0 };
        let sd = sqrt((0..200u64).map(|seed| crate::math::sq(deliver(&a, Device::Mouse, &s, &tired, Lie::Fairway, &Stance::default(), 0.0, seed).parts.pressure_tempo)).sum::<f64>() / 200.0);
        assert!((sd - PRESSURE_SIGMA * FATIGUE_TEMPO).abs() < 0.015, "{sd}");
        let fresh = deliver(&a, Device::Mouse, &s, &body(), Lie::Fairway, &Stance::default(), 0.0, 5);
        assert_eq!(fresh.parts.pressure_tempo, 0.0);
    }
}
