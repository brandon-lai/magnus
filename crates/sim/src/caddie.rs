//! The caddie: rules and the sim, never a model. For each club in the bag it flies the
//! golfer's stock full swing, from this lie, in today's air and today's mean wind, to the
//! height of the target, and compares that with the same swing in still air on the flat.
//! "Plays like" is the still-air distance that would carry the same as today's shot.

use crate::aero::Aero;
use crate::atmos::Air;
use crate::clubs::{spec, ClubId, Family, STANDARD_BAG};
use crate::course::{Hole, P2};
use crate::flight::{Body as Ball3, FlightModel, DT};
use crate::impact::impact_with;
use crate::lie::{Lie, Stance};
use crate::math::{cos, hypot2, sin, V3};
use crate::round::{aim_vec, heading, tee_height, Conditions, Player};
use crate::shot::to_world;
use crate::swing::{deliver, ideal_tempo, reference_speed, Analysis, Device, Setup};
use crate::wind::Wind;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct ClubRead {
    pub club: ClubId,
    /// Stock carry in still air on the flat, m.
    pub still_m: f64,
    /// Stock carry today, to the target's height, along the line; None if it cannot get up
    /// there.
    pub today_m: Option<f64>,
    /// Sideways drift of that carry from the wind alone, m (+ right of the line).
    pub drift_m: f64,
    /// What the stance alone does to the same carry in calm air, m (+ right): the calm finish
    /// from this slope minus the calm finish from level ground with the same club, lie and
    /// swing. Kept apart from `drift_m` so the wind is never blamed for the slope, and apart
    /// from the lie so the slope is never blamed for the grass.
    pub curve_m: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Read {
    pub distance_m: f64,
    /// Target height above the ball, m.
    pub elevation_m: f64,
    /// Mean wind at 10 m, m/s.
    pub wind_ms: f64,
    /// Wind component against the shot (+ into the face), m/s.
    pub head_ms: f64,
    /// Wind component across the shot (+ blowing left to right), m/s.
    pub cross_ms: f64,
    pub plays_like_m: f64,
    pub clubs: Vec<ClubRead>,
    pub suggest: ClubId,
    pub lie: Lie,
    pub stance: Stance,
    /// The caddie's line, in words.
    pub line: String,
}

/// A stock full swing: full length, the club's ideal tempo, straight, centred, committed.
pub fn stock_analysis(club: ClubId) -> Analysis {
    let speed = reference_speed(Device::Mouse);
    let down = 260.0;
    Analysis {
        fault: None,
        backswing: 1.0,
        back_ms: down * ideal_tempo(club),
        down_ms: down,
        tempo: ideal_tempo(club),
        start_ms: 0.0,
        top_ms: down * ideal_tempo(club),
        impact_ms: down * (1.0 + ideal_tempo(club)),
        speed,
        peak: speed,
        decel: 0.0,
        follow: 0.6,
        dir_deg: 0.0,
        x_offset: 0.0,
        lt: 0.0,
        rt: 0.0,
    }
}

/// Fly a launch until it comes down through height `h` above the start; returns the carry
/// along `aim` and the drift across it.
fn fly_to(model: &FlightModel, wind: &Wind, start: Ball3, aim: f64, h: f64) -> Option<(f64, f64)> {
    let w = *wind;
    let air = |_t: f64, p: V3| w.at(0.0, p.y.max(0.0) + 0.1);
    let mut b = start;
    let mut t = 0.0;
    let mut n: u32 = 0;
    let mut apex = 0.0f64;
    loop {
        let nb = model.step(&b, t, DT, &air);
        n += 1;
        t = n as f64 * DT;
        apex = apex.max(nb.p.y);
        if nb.v.y < 0.0 && nb.p.y < h {
            if apex < h {
                return None;
            }
            let f = (b.p.y - h) / (b.p.y - nb.p.y);
            let p = b.p + (nb.p - b.p) * f;
            let along = p.x * cos(aim) + p.z * sin(aim);
            let across = -p.x * sin(aim) + p.z * cos(aim);
            return Some((along, across));
        }
        if n > 30_000 {
            return None;
        }
        b = nb;
    }
}

/// Learn's path trail: where a stock full swing with this setup goes today.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Trail {
    /// [x, y, z] of the ball's centre every 50 ms, in the air and then on the ground to rest.
    pub points: Vec<[f64; 3]>,
    /// Index in `points` of the first landing (the last point if it never landed).
    pub land: usize,
}

