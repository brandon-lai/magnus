//! Is this trace something a person did? A speed bump for ranked play, not a proof: the
//! server re-simulates every shot, so a trace cannot claim a score it did not earn, but a
//! script could still *produce* perfect swings. These checks reject the cheap scripts:
//! machine-perfect timing, motion no hand makes, and the same swing repeated exactly.
//!
//! Units are pad units (1.0 = a full backswing) and milliseconds, as in swing.rs.

use crate::math::{clamp, sqrt};
use crate::round::RoundTrace;
use crate::swing::{analyze, Device, Sample, Trace};
use serde::{Deserialize, Serialize};

/// Fastest a stroke can cross the ball on each device, pad units per second, over the 60 ms
/// velocity fit. A full, committed push is about 5.5 on a mouse and 4.5 on glass (swing.rs);
/// the fastest flicks we recorded in testing were under three times that. A released thumb
/// stick snaps back at 30–50, so its cap sits above that.
fn speed_cap(d: Device) -> f64 {
    match d {
        Device::Mouse | Device::Keyboard => 20.0,
        Device::Touch => 16.0,
        Device::Gamepad => 60.0,
    }
}

/// Largest jerk (third derivative of position, pad units / s³) a hand produces on a pointer
/// or a stick, judged over 16 ms differences. A minimum-jerk full swing of 0.25 s peaks
/// near 2 000; a sharp human flick reaches about 20 000. Sensor quantisation adds noise
/// on top, so the cap is generous; it exists to catch teleports and step functions.
const JERK_CAP: f64 = 400_000.0;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct TraceCheck {
    pub ok: bool,
    pub reasons: Vec<String>,
    pub samples: usize,
    pub dt_mean_ms: f64,
    pub dt_sd_ms: f64,
    pub peak_speed: f64,
    pub peak_jerk: f64,
    /// Median residual (pad units) of a local cubic through the moving parts of the trace:
    /// near zero for a curve computed in floating point, larger for anything a sensor read.
    pub roughness: f64,
}

/// Check one swing trace.
pub fn check_trace(t: &Trace) -> TraceCheck {
    let s = &t.samples;
    let mut c = TraceCheck { ok: true, samples: s.len(), ..Default::default() };
    fn fail(c: &mut TraceCheck, why: String) {
        c.ok = false;
        c.reasons.push(why);
    }
    if s.len() < 6 || s.len() > 4000 {
        fail(&mut c, format!("{} samples (a swing has 6 to 4000)", s.len()));
        return c;
    }
    // Timing: strictly increasing, no long gaps, and not machine-regular.
    let mut sum = 0.0;
    let mut sum2 = 0.0;
    let n = (s.len() - 1) as f64;
    for w in s.windows(2) {
        let dt = w[1].t - w[0].t;
        if !(dt > 0.0) || dt > 250.0 {
            fail(&mut c, format!("a {dt:.1} ms gap between samples"));
            return c;
        }
        sum += dt;
        sum2 += dt * dt;
    }
    c.dt_mean_ms = sum / n;
    c.dt_sd_ms = sqrt(clamp(sum2 / n - c.dt_mean_ms * c.dt_mean_ms, 0.0, f64::MAX));
    if c.dt_sd_ms < 0.001 {
        let m = c.dt_mean_ms;
        fail(&mut c, format!("samples exactly {m:.3} ms apart: no input device is that regular"));
    }
    if s.iter().any(|p| !p.x.is_finite() || !p.y.is_finite() || p.x.abs() > 4.0 || p.y.abs() > 4.0 || !(0.0..=1.0).contains(&p.lt) || !(0.0..=1.0).contains(&p.rt)) {
        fail(&mut c, "a sample outside the pad".into());
        return c;
    }
    // Speed and jerk on a 16 ms grid (resampled linearly, so the sample rate cancels out).
    let grid = resample(s, 16.0);
    let h = 0.016;
    let mut v = Vec::with_capacity(grid.len());
    for w in grid.windows(2) {
        v.push([(w[1].0 - w[0].0) / h, (w[1].1 - w[0].1) / h]);
    }
    for q in &v {
        c.peak_speed = c.peak_speed.max(sqrt(q[0] * q[0] + q[1] * q[1]));
    }
    for w in v.windows(3) {
        let jx = (w[2][0] - 2.0 * w[1][0] + w[0][0]) / (h * h);
        let jy = (w[2][1] - 2.0 * w[1][1] + w[0][1]) / (h * h);
        c.peak_jerk = c.peak_jerk.max(sqrt(jx * jx + jy * jy));
    }
    let a = analyze(t, false);
    if a.ok() && a.peak > speed_cap(t.device) {
        fail(&mut c, format!("a stroke of {:.1} pad lengths a second (the cap is {})", a.peak, speed_cap(t.device)));
    }
    if c.peak_jerk > JERK_CAP {
        let j = c.peak_jerk;
        fail(&mut c, format!("jerk of {j:.0} (no hand moves like that)"));
    }
    // Roughness: fit a cubic in real time through each run of seven samples and keep the
    // residual. A curve computed in floating point leaves almost nothing (a minimum-jerk
    // swing: about 1e-6 pad units); a hand on a sensor leaves tremor plus whole-pixel or
    // quantised-axis steps (1e-4 and up). Windows where the input is still are skipped,
    // because a held pointer repeats one position exactly.
    c.roughness = roughness(s);
    if c.roughness < SMOOTH_FLOOR {
        let r = c.roughness;
        fail(&mut c, format!("perfectly smooth (residual {r:.1e}): computed, not read from a hand"));
    }
    c
}

