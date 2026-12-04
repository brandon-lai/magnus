//! The sim's JSON door, driven the way the browser worker and the server verifier drive it.

use magnus_sim::api::Engine;
use magnus_sim::atmos::Weather;
use magnus_sim::bot;
use magnus_sim::course::{Course, CourseSpec};
use magnus_sim::round::{replay, Conditions, RoundTrace};
use magnus_sim::swing::Device;
use magnus_sim::weekly::{days_from_civil, setup, EVENT_PLAYER};
use magnus_sim::wind::Wind;
use serde_json::{json, Value};

/// Nine short holes: enough for a weekly event, quick enough for a test.
fn fixture() -> CourseSpec {
    let mut holes = Vec::new();
    for n in 1..=9u32 {
        let par = if n % 3 == 0 { 3 } else { 4 };
        let len = if par == 3 { 150.0 } else { 300.0 + 6.0 * n as f64 };
        let tilt = [0.8 * ((n % 4) as f64 - 1.5), 0.6 * ((n % 3) as f64 - 1.0)];
        holes.push(json!({
            "number": n, "par": par, "name": format!("Test {n}"),
            "tees": [{"c": [0, 0], "elev": 0, "name": "back"}, {"c": [15, 0], "elev": 0, "name": "medal"}],
            "green": {"c": [len, 0], "rx": 15, "rz": 13, "elev": 0.4, "tilt": tilt, "bank": 6,
                      "features": [{"k": "bump", "p": [4, -3], "r": 5, "h": 0.25}]},
            "pins": [[0, 0], [4, 3], [-5, -2], [3, -4]],
            "fairways": if par == 3 { json!([]) } else { json!([{"spine": [[40, 0], [len - 25.0, 0]], "width": [32, 28]}]) },
            "bunkers": [{"shape": {"t": "blob", "c": [len - 10.0, 17], "rx": 6, "rz": 4}, "depth": 0.8}],
            "base": {"elev": 0},
            "bounds": [[-60, -110], [len + 90.0, -110], [len + 90.0, 110], [-60, 110]],
            "rough": 14
        }));
    }
    serde_json::from_value(json!({
        "id": "fixture", "name": "Fixture Links", "style": "links", "lat": 56.0, "lon": -2.7,
        "altitude_m": 8, "utc_offset_h": 0, "firmness": 0.55, "stimp_ft": 10, "outer": "DeepRough",
        "holes": holes
    }))
    .unwrap()
}

fn call(e: &mut Engine, v: Value) -> Value {
    serde_json::from_str(&e.handle(&v.to_string())).unwrap()
}

fn conditions() -> Conditions {
    Conditions {
        weather: Weather { temp_c: 16.0, altitude_m: 8.0, humidity: 0.7 },
        wind: Wind { speed10: 5.0, toward: 0.6, gustiness: 0.3, seed: 4 },
        firm: 0.55,
        stimp: 10.0,
        day: 2,
    }
}

#[test]
fn stepping_a_round_shot_by_shot_gives_the_replay_bits() {
    let spec = fixture();
    let course = Course::new(spec.clone());
    let t = bot::play_round(&course, &[1, 3], Some("medal"), conditions(), EVENT_PLAYER, 21, Device::Mouse, 5);
    let mut e = Engine::new();
    call(&mut e, json!({"cmd": "load_course", "course": spec}));
    let r = call(&mut e, json!({"cmd": "round_start", "course": "fixture", "holes": [1, 3], "tee": "medal",
                                  "conditions": conditions(), "player": EVENT_PLAYER, "seed": 21}));
    assert!(r.get("error").is_none(), "{r}");
    let mut last = Value::Null;
    for shot in &t.shots {
        let b = call(&mut e, json!({"cmd": "shot_begin", "input": shot}));
        assert!(b.get("error").is_none() && b.get("fault").is_none(), "{b}");
        // Frame-sized slices, as the worker steps it.
        let mut clock = 0.0;
        loop {
            clock += 0.017;
            let s = call(&mut e, json!({"cmd": "shot_step", "t": clock}));
            if s["done"].as_bool().unwrap() {
                break;
            }
        }
        last = call(&mut e, json!({"cmd": "shot_finish"}));
    }
    assert_eq!(last["round_over"], json!(true));
    let rep = call(&mut e, json!({"cmd": "replay", "course": spec, "trace": t}));
    assert_eq!(rep["fingerprint"], last["fingerprint"]);
    assert_eq!(rep["card"], last["card"]);
    assert_eq!(rep["complete"], json!(true));
}

fn weekly_round(spec: &CourseSpec, days: i64) -> (RoundTrace, Vec<u32>, String) {
    let w = setup(days, &[spec]);
    let course = Course::new(spec.clone());
    let t = bot::play_round(&course, &w.holes, Some(&w.tee), w.conditions, w.player, w.seed, Device::Mouse, 77);
    let r = replay(&course, &t);
    assert!(r.complete);
    (t, r.card.scores.clone(), magnus_sim::api::fingerprint(&r.bits))
}

fn verify(spec: &CourseSpec, days: i64, t: &RoundTrace, claimed: &[u32], fp: &str) -> Value {
    let mut e = Engine::new();
    call(&mut e, json!({"cmd": "verify", "courses": [spec], "days": days, "trace": t, "claimed": claimed, "fingerprint": fp}))
}

