//! Records one real weekly round for the /api/verify tests: the bot plays week 2026-W10's
//! setup on the courses in rotation with a mouse-style swing trace, and the round is
//! written with the card and fingerprint the replay gives.
//!
//! cargo run --release -p magnus-sim --example weekly_fixture
//! Rerun whenever a course in rotation or the sim changes, or the fixture stops verifying.

use magnus_sim::api::fingerprint;
use magnus_sim::bot;
use magnus_sim::course::{Course, CourseSpec};
use magnus_sim::round::replay;
use magnus_sim::swing::Device;
use magnus_sim::weekly::{days_from_civil, setup};
use serde_json::json;

fn main() {
    let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../..");
    let specs: Vec<CourseSpec> = ["gannet-head", "ling-common", "caliche-wash"]
        .iter()
        .map(|id| serde_json::from_str(&std::fs::read_to_string(format!("{root}/data/courses/{id}.json")).unwrap()).unwrap())
        .collect();
    let refs: Vec<&CourseSpec> = specs.iter().collect();
    let days = days_from_civil(2026, 3, 4);
    let w = setup(days, &refs);
    let spec = specs.iter().find(|c| c.id == w.course).unwrap();
    let course = Course::new(spec.clone());
    let t = bot::play_round(&course, &w.holes, Some(&w.tee), w.conditions, w.player, w.seed, Device::Mouse, 77);
    let r = replay(&course, &t);
    assert!(r.complete, "the bot finished every hole");
    let out = json!({
        "week": w.week,
        "date": "2026-03-04T12:00:00Z",
        "trace": t,
        "claimed": r.card.scores,
        "fingerprint": fingerprint(&r.bits),
    });
    let path = format!("{root}/tests/fixtures/weekly-round.json");
    std::fs::write(&path, serde_json::to_string(&out).unwrap()).unwrap();
    println!("{} {:?} total {} -> {}", w.week, w.holes, r.card.total(), path);
}