/// The flight and run of a stock full swing (`stock_analysis`) with `setup`, from the ball's
/// lie and stance, in today's air and mean wind: the same delivery, impact and `ShotSim` a
/// real swing goes through, so the setup's effects show exactly (open the face and the trail
/// curves right). Information only, never physics.
#[allow(clippy::too_many_arguments)]
pub fn trail(hole: &Hole, cond: &Conditions, player: &Player, ball: P2, lie: Lie, setup: &Setup, aim: f64) -> Trail {
    let lh = player.left_handed;
    let mut setup = *setup;
    setup.left_handed = lh;
    let teed = lie == Lie::Tee;
    let grad = if teed { [0.0, 0.0] } else { hole.grad(ball[0], ball[1]) };
    let stance = Stance::from_grad(grad, aim_vec(aim), lh);
    let mut body = player.body;
    body.fatigue = 0.0;
    let a = stock_analysis(setup.club);
    let d = deliver(&a, Device::Mouse, &setup, &body, lie, &stance, 0.0, 0);
    let club = player.kit.club(setup.club, body.driver_mph);
    let mut l = impact_with(&club, &d.delivery, &d.contact);
    if lh {
        l = l.mirrored();
    }
    let (v, w) = to_world(&l, aim);
    let th = if teed { tee_height(setup.club) } else { 0.0 };
    let start = crate::shot::ball_centre(hole, ball, lie, th);
    let mut e = crate::round::env(hole, cond, 0.0);
    e.wind.gustiness = 0.0;
    let mut sim = crate::shot::ShotSim::new(hole, e, start, v, w, aim, 0);
    let r = sim.run();
    let land_t = r.events.iter().find(|e| e.kind == crate::shot::EventKind::Land).map(|e| e.t);
    let mut points = Vec::with_capacity(r.samples.len() / 5 + 2);
    let mut land = None;
    for (i, s) in r.samples.iter().enumerate() {
        if let (None, Some(t)) = (land, land_t) {
            if s[0] >= t {
                land = Some(points.len());
                points.push([s[1], s[2], s[3]]);
                continue;
            }
        }
        if i % 5 == 0 || i + 1 == r.samples.len() {
            points.push([s[1], s[2], s[3]]);
        }
    }
    let n = points.len();
    Trail { points, land: land.unwrap_or(n.saturating_sub(1)) }
}