/// Below this median residual (pad units) a moving trace is "perfectly smooth".
pub const SMOOTH_FLOOR: f64 = 2e-5;

/// Median over moving 7-sample windows of the RMS residual of a least-squares cubic in
/// time. Returns f64::MAX when no window moves (nothing to judge).
fn roughness(s: &[Sample]) -> f64 {
    const W: usize = 7;
    let mut res = Vec::new();
    if s.len() < W {
        return f64::MAX;
    }
    for i in 0..=s.len() - W {
        let w = &s[i..i + W];
        let span = (w[W - 1].t - w[0].t) * 0.5;
        let dx = w[W - 1].x - w[0].x;
        let dy = w[W - 1].y - w[0].y;
        if span <= 0.0 || dx * dx + dy * dy < 0.02 * 0.02 {
            continue;
        }
        let tc = (w[W - 1].t + w[0].t) * 0.5;
        let u: Vec<f64> = w.iter().map(|p| (p.t - tc) / span).collect();
        let mut r2 = 0.0;
        for axis in 0..2 {
            let v: Vec<f64> = w.iter().map(|p| if axis == 0 { p.x } else { p.y }).collect();
            if let Some(k) = cubic_fit(&u, &v) {
                for j in 0..W {
                    let uj = u[j];
                    let e = v[j] - (k[0] + uj * (k[1] + uj * (k[2] + uj * k[3])));
                    r2 += e * e;
                }
            }
        }
        res.push(sqrt(r2 / W as f64));
    }
    if res.is_empty() {
        return f64::MAX;
    }
    res.sort_by(|a, b| a.partial_cmp(b).unwrap_or(core::cmp::Ordering::Equal));
    res[res.len() / 2]
}

/// Least-squares cubic through (u, v): normal equations, Gaussian elimination with partial
/// pivoting (plain arithmetic, so every platform agrees).
fn cubic_fit(u: &[f64], v: &[f64]) -> Option<[f64; 4]> {
    let mut m = [[0.0f64; 5]; 4];
    for (&x, &y) in u.iter().zip(v) {
        let p = [1.0, x, x * x, x * x * x];
        for r in 0..4 {
            for c in 0..4 {
                m[r][c] += p[r] * p[c];
            }
            m[r][4] += p[r] * y;
        }
    }
    for col in 0..4 {
        let mut piv = col;
        for r in col + 1..4 {
            if m[r][col].abs() > m[piv][col].abs() {
                piv = r;
            }
        }
        if m[piv][col].abs() < 1e-12 {
            return None;
        }
        m.swap(col, piv);
        for r in 0..4 {
            if r != col {
                let f = m[r][col] / m[col][col];
                for c in col..5 {
                    m[r][c] -= f * m[col][c];
                }
            }
        }
    }
    Some([m[0][4] / m[0][0], m[1][4] / m[1][1], m[2][4] / m[2][2], m[3][4] / m[3][3]])
}

