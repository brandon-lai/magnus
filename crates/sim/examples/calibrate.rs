//! Calibration harness: fits the flight constants to Trackman's launch conditions (check a),
//! then solves what each club's impact needs (check b) and prints the tables.
//!
//!   cargo run --release -p magnus-sim --example calibrate [fit]
//!
//! Without `fit` it only prints the current tables (what the tests assert).

use magnus_sim::aero::Aero;
use magnus_sim::calibration::{self as cal, check_a, check_b, pct, TourRow, MPH, TRACKMAN_2023_PGA};
use magnus_sim::clubs::spec;
use magnus_sim::impact::{impact_tuned, tour_delivery, Contact, Delivery, Tune};

fn metrics_a(a: Aero) -> (f64, f64, f64, f64, f64) {
    let mut max_c = 0.0f64;
    let mut max_h = 0.0f64;
    let mut max_l = 0.0f64;
    let mut ss_h = 0.0;
    let mut ss_l = 0.0;
    for r in TRACKMAN_2023_PGA.iter() {
        let m = check_a(a, r);
        let h = pct(m.height_yd, r.height_yd);
        let l = pct(m.land_deg, r.land_deg);
        max_c = max_c.max(pct(m.carry_yd, r.carry_yd).abs());
        max_h = max_h.max(h.abs());
        max_l = max_l.max(l.abs());
        ss_h += h * h;
        ss_l += l * l;
    }
    let n = TRACKMAN_2023_PGA.len() as f64;
    (max_c, max_h, max_l, (ss_h / n).sqrt(), (ss_l / n).sqrt())
}

fn score_a(a: Aero) -> (f64, f64, f64, f64) {
    let (c, mh, ml, rh, rl) = metrics_a(a);
    // The PRD names the driver and the 7-iron: pull those two towards zero.
    let d = pct(check_a(a, &TRACKMAN_2023_PGA[0]).carry_yd, TRACKMAN_2023_PGA[0].carry_yd).abs();
    let i7 = pct(check_a(a, &TRACKMAN_2023_PGA[8]).carry_yd, TRACKMAN_2023_PGA[8].carry_yd).abs();
    let wmax = if std::env::args().any(|a| a == "wmax") { 2.0 } else { 1.0 };
    // Wind: the same ball has to behave in a breeze (calibration.rs, `wind_miss`).
    let wind = 40.0 * cal::wind_miss(a);
    // Shape guard (tests/calibration.rs holds apex and land angle within 7 %): keep a margin.
    let shape = 4.0 * ((mh - 6.0).max(0.0) + (ml - 6.0).max(0.0));
    (wmax * c + 0.5 * (d + i7) + 0.1 * (mh + ml) + 0.25 * (rh + rl) + wind + shape, c, rh, rl)
}

const NP: usize = 10;
static BOUNDS: std::sync::OnceLock<([f64; NP], [f64; NP])> = std::sync::OnceLock::new();
fn bounds() -> &'static ([f64; NP], [f64; NP]) {
    BOUNDS.get_or_init(|| {
        let mut lo = [0.15, 0.0, 0.0, 45_000.0, 8_000.0, 0.30, 0.25, 0.0, 0.0, -0.10];
        let mut hi = [0.30, 0.60, 0.40, 95_000.0, 80_000.0, 0.90, 1.00, 0.80, 3.0e-5, 0.10];
        for a in std::env::args() {
            if let Some(v) = a.strip_prefix("decay=") {
                let v: f64 = v.parse().unwrap();
                lo[8] = v;
                hi[8] = v;
            }
            // Spin decay inside the 3–5 %/s radar range (Tavares et al. 1999): at 50 m/s,
            // %/s = R1·V/r, so R1 between about 1.28e-5 and 2.13e-5.
            if a == "decayrange" {
                lo[8] = 1.28e-5;
                hi[8] = 2.13e-5;
            }
            if let Some(v) = a.strip_prefix("wmin=") {
                lo[4] = v.parse().unwrap();
            }
        }
        (lo, hi)
    })
}

fn to_aero(x: &[f64; NP]) -> Aero {
    let mut q = [0.0; NP];
    for i in 0..NP {
        q[i] = x[i].clamp(bounds().0[i], bounds().1[i]);
    }
    Aero {
        cd1: q[0],
        cd2: q[1],
        cd3: q[9],
        re_a1: 90_000.0,
        re_a2: 200_000.0,
        cd_crisis: q[2],
        re_crisis_lo: q[3] - 0.5 * q[4],
        re_crisis_hi: q[3] + 0.5 * q[4],
        cl: q[5],
        cl_exp: q[6],
        cl_crisis: q[7],
        spin_decay: q[8],
    }
}

