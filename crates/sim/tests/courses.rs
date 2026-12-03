//! Every authored hole is playable.
//!
//! The quick check runs with every `npm test`: each tee sits on a tee, each of the four pins
//! on the green, each driving target on the fairway, and all of them in bounds and dry.
//!
//! The full check has the bot play each course's round from the back and the medal tees in
//! a breeze, and every hole must finish inside a sane score. A green in a pit, a fairway
//! running into the sea or bounds that swallow the landing area shows up there as a blow-up
//! score. It takes a few minutes, so it runs on demand after any course edit:
//! `npm run test:courses`.

use magnus_sim::atmos::Weather;
use magnus_sim::bot;
use magnus_sim::course::{Course, CourseSpec, Surface};
use magnus_sim::round::{replay, Conditions};
use magnus_sim::swing::Device;
use magnus_sim::weekly::EVENT_PLAYER;
use magnus_sim::wind::Wind;

fn courses() -> Vec<CourseSpec> {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/courses");
    let mut out: Vec<CourseSpec> = std::fs::read_dir(dir)
        .unwrap()
        .filter_map(|e| {
            let p = e.ok()?.path();
            (p.extension()? == "json").then(|| serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap())
        })
        .collect();
    out.sort_by(|a: &CourseSpec, b| a.id.cmp(&b.id));
    out
}

#[test]
fn every_tee_pin_and_target_sits_where_it_should() {
    for spec in courses() {
        let course = Course::new(spec.clone());
        for h in &spec.holes {
            let hole = course.hole(h.number).unwrap();
            let at = |what: &str, p: [f64; 2], want: Surface| {
                assert!(hole.in_bounds(p), "{} hole {}: the {what} at {p:?} is out of bounds", spec.id, h.number);
                assert!(hole.water_at(p).is_none(), "{} hole {}: the {what} at {p:?} is in water", spec.id, h.number);
                let s = hole.surface(p);
                assert_eq!(s, want, "{} hole {}: the {what} at {p:?} is on {s:?}", spec.id, h.number);
            };
            for t in &h.tees {
                at(&format!("{} tee", t.name), t.c, Surface::Tee);
            }
            for day in 0..4 {
                at(&format!("day {} pin", day + 1), hole.pin(day), Surface::Green);
            }
            if let Some(aim) = h.aim {
                at("driving target", aim, Surface::Fairway);
            }
        }
    }
}

#[test]
#[ignore = "a few minutes; run with npm run test:courses after editing a course"]
fn every_hole_on_every_course_plays_out() {
    let all = courses();
    assert!(!all.is_empty());
    for spec in all {
        let course = Course::new(spec.clone());
        let holes: Vec<u32> = spec.holes.iter().map(|h| h.number).collect();
        for (tee, seed) in [("back", 3u64), ("medal", 11)] {
            let cond = Conditions {
                weather: Weather { temp_c: 15.0, altitude_m: spec.altitude_m, humidity: 0.6 },
                wind: Wind { speed10: 5.5, toward: 1.1, gustiness: 0.3, seed },
                firm: spec.firmness,
                stimp: spec.stimp_ft,
                day: 0,
            };
            let t = bot::play_round(&course, &holes, Some(tee), cond, EVENT_PLAYER, seed, Device::Mouse, seed + 1);
            let r = replay(&course, &t);
            assert!(r.complete, "{} from the {tee}: the round did not finish", spec.id);
            for (i, n) in r.card.holes.iter().enumerate() {
                let (par, score) = (r.card.pars[i], r.card.scores[i]);
                assert!(score <= par + 3, "{} hole {n} from the {tee}: {score} on a par {par}", spec.id);
            }
            let total: u32 = r.card.scores.iter().sum();
            let par: u32 = r.card.pars.iter().sum();
            println!("{} {tee}: {total} (par {par}) {:?}", spec.id, r.card.scores);
        }
    }
}