fn resample(s: &[Sample], step: f64) -> Vec<(f64, f64)> {
    let mut out = Vec::new();
    let t0 = s[0].t;
    let t1 = s[s.len() - 1].t;
    let mut j = 0;
    let mut t = t0;
    while t <= t1 {
        while j + 1 < s.len() - 1 && s[j + 1].t < t {
            j += 1;
        }
        let a = &s[j];
        let b = &s[(j + 1).min(s.len() - 1)];
        let f = if b.t > a.t { clamp((t - a.t) / (b.t - a.t), 0.0, 1.0) } else { 0.0 };
        out.push((a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f));
        t += step;
    }
    out
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct RoundCheck {
    pub ok: bool,
    pub reasons: Vec<String>,
    pub shots: usize,
    pub traces_failed: usize,
    /// Coefficient of variation of downswing time across full swings.
    pub down_cv: f64,
    pub full_swings: usize,
    pub round_minutes: f64,
}

/// Check a whole round: every trace, plus what only shows across many swings.
pub fn check_round(r: &RoundTrace) -> RoundCheck {
    let mut c = RoundCheck { ok: true, shots: r.shots.len(), ..Default::default() };
    let mut downs = Vec::new();
    let mut last_t = -1.0;
    let mut seen: Vec<u64> = Vec::new();
    for (i, s) in r.shots.iter().enumerate() {
        if s.trace.device == Device::Keyboard {
            c.ok = false;
            c.reasons.push(format!("shot {}: hold-and-release is a practice input, not a ranked one", i + 1));
        }
        let t = check_trace(&s.trace);
        if !t.ok {
            c.traces_failed += 1;
            c.ok = false;
            for why in t.reasons {
                c.reasons.push(format!("shot {}: {why}", i + 1));
            }
        }
        // The same trace twice: hash the positions.
        let mut h: u64 = 0xcbf29ce484222325;
        for p in &s.trace.samples {
            for v in [p.x, p.y] {
                h ^= v.to_bits();
                h = h.wrapping_mul(0x100000001b3);
            }
        }
        if s.trace.samples.len() > 8 {
            if seen.contains(&h) {
                c.ok = false;
                c.reasons.push(format!("shot {}: an exact copy of an earlier swing", i + 1));
            }
            seen.push(h);
        }
        if !(s.t_round >= last_t + 2.0) && i > 0 {
            c.ok = false;
            c.reasons.push(format!("shot {}: played {:.1} s after the last one", i + 1, s.t_round - last_t));
        }
        last_t = s.t_round;
        let a = analyze(&s.trace, r.player.left_handed);
        if a.ok() && a.backswing > 0.8 {
            downs.push(a.down_ms);
        }
    }
    c.round_minutes = last_t.max(0.0) / 60.0;
    if last_t > 6.0 * 3600.0 {
        c.ok = false;
        c.reasons.push("a round longer than six hours".into());
    }
    c.full_swings = downs.len();
    if downs.len() >= 6 {
        let m = downs.iter().sum::<f64>() / downs.len() as f64;
        let var = downs.iter().map(|d| (d - m) * (d - m)).sum::<f64>() / downs.len() as f64;
        c.down_cv = sqrt(var) / m;
        // Tour players repeat their downswing time to within about 2–4 % (Novosel's frame
        // counts vary by a frame or two in 24–27); nobody repeats it to 0.3 %.
        if c.down_cv < 0.003 {
            c.ok = false;
            c.reasons.push(format!("{} full swings with downswing times within {:.2} % of each other", downs.len(), 100.0 * c.down_cv));
        }
    }
    c
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::swing::synth_trace;

    /// A trace like a mouse produces: whole-pixel positions on a 300 px pad, and event
    /// times that wander by a millisecond or so.
    fn pixelated(mut t: Trace) -> Trace {
        let mut r = crate::rng::Rng::new(9);
        for p in &mut t.samples {
            p.x = (p.x * 300.0).round() / 300.0;
            p.y = (p.y * 300.0).round() / 300.0;
            p.t += r.range(-1.5, 1.5);
        }
        t
    }

    #[test]
    fn a_human_like_swing_passes() {
        let t = pixelated(synth_trace(Device::Mouse, 1.0, 900.0, 300.0, 1.0, 0.0, 0.6, 8.0, 0.002, 3));
        let c = check_trace(&t);
        assert!(c.ok, "{c:?}");
    }

    #[test]
    fn machine_regular_timing_fails() {
        let mut t = synth_trace(Device::Mouse, 1.0, 900.0, 300.0, 1.0, 0.0, 0.6, 8.0, 0.002, 3);
        for p in &mut t.samples {
            p.y = (p.y * 300.0).round() / 300.0;
        }
        let c = check_trace(&t);
        assert!(!c.ok && c.reasons.iter().any(|r| r.contains("apart")), "{c:?}");
    }

    #[test]
    fn a_perfectly_smooth_curve_fails() {
        // A script that computes its curve at irregular times: every position sits exactly
        // on the curve at its own timestamp.
        let fine = synth_trace(Device::Mouse, 1.0, 900.0, 300.0, 1.0, 0.0, 0.6, 1.0, 0.0, 3);
        let mut r = crate::rng::Rng::new(4);
        let mut t = Trace { device: Device::Mouse, samples: Vec::new() };
        let mut i = 0;
        while i < fine.samples.len() {
            t.samples.push(fine.samples[i]);
            i += 6 + r.below(5) as usize;
        }
        let c = check_trace(&t);
        assert!(!c.ok && c.reasons.iter().any(|r| r.contains("smooth")), "{c:?}");
    }

    #[test]
    fn a_teleport_fails() {
        let mut t = pixelated(synth_trace(Device::Mouse, 1.0, 900.0, 300.0, 1.0, 0.0, 0.6, 8.0, 0.002, 3));
        let i = t.samples.len() / 2;
        t.samples[i].x += 1.5;
        let c = check_trace(&t);
        assert!(!c.ok, "{c:?}");
    }

    #[test]
    fn an_impossibly_fast_stroke_fails() {
        let t = pixelated(synth_trace(Device::Mouse, 1.0, 900.0, 40.0, 0.0, 0.0, 0.6, 4.0, 0.002, 3));
        let c = check_trace(&t);
        assert!(!c.ok && c.reasons.iter().any(|r| r.contains("pad lengths")), "{c:?}");
    }
}