fn objective(x: &[f64; NP]) -> f64 {
    let mut pen = 0.0;
    for i in 0..NP {
        let span = (bounds().1[i] - bounds().0[i]).max(1e-30);
        if x[i] < bounds().0[i] {
            pen += (bounds().0[i] - x[i]) / span * 100.0;
        }
        if x[i] > bounds().1[i] {
            pen += (x[i] - bounds().1[i]) / span * 100.0;
        }
    }
    score_a(to_aero(x)).0 + pen
}

/// Nelder–Mead on the box.
fn nelder_mead(start: [f64; NP], iters: usize) -> ([f64; NP], f64) {
    let n = NP;
    let mut simplex: Vec<([f64; NP], f64)> = Vec::new();
    simplex.push((start, objective(&start)));
    for i in 0..n {
        let mut p = start;
        let span = bounds().1[i] - bounds().0[i];
        p[i] += if span > 0.0 { span * 0.12 } else { 0.0 };
        simplex.push((p, objective(&p)));
    }
    for _ in 0..iters {
        simplex.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap());
        let mut c = [0.0; NP];
        for p in simplex.iter().take(n) {
            for i in 0..n {
                c[i] += p.0[i] / n as f64;
            }
        }
        let worst = simplex[n];
        let pt = |t: f64| {
            let mut q = [0.0; NP];
            for i in 0..n {
                q[i] = c[i] + t * (worst.0[i] - c[i]);
            }
            q
        };
        let r = pt(-1.0);
        let fr = objective(&r);
        if fr < simplex[0].1 {
            let e = pt(-2.0);
            let fe = objective(&e);
            simplex[n] = if fe < fr { (e, fe) } else { (r, fr) };
        } else if fr < simplex[n - 1].1 {
            simplex[n] = (r, fr);
        } else {
            let k = if fr < worst.1 { pt(-0.5) } else { pt(0.5) };
            let fk = objective(&k);
            if fk < worst.1.min(fr) {
                simplex[n] = (k, fk);
            } else {
                let best = simplex[0].0;
                for j in 1..=n {
                    let mut q = [0.0; NP];
                    for i in 0..n {
                        q[i] = best[i] + 0.5 * (simplex[j].0[i] - best[i]);
                    }
                    simplex[j] = (q, objective(&q));
                }
            }
        }
    }
    simplex.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap());
    simplex[0]
}

fn fit_aero() -> Aero {
    let starts: Vec<[f64; NP]> = vec![
        [0.2629246680976831, 0.24161723770417953, 0.12001307842930864, 77665.58125848985, 20000.078557160658, 0.4787426944629088, 0.41874948091618375, 0.7631560692662339, 1.4e-5, -0.08587016492552112],
        [0.2729990654676012, 0.2614961317005628, 0.16626932128092792, 75415.29429773, 20000.207229299016, 0.4730888875029399, 0.40479609620212065, 0.598632840983412, 1.4e-5, -0.09962415263090824],
        [0.2165, 0.2040, 0.1505, 76_816.0, 30_002.0, 0.5252, 0.4838, 0.4665, 1.0e-5, 0.0],
        [0.22, 0.20, 0.25, 65_000.0, 20_000.0, 0.55, 0.50, 0.2, 1.5e-5, 0.03],
        [0.18, 0.40, 0.30, 60_000.0, 15_000.0, 0.45, 0.35, 0.1, 0.5e-5, -0.03],
        [0.24, 0.15, 0.20, 70_000.0, 40_000.0, 0.60, 0.60, 0.3, 1.2e-5, 0.05],
        [0.19, 0.25, 0.32, 55_000.0, 25_000.0, 0.40, 0.45, 0.4, 0.8e-5, 0.0],
        [0.21, 0.35, 0.15, 85_000.0, 10_000.0, 0.70, 0.70, 0.0, 2.2e-5, -0.05],
        [0.23, 0.30, 0.22, 50_000.0, 35_000.0, 0.52, 0.80, 0.15, 0.3e-5, 0.08],
        [0.20, 0.10, 0.27, 72_000.0, 12_000.0, 0.65, 0.38, 0.6, 2.8e-5, 0.02],
    ];
    let results: Vec<([f64; NP], f64)> = std::thread::scope(|sc| {
        let hs: Vec<_> = starts
            .iter()
            .map(|s| {
                let mut s = *s;
                for i in 0..NP {
                    s[i] = s[i].clamp(bounds().0[i], bounds().1[i]);
                }
                sc.spawn(move || {
                    let (mut x, mut f) = nelder_mead(s, 400);
                    for _ in 0..2 {
                        let (x2, f2) = nelder_mead(x, 300);
                        if f2 < f {
                            x = x2;
                            f = f2;
                        }
                    }
                    (x, f)
                })
            })
            .collect();
        hs.into_iter().map(|h| h.join().unwrap()).collect()
    });
    let mut best = results[0];
    for r in results.iter() {
        let a = to_aero(&r.0);
        let (c, mh, ml, rh, rl) = metrics_a(a);
        eprintln!(
            "score {:.3}  carry {:.2} maxH {:.2} maxL {:.2} rmsH {:.2} rmsL {:.2}  {:?}",
            r.1, c, mh, ml, rh, rl, r.0
        );
        if r.1 < best.1 {
            best = *r;
        }
    }
    to_aero(&best.0)
}