#[test]
fn verify_accepts_a_real_round_and_scores_it_from_the_swings() {
    let spec = fixture();
    let days = days_from_civil(2026, 3, 4);
    let (t, card, fp) = weekly_round(&spec, days);
    let v = verify(&spec, days, &t, &card, &fp);
    assert_eq!(v["ok"], json!(true), "{v}");
    assert_eq!(v["total"], json!(card.iter().sum::<u32>()));
    assert_eq!(v["fingerprint"], json!(fp));
    assert_eq!(v["week"], json!("2026-W10"));
}

#[test]
fn verify_rejects_tampering() {
    let spec = fixture();
    let days = days_from_civil(2026, 3, 4);
    let (t, card, fp) = weekly_round(&spec, days);
    let reasons = |v: &Value| v["reasons"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().to_string()).collect::<Vec<_>>().join(" | ");

    // A better card than the swings earned.
    let mut better = card.clone();
    better[0] -= 1;
    let v = verify(&spec, days, &t, &better, &fp);
    assert_eq!(v["ok"], json!(false));
    assert!(reasons(&v).contains("card sent"), "{}", reasons(&v));

    // An edited swing: nudge the stroke direction of the first tee shot after the fact.
    let mut edited = t.clone();
    for p in edited.shots[0].trace.samples.iter_mut() {
        p.x += 0.02 * (p.y.max(0.0));
    }
    let v = verify(&spec, days, &edited, &card, &fp);
    assert_eq!(v["ok"], json!(false));
    assert!(reasons(&v).contains("not the shots"), "{}", reasons(&v));

    // Calmer weather than the week's.
    let mut calm = t.clone();
    calm.conditions.wind.speed10 = 0.0;
    let v = verify(&spec, days, &calm, &card, &fp);
    assert_eq!(v["ok"], json!(false));
    assert!(reasons(&v).contains("conditions"), "{}", reasons(&v));

    // Last week's round sent this week.
    let v = verify(&spec, days + 7, &t, &card, &fp);
    assert_eq!(v["ok"], json!(false));
    assert!(reasons(&v).contains("this week"), "{}", reasons(&v));
}

#[test]
fn verify_rejects_a_scripted_round() {
    // The cheapest script: the same swings, emitted on a fixed timer.
    let spec = fixture();
    let days = days_from_civil(2026, 3, 4);
    let (mut t, _, _) = weekly_round(&spec, days);
    for s in t.shots.iter_mut() {
        for (i, p) in s.trace.samples.iter_mut().enumerate() {
            p.t = 8.0 * i as f64;
        }
    }
    let course = Course::new(spec.clone());
    let r = replay(&course, &t);
    let v = verify(&spec, days, &t, &r.card.scores, &magnus_sim::api::fingerprint(&r.bits));
    assert_eq!(v["ok"], json!(false));
    let why = v["reasons"].to_string();
    assert!(why.contains("apart"), "{why}");
}

#[test]
fn the_reads_answer_through_the_door() {
    // The green read, its predicted line, Learn's path trail and a practice stroke's pace,
    // asked the way the worker asks.
    let spec = fixture();
    let mut e = Engine::new();
    call(&mut e, json!({"cmd": "load_course", "course": spec}));
    let cond = conditions();
    // Hole 1's day-2 pin is [-5, -2] from the green's centre at [306, 0].
    let pin = [301.0, -2.0];
    let ball = [292.0, 3.0];
    let read = call(&mut e, json!({"cmd": "putt_read", "course": "fixture", "hole": 1, "conditions": cond,
                                    "player": EVENT_PLAYER, "ball": ball, "lie": "Green", "pin": pin}));
    assert!(read.get("error").is_none(), "{read}");
    let d = read["distance_m"].as_f64().unwrap();
    assert!((d - 10.296).abs() < 0.01, "{read}");
    assert!(read["line"].as_str().unwrap().starts_with("34 feet"), "{read}");
    let line = call(&mut e, json!({"cmd": "putt_line", "course": "fixture", "hole": 1, "conditions": cond,
                                    "player": EVENT_PLAYER, "ball": ball, "lie": "Green", "pin": pin,
                                    "aim": read["aim"], "club_speed": read["club_speed"]}));
    assert_eq!(line["holed"], read["holes"], "the line rolls the read's own stroke: {line}");
    assert!(line["points"].as_array().unwrap().len() > 10, "{line}");

    let trail = call(&mut e, json!({"cmd": "trail", "course": "fixture", "hole": 1, "conditions": cond,
                                     "player": EVENT_PLAYER, "ball": [15, 0], "lie": "Tee",
                                     "setup": {"club": "Driver"}, "aim": 0.0}));
    let pts = trail["points"].as_array().unwrap();
    let land = trail["land"].as_u64().unwrap() as usize;
    assert!(land > 0 && land < pts.len(), "{trail}");
    assert!(pts[land][0].as_f64().unwrap() > 150.0, "a driver carries: {}", pts[land]);

    let mut pace = |back: f64| {
        let t = magnus_sim::swing::synth_trace(Device::Mouse, back, 420.0, 220.0, 0.0, 0.0, 0.6, 8.0, 0.0, 3);
        let r = call(&mut e, json!({"cmd": "practice", "setup": {"club": "Putter"}, "trace": t,
                                     "player": EVENT_PLAYER, "lie": "Green", "conditions": cond}));
        r["pace_m"].as_f64().unwrap_or_else(|| panic!("{r}"))
    };
    let short = pace(0.25);
    let long = pace(0.5);
    assert!(short > 0.5 && long > short * 1.5, "a longer stroke rolls further: {short} {long}");
}