/// Read a shot from `ball` to `target`.
pub fn read(hole: &Hole, cond: &Conditions, player: &Player, ball: P2, lie: Lie, target: P2, bag: &[ClubId]) -> Read {
    let aim = heading(ball, target);
    let distance = hypot2(target[0] - ball[0], target[1] - ball[1]);
    let elevation = hole.height(target[0], target[1]) - hole.height(ball[0], ball[1]);
    let grad = if lie == Lie::Tee { [0.0, 0.0] } else { hole.grad(ball[0], ball[1]) };
    let stance = Stance::from_grad(grad, aim_vec(aim), player.left_handed);
    let still = FlightModel::new(Aero::TOUR_BALL, Air::from_weather(&crate::atmos::Weather::default()));
    let today = FlightModel::new(Aero::TOUR_BALL, Air::from_weather(&cond.weather));
    let mean = Wind { gustiness: 0.0, ..cond.wind };
    let bag: Vec<ClubId> = if bag.is_empty() { STANDARD_BAG.to_vec() } else { bag.to_vec() };
    let mut clubs = Vec::new();
    for &c in &bag {
        if spec(c).family == Family::Putter {
            continue;
        }
        // Nobody hits driver off the deck on the caddie's advice.
        if c == ClubId::Driver && lie != Lie::Tee {
            continue;
        }
        let a = stock_analysis(c);
        let setup = Setup::standard(c);
        let d = deliver(&a, Device::Mouse, &setup, &player.body, lie, &stance, 0.0, 0);
        let club = player.kit.club(c, player.body.driver_mph);
        let mut l = impact_with(&club, &d.delivery, &d.contact);
        if player.left_handed {
            l = l.mirrored();
        }
        let (v, w) = to_world(&l, aim);
        let th = if lie == Lie::Tee { tee_height(c) } else { 0.0 };
        let start = Ball3 { p: V3::new(0.0, th, 0.0), v, w };
        let still_m = fly_to(&still, &Wind::CALM, start, aim, 0.0).map(|x| x.0).unwrap_or(0.0);
        let t = fly_to(&today, &mean, start, aim, elevation);
        let calm = fly_to(&today, &Wind::CALM, start, aim, elevation);
        // The slope's own curve: this stance against level ground, with the same club, lie and
        // swing. A calm flight alone also carries the lie's curve (grass shutting the face), and
        // that isn't the stance's to claim.
        let curve_m = if stance == Stance::default() {
            0.0
        } else {
            let f = deliver(&a, Device::Mouse, &setup, &player.body, lie, &Stance::default(), 0.0, 0);
            let mut lf = impact_with(&club, &f.delivery, &f.contact);
            if player.left_handed {
                lf = lf.mirrored();
            }
            let (vf, wf) = to_world(&lf, aim);
            let level = fly_to(&today, &Wind::CALM, Ball3 { p: V3::new(0.0, th, 0.0), v: vf, w: wf }, aim, elevation);
            match (calm, level) {
                (Some(c), Some(l)) => c.1 - l.1,
                _ => 0.0,
            }
        };
        let drift_m = match (t, calm) {
            (Some(w), Some(c)) => w.1 - c.1,
            _ => 0.0,
        };
        clubs.push(ClubRead { club: c, still_m, today_m: t.map(|x| x.0), drift_m, curve_m });
    }
    // The club whose carry today is nearest the distance, preferring one that gets there.
    let mut best = clubs.first().map(|c| c.club).unwrap_or(ClubId::Iron7);
    let mut err = f64::MAX;
    for c in &clubs {
        if let Some(t) = c.today_m {
            let e = if t >= distance { t - distance } else { 1.5 * (distance - t) };
            if e < err {
                err = e;
                best = c.club;
            }
        }
    }
    let pick = clubs.iter().find(|c| c.club == best).copied();
    let plays_like = match pick {
        Some(ClubRead { still_m, today_m: Some(t), .. }) if t > 1.0 => distance * still_m / t,
        _ => distance,
    };
    let wt = cond.wind.toward;
    let head = -mean.speed10 * cos(wt - aim);
    let cross = mean.speed10 * sin(wt - aim);
    let (drift, curve) = pick.map(|p| (p.drift_m, p.curve_m)).unwrap_or((0.0, 0.0));
    let line = caddie_line(distance, plays_like, head, cross, best, lie, &stance, drift, curve);
    Read { distance_m: distance, elevation_m: elevation, wind_ms: mean.speed10, head_ms: head, cross_ms: cross, plays_like_m: plays_like, clubs, suggest: best, lie, stance, line }
}