fn table_a(a: Aero, title: &str) {
    println!("\n### Check (a): {title}\n");
    println!("| Club | Carry target | Carry | Δ | Height target | Height | Δ | Land target | Land | Δ |");
    println!("|---|---|---|---|---|---|---|---|---|---|");
    for r in TRACKMAN_2023_PGA.iter() {
        let m = check_a(a, r);
        println!(
            "| {} | {:.0} | {:.1} | {:+.1}% | {:.0} | {:.1} | {:+.1}% | {:.0} | {:.1} | {:+.1}% |",
            spec(r.club).name,
            r.carry_yd,
            m.carry_yd,
            pct(m.carry_yd, r.carry_yd),
            r.height_yd,
            m.height_yd,
            pct(m.height_yd, r.height_yd),
            r.land_deg,
            m.land_deg,
            pct(m.land_deg, r.land_deg)
        );
    }
    let (c, mh, ml, rh, rl) = metrics_a(a);
    println!("\nmax |carry| {c:.2}%  max |height| {mh:.2}% (rms {rh:.2}%)  max |land| {ml:.2}% (rms {rl:.2}%)");
    println!("\n| Launch | Headwind, % carry per mph | Tailwind, % carry per mph |\n|---|---|---|");
    for (name, b, l, s) in cal::WIND_LAUNCHES {
        let (h, t) = cal::wind_response(a, b, l, s);
        println!("| {name} ({b:.0} mph, {l:.1}°, {s:.0} rpm) | −{h:.2} | +{t:.2} |");
    }
}

fn bisect<F: Fn(f64) -> f64>(f: F, mut lo: f64, mut hi: f64) -> f64 {
    let mut flo = f(lo);
    for _ in 0..80 {
        let mid = 0.5 * (lo + hi);
        let fm = f(mid);
        if (fm < 0.0) == (flo < 0.0) {
            lo = mid;
            flo = fm;
        } else {
            hi = mid;
        }
    }
    0.5 * (lo + hi)
}

/// Solve the impact parameters that reproduce a row's ball speed, launch and spin.
fn solve_row(r: &TourRow, dl_known: Option<f64>, et_curve: &dyn Fn(f64) -> f64) -> (f64, f64, f64, f64) {
    let s = spec(r.club);
    let mut d: Delivery = tour_delivery(r.club);
    let mut cor = s.cor;
    let mut et = 0.2;
    let mut dl = dl_known.unwrap_or(d.dloft_deg);
    for _ in 0..30 {
        d.dloft_deg = dl;
        let sl = dl - r.attack_deg;
        if dl_known.is_some() {
            et = bisect(
                |x| impact_tuned(s, &d, &Contact::CLEAN, &Tune { cor: Some(cor), et: Some(x), k: Some(1.0) }).launch_deg - r.launch_deg,
                -0.9,
                1.5,
            );
        } else {
            et = et_curve(sl);
            let dd = d;
            dl = bisect(
                |x| {
                    let mut q = dd;
                    q.dloft_deg = x;
                    impact_tuned(s, &q, &Contact::CLEAN, &Tune { cor: Some(cor), et: Some(et), k: Some(1.0) }).launch_deg - r.launch_deg
                },
                0.0,
                60.0,
            );
            d.dloft_deg = dl;
        }
        cor = bisect(
            |x| impact_tuned(s, &d, &Contact::CLEAN, &Tune { cor: Some(x), et: Some(et), k: Some(1.0) }).ball_speed / MPH - r.ball_mph,
            0.3,
            1.2,
        );
    }
    let k = bisect(
        |x| impact_tuned(s, &d, &Contact::CLEAN, &Tune { cor: Some(cor), et: Some(et), k: Some(x) }).spin_rpm - r.spin_rpm,
        0.1,
        2.0,
    );
    (dl, cor, et, k)
}

