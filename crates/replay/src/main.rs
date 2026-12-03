//! Native replay, for the native-vs-wasm determinism test and for tools.
//!
//! ```text
//! magnus-replay replay <course.json> <trace.json>     card, every final-state f64 as bits, fingerprint
//! magnus-replay bot <course.json> <setup.json> <bot-seed> [mouse|touch|gamepad]
//!                                                     a scripted round (RoundTrace JSON)
//! magnus-replay weekly <days-since-1970> <course.json>...
//! ```
//!
//! `replay` prints the same JSON as the engine's `replay` command, so the test compares the
//! two outputs field by field.

use magnus_sim::api::Engine;
use magnus_sim::bot;
use magnus_sim::course::{Course, CourseSpec};
use magnus_sim::round::{Conditions, Player};
use magnus_sim::swing::Device;
use magnus_sim::weekly::setup;
use serde::Deserialize;
use std::fs;
use std::process::exit;

#[derive(Deserialize)]
struct Setup {
    holes: Vec<u32>,
    tee: Option<String>,
    conditions: Conditions,
    player: Player,
    seed: u64,
}

fn read(path: &str) -> String {
    fs::read_to_string(path).unwrap_or_else(|e| {
        eprintln!("{path}: {e}");
        exit(2)
    })
}

fn course(path: &str) -> CourseSpec {
    serde_json::from_str(&read(path)).unwrap_or_else(|e| {
        eprintln!("{path}: {e}");
        exit(2)
    })
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("replay") if args.len() == 4 => {
            let spec = course(&args[2]);
            let trace: serde_json::Value = serde_json::from_str(&read(&args[3])).expect("trace JSON");
            let req = serde_json::json!({ "cmd": "replay", "course": spec, "trace": trace });
            println!("{}", Engine::new().handle(&req.to_string()));
        }
        Some("bot") if args.len() >= 5 => {
            let spec = course(&args[2]);
            let s: Setup = serde_json::from_str(&read(&args[3])).expect("setup JSON");
            let bot_seed: u64 = args[4].parse().expect("bot seed");
            let device = match args.get(5).map(String::as_str) {
                Some("touch") => Device::Touch,
                Some("gamepad") => Device::Gamepad,
                _ => Device::Mouse,
            };
            let c = Course::new(spec);
            let t = bot::play_round(&c, &s.holes, s.tee.as_deref(), s.conditions, s.player, s.seed, device, bot_seed);
            println!("{}", serde_json::to_string(&t).unwrap());
        }
        Some("weekly") if args.len() >= 4 => {
            let days: i64 = args[2].parse().expect("days");
            let specs: Vec<CourseSpec> = args[3..].iter().map(|p| course(p)).collect();
            let refs: Vec<&CourseSpec> = specs.iter().collect();
            println!("{}", serde_json::to_string(&setup(days, &refs)).unwrap());
        }
        _ => {
            eprintln!("usage: magnus-replay replay <course.json> <trace.json> | bot <course.json> <setup.json> <seed> [device] | weekly <days> <course.json>...");
            exit(2);
        }
    }
}
