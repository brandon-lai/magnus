//! Magnus simulation core.
//!
//! One deterministic simulation for the browser (wasm in a Web Worker) and the server
//! (the same wasm in a Node function, re-simulating submitted swing traces).
//!
//! Determinism rules, kept everywhere in this crate:
//! - every transcendental goes through `libm` (math.rs), never the platform's;
//! - no `mul_add`, no fast-math, no SIMD reductions;
//! - a fixed 1 ms step and a fixed iteration order (no HashMap iteration);
//! - randomness only from our own seeded PRNG (rng.rs);
//! - JSON floats parse with `float_roundtrip`, so text round-trips to the same bits.

pub mod aero;
pub mod atmos;
pub mod calibration;
pub mod clubs;
pub mod course;
pub mod fitted;
pub mod flight;
pub mod ground;
pub mod impact;
pub mod lie;
pub mod math;
pub mod rng;
pub mod round;
pub mod shot;
pub mod swing;
pub mod wind;

/// Bumped whenever a change can alter any simulated result. Ranked submissions carry it;
/// the server refuses a trace made with a different simulation.
pub const SIM_VERSION: u32 = 1;