fn table_b() {
    println!("\n### Check (b): tour delivery → impact → flight (fitted aero)\n");
    println!("| Club | Speed | AoA | DL | Ball target | Ball | Δ | Launch target | Launch | Spin target | Spin | Height | Land | Carry target | Carry | Δ |");
    println!("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
    let mut worst_b = 0.0f64;
    let mut worst_c = 0.0f64;
    for r in TRACKMAN_2023_PGA.iter() {
        let m = check_b(r);
        let d = tour_delivery(r.club);
        worst_b = worst_b.max(pct(m.ball_mph, r.ball_mph).abs());
        worst_c = worst_c.max(pct(m.carry_yd, r.carry_yd).abs());
        println!(
            "| {} | {:.0} | {:.1} | {:.1} | {:.0} | {:.1} | {:+.1}% | {:.1} | {:.1} | {:.0} | {:.0} | {:.1} | {:.1} | {:.0} | {:.1} | {:+.1}% |",
            spec(r.club).name,
            r.club_mph,
            r.attack_deg,
            d.dloft_deg,
            r.ball_mph,
            m.ball_mph,
            pct(m.ball_mph, r.ball_mph),
            r.launch_deg,
            m.launch_deg,
            r.spin_rpm,
            m.spin_rpm,
            m.height_yd,
            m.land_deg,
            r.carry_yd,
            m.carry_yd,
            pct(m.carry_yd, r.carry_yd)
        );
    }
    println!("\nmax |ball speed| {worst_b:.2}%  max |carry| {worst_c:.2}%");
}


fn scaled(a: Aero, kd: f64, kl: f64) -> Aero {
    Aero { cd1: a.cd1 * kd, cd2: a.cd2 * kd, cd3: a.cd3 * kd, cd_crisis: a.cd_crisis * kd, cl: a.cl * kl, ..a }
}

/// Per club: the drag and lift scales that make carry and height match exactly.
fn diag(base: Aero) {
    println!("| Club | S0 | Re0 | kd | kl | CD0 | CL0 | land Δ |");
    println!("|---|---|---|---|---|---|---|---|");
    for r in TRACKMAN_2023_PGA.iter() {
        let (mut kd, mut kl) = (1.0f64, 1.0f64);
        let f = |kd: f64, kl: f64| {
            let m = check_a(scaled(base, kd, kl), r);
            (m.carry_yd - r.carry_yd, m.height_yd - r.height_yd)
        };
        for _ in 0..30 {
            let (c, h) = f(kd, kl);
            if c.abs() < 1e-4 && h.abs() < 1e-4 {
                break;
            }
            let e = 1e-4;
            let (c1, h1) = f(kd + e, kl);
            let (c2, h2) = f(kd, kl + e);
            let (a11, a21) = ((c1 - c) / e, (h1 - h) / e);
            let (a12, a22) = ((c2 - c) / e, (h2 - h) / e);
            let det = a11 * a22 - a12 * a21;
            kd -= (a22 * c - a12 * h) / det;
            kl -= (-a21 * c + a11 * h) / det;
        }
        let m = check_a(scaled(base, kd, kl), r);
        let v = r.ball_mph * MPH;
        let w = r.spin_rpm * std::f64::consts::PI / 30.0;
        let s0 = w * 0.021335 / v;
        let air = cal::trackman_air();
        let re = v * 0.04267 / air.nu;
        let a = scaled(base, kd, kl);
        let (cd, cl) = a.coefficients(re, s0, s0);
        println!(
            "| {} | {:.3} | {:.0} | {:.3} | {:.3} | {:.3} | {:.3} | {:+.1}% |",
            spec(r.club).name, s0, re, kd, kl, cd, cl, pct(m.land_deg, r.land_deg)
        );
    }
}

fn impact_fits() -> (Vec<(f64, f64)>, Vec<(f64, f64, f64)>) {
    use magnus_sim::clubs::ClubId;
    use magnus_sim::math::piecewise;
    let row = |c: ClubId| TRACKMAN_2023_PGA.iter().find(|r| r.club == c).unwrap();
    let none = |_: f64| 0.0;
    let (dl_d, _, et_d, _) = solve_row(row(ClubId::Driver), Some(12.8), &none);
    let (dl_6, _, et_6, _) = solve_row(row(ClubId::Iron6), Some(20.2), &none);
    let knots = vec![(dl_d - row(ClubId::Driver).attack_deg, et_d), (dl_6 - row(ClubId::Iron6).attack_deg, et_6)];
    let kk = [knots[0], knots[1]];
    let curve = move |sl: f64| piecewise(&kk, sl);
    let mut out = Vec::new();
    for r in TRACKMAN_2023_PGA.iter() {
        let known = match r.club {
            ClubId::Driver => Some(12.8),
            ClubId::Iron6 => Some(20.2),
            _ => None,
        };
        let (dl, cor, _et, k) = solve_row(r, known, &curve);
        out.push((dl, cor, k));
    }
    // Gap, sand and lob wedges: dynamic loft in the PW's proportion to static loft, the
    // PW's restitution and spin transfer.
    let pw = out[11];
    for loft in [50.0, 56.0, 60.0] {
        out.push((pw.0 * loft / 45.5, pw.1, pw.2));
    }
    (knots, out)
}

fn write_fitted(a: Aero, knots: &[(f64, f64)], clubs: &[(f64, f64, f64)]) {
    let mut f = String::new();
    f.push_str("//! GENERATED by `cargo run --release -p magnus-sim --example calibrate -- fit write`.\n");
    f.push_str("//! Do not edit by hand: change the model or the targets and regenerate.\n");
    f.push_str("//! What each number is and where it comes from: calibration.rs.\n\n");
    f.push_str("use crate::aero::Aero;\n\n");
    f.push_str("#[derive(Clone, Copy, Debug, PartialEq)]\npub struct ClubFit {\n");
    f.push_str("    /// Tour-average dynamic loft, degrees (published by Trackman, or derived).\n    pub dloft_deg: f64,\n");
    f.push_str("    /// Effective COR at the face centre (fitted to smash factor).\n    pub cor: f64,\n");
    f.push_str("    /// Spin transfer (fitted to spin rate).\n    pub spin_k: f64,\n}\n\n");
    f.push_str(&format!(
        "pub const FIT_AERO: Aero = Aero {{\n    cd1: {:?},\n    cd2: {:?},\n    cd3: {:?},\n    re_a1: {:?},\n    re_a2: {:?},\n    cd_crisis: {:?},\n    re_crisis_lo: {:?},\n    re_crisis_hi: {:?},\n    cl: {:?},\n    cl_exp: {:?},\n    cl_crisis: {:?},\n    spin_decay: {:?},\n}};\n\n",
        a.cd1, a.cd2, a.cd3, a.re_a1, a.re_a2, a.cd_crisis, a.re_crisis_lo, a.re_crisis_hi, a.cl, a.cl_exp, a.cl_crisis, a.spin_decay
    ));
    f.push_str("/// Tangential restitution e_t against spin loft (degrees): solved at the driver and the\n/// 6-iron, the two clubs with published dynamic loft.\n");
    f.push_str(&format!("pub const E_T_KNOTS: [(f64, f64); 2] = [({:?}, {:?}), ({:?}, {:?})];\n\n", knots[0].0, knots[0].1, knots[1].0, knots[1].1));
    f.push_str("/// Driver … lob wedge, in `ClubId` order (putter excluded).\npub const FIT_CLUBS: [ClubFit; 15] = [\n");
    for c in clubs {
        f.push_str(&format!("    ClubFit {{ dloft_deg: {:?}, cor: {:?}, spin_k: {:?} }},\n", c.0, c.1, c.2));
    }
    f.push_str("];\n");
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/src/fitted.rs");
    std::fs::write(path, f).unwrap();
    eprintln!("wrote {path}");
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let has = |k: &str| args.iter().any(|a| a == k);
    if has("diag") {
        diag(Aero::TOUR_BALL);
        return;
    }
    let mut aero = Aero::TOUR_BALL;
    if has("fit") {
        table_a(Aero::SMITS_SMITH, "Smits & Smith constants, unfitted");
        aero = fit_aero();
        table_a(aero, "fitted");
        println!("\nFIT_AERO = {:#?}", aero);
    }
    if has("write") {
        let (knots, clubs) = impact_fits();
        write_fitted(aero, &knots, &clubs);
        println!("\nE_T_KNOTS = {:?}", knots);
        for (r, c) in TRACKMAN_2023_PGA.iter().zip(clubs.iter()) {
            println!("{:<16} DL {:6.2}  SL {:6.2}  COR {:.4}  k {:.3}", spec(r.club).name, c.0, c.0 - r.attack_deg, c.1, c.2);
        }
        println!("\nRebuild and run without arguments to see both checks with the written constants.");
        return;
    }
    table_a(Aero::TOUR_BALL, "game constants");
    table_b();
}