#[allow(clippy::too_many_arguments)]
fn caddie_line(d: f64, plays: f64, head: f64, cross: f64, club: ClubId, lie: Lie, st: &Stance, drift: f64, curve: f64) -> String {
    let yd = |m: f64| (m / crate::calibration::YD).round() as i64;
    let mut s = format!("{} to the pin", yd(d));
    let diff = yd(plays) - yd(d);
    if diff.abs() >= 2 {
        s.push_str(&format!(", plays {}", yd(plays)));
    }
    let wind = if head > 1.0 {
        "into the wind"
    } else if head < -1.0 {
        "downwind"
    } else {
        ""
    };
    if !wind.is_empty() {
        s.push_str(&format!(", {wind}"));
    }
    if drift.abs() > 3.0 {
        let side = if drift > 0.0 { "right" } else { "left" };
        let push = if cross > 0.0 { "left to right" } else { "right to left" };
        s.push_str(&format!(". Wind {push}: it'll move about {} yards {side}", yd(drift.abs())));
    }
    s.push_str(&format!(". {}.", spec(club).name));
    match lie {
        Lie::Rough | Lie::RoughDown | Lie::DeepRough => s.push_str(" Grass behind it: less spin, it'll come out hot and run."),
        Lie::Fluffy => s.push_str(" Sitting up: don't go under it."),
        Lie::FriedEgg | Lie::BunkerBuried => s.push_str(" Plugged: steep, and it'll come out with no spin."),
        Lie::Hardpan => s.push_str(" Hardpan: pick it clean."),
        Lie::Divot => s.push_str(" In a divot: ball back, hit down."),
        _ => {}
    }
    let stance = st.label();
    if stance != "flat" {
        if curve.abs() > 3.0 {
            let side = if curve > 0.0 { "right" } else { "left" };
            s.push_str(&format!(" Stance: {stance}, so it'll finish about {} yards {side}.", yd(curve.abs())));
        } else {
            s.push_str(&format!(" Stance: {stance}."));
        }
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::course::HoleSpec;
    use crate::round::Kit;
    use crate::swing::Body;

    fn flat() -> Hole {
        let spec: HoleSpec = serde_json::from_str(
            r#"{"number": 1, "par": 4, "tees": [{"c": [0, 0], "elev": 0}],
                "green": {"c": [380, 0], "rx": 16, "rz": 13, "elev": 0},
                "pins": [[0, 0], [0, 0], [0, 0], [0, 0]],
                "fairways": [{"spine": [[30, 0], [330, 0]], "width": [34, 30]}],
                "base": {"elev": 0},
                "bounds": [[-60, -120], [460, -120], [460, 120], [-60, 120]]}"#,
        )
        .unwrap();
        Hole::new(&spec, crate::course::Surface::DeepRough, 1)
    }

    fn cond(speed: f64, toward: f64) -> Conditions {
        Conditions { weather: Default::default(), wind: Wind { speed10: speed, toward, gustiness: 0.3, seed: 1 }, firm: 0.4, stimp: 11.0, day: 0 }
    }

    #[test]
    fn into_the_wind_plays_longer_and_downwind_shorter() {
        let h = flat();
        let p = Player { body: Body { driver_mph: 105.0, composure: 0.5, fatigue: 0.0 }, kit: Kit::FITTED, left_handed: false };
        let calm = read(&h, &cond(0.0, 0.0), &p, [230.0, 0.0], Lie::Fairway, [380.0, 0.0], &[]);
        assert!((calm.plays_like_m - calm.distance_m).abs() < 3.0, "{calm:?}");
        // Shot goes +x; wind blowing toward −x is into the face.
        let into = read(&h, &cond(7.0, core::f64::consts::PI), &p, [230.0, 0.0], Lie::Fairway, [380.0, 0.0], &[]);
        let down = read(&h, &cond(7.0, 0.0), &p, [230.0, 0.0], Lie::Fairway, [380.0, 0.0], &[]);
        for c in &into.clubs {
            let k = calm.clubs.iter().find(|x| x.club == c.club).unwrap();
            let d = down.clubs.iter().find(|x| x.club == c.club).unwrap();
            eprintln!("{:?} still {:.1} calm-today {:?} into-today {:?} down {:?}", c.club, c.still_m, k.today_m, c.today_m, d.today_m);
        }
        eprintln!("suggest calm {:?} into {:?} down {:?} {}", calm.suggest, into.suggest, down.suggest, down.plays_like_m);
        assert!(into.head_ms > 6.0 && into.plays_like_m > calm.plays_like_m + 8.0, "{} {}", into.plays_like_m, calm.plays_like_m);
        assert!(down.plays_like_m < calm.plays_like_m - 4.0, "{} {}", down.plays_like_m, calm.plays_like_m);
        assert!(spec(into.suggest).loft_deg < spec(calm.suggest).loft_deg, "more club into the wind");
        assert!(into.line.contains("into the wind"), "{}", into.line);
    }

    #[test]
    fn a_side_slope_curve_is_not_blamed_on_the_wind() {
        // The ground falls toward +z, the right of a shot going +x: for a right-hander the
        // ball sits below the feet, which sends a stock swing right.
        let h = sloped(-0.25);
        let p = Player { body: Body { driver_mph: 105.0, composure: 0.5, fatigue: 0.0 }, kit: Kit::FITTED, left_handed: false };
        let calm = read(&h, &cond(0.0, 0.0), &p, [230.0, 0.0], Lie::Fairway, [380.0, 0.0], &[]);
        assert!(calm.stance.label().contains("below feet"), "{:?}", calm.stance);
        for c in &calm.clubs {
            assert!(c.drift_m.abs() < 1e-9, "{:?}: calm air, but drift {}", c.club, c.drift_m);
        }
        let pick = calm.clubs.iter().find(|c| c.club == calm.suggest).unwrap();
        assert!(pick.curve_m > 3.0, "below the feet goes right: {}", pick.curve_m);
        assert!(!calm.line.contains("Wind"), "{}", calm.line);
        assert!(calm.line.contains("yards right."), "{}", calm.line);
        // A wind toward −z blows right to left; the read must send the ball left even though
        // the slope still finishes it right of the line overall.
        let windy = read(&h, &cond(8.0, -core::f64::consts::FRAC_PI_2), &p, [230.0, 0.0], Lie::Fairway, [380.0, 0.0], &[]);
        let pick = windy.clubs.iter().find(|c| c.club == windy.suggest).unwrap();
        assert!(pick.drift_m < -3.0, "{}", pick.drift_m);
        assert!(windy.line.contains("right to left: it'll move about") && windy.line.contains("yards left."), "{}", windy.line);
    }

    #[test]
    fn the_trail_follows_the_setup() {
        // Learn's path trail is the stock swing with this setup. `face_deg` is degrees right
        // of target in the world, so a face aimed right curves the ball right whichever hand
        // swings (open for a right-hander, shut for a left-hander); a left-hander opens it by
        // aiming it left, and that curves left. A square face on a calm, level hole stays on
        // the line.
        let h = flat();
        let calm = cond(0.0, 0.0);
        let rh = Player { body: Body { driver_mph: 105.0, composure: 0.5, fatigue: 0.0 }, kit: Kit::FITTED, left_handed: false };
        let lh = Player { left_handed: true, ..rh };
        let square = Setup::standard(ClubId::Iron7);
        let open = Setup { face_deg: 4.0, ..square };
        let end = |t: &Trail| *t.points.last().unwrap();
        let s = trail(&h, &calm, &rh, [230.0, 0.0], Lie::Fairway, &square, 0.0);
        let o = trail(&h, &calm, &rh, [230.0, 0.0], Lie::Fairway, &open, 0.0);
        let rl = trail(&h, &calm, &lh, [230.0, 0.0], Lie::Fairway, &open, 0.0);
        let ol = trail(&h, &calm, &lh, [230.0, 0.0], Lie::Fairway, &Setup { face_deg: -4.0, ..square }, 0.0);
        assert!(end(&s)[2].abs() < 1.0, "square stays on the line: {:?}", end(&s));
        assert!(end(&o)[2] > 4.0, "a right-hander's open face goes right: {:?}", end(&o));
        assert!(end(&rl)[2] > 4.0, "a face aimed right goes right for a left-hander too: {:?}", end(&rl));
        assert!(end(&ol)[2] < -4.0, "a left-hander's open face goes left: {:?}", end(&ol));
        let land = s.points[s.land];
        assert!(land[0] - 230.0 > 130.0 && land[0] < end(&s)[0], "lands, then runs on: {land:?} {:?}", end(&s));
        assert!(s.points[..s.land].iter().any(|p| p[1] > 15.0), "flies");
    }

    /// Level along the line (+x), falling toward +z by `tz` per metre.
    fn sloped(tz: f64) -> Hole {
        let spec: HoleSpec = serde_json::from_str(&format!(
            r#"{{"number": 1, "par": 4, "tees": [{{"c": [0, 0], "elev": 0}}],
                "green": {{"c": [380, 0], "rx": 16, "rz": 13, "elev": 0}},
                "pins": [[0, 0], [0, 0], [0, 0], [0, 0]],
                "fairways": [{{"spine": [[30, 0], [330, 0]], "width": [34, 30]}}],
                "base": {{"elev": 0, "tilt": [0, {tz}]}},
                "bounds": [[-60, -120], [460, -120], [460, 120], [-60, 120]]}}"#
        ))
        .unwrap();
        Hole::new(&spec, crate::course::Surface::DeepRough, 1)
    }

    #[test]
    fn the_slope_is_not_blamed_for_the_grass() {
        // Ball 2° below the feet. Whatever the grass does to the face (the rough shuts it, and
        // a 3-wood from there finishes well left even on level ground), the slope's own share
        // goes right, and the read never says the stance sends it left.
        let h = sloped(-0.035);
        let p = Player { body: Body { driver_mph: 105.0, composure: 0.5, fatigue: 0.0 }, kit: Kit::FITTED, left_handed: false };
        for lie in [Lie::Rough, Lie::DeepRough, Lie::Fairway] {
            let r = read(&h, &cond(0.0, 0.0), &p, [230.0, 0.0], lie, [380.0, 0.0], &[]);
            assert!(r.stance.label().contains("below feet 2"), "{:?}", r.stance);
            for c in &r.clubs {
                assert!(c.curve_m > 0.0, "{lie:?} {:?}: stance curve {}", c.club, c.curve_m);
            }
            assert!(!r.line.contains("yards left"), "{}", r.line);
        }
    }
}
