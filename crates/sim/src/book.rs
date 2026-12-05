//! The yardage book: the hole as a plan, and its green as a contour map, drawn from the same
//! prepared shapes and height function the ball plays on, so the book can never disagree
//! with the ground.
//!
//! Display only: nothing here feeds a shot or a score. Authored outlines (the green, its
//! fringe, bunkers, water, areas, tees) are sampled along their own edges; the fairways, the
//! rough's edge and the green's contours are iso-lines of the sim's own fields, traced by
//! marching squares.

use crate::course::{seg_dist, Hole, Surface, COLLAR, P2};
use crate::math::{ceil, floor, hypot2};
use serde::Serialize;
use std::collections::HashMap;

/// Contour interval on the greens: 5 cm, about two inches.
pub const CONTOUR_M: f64 = 0.05;
/// The hole's fields are sampled every 2 m: a pixel or two at the book's scale.
const HOLE_STEP: f64 = 2.0;
/// The sea is contoured this far round the hole's bounds, on a coarser grid: its shore bends
/// over tens of metres, and each crossing is bisected against the field anyway.
const SEA_PAD: f64 = 400.0;
const SEA_STEP: f64 = 4.0;
/// The green's heights are sampled every 40 cm.
const GREEN_STEP: f64 = 0.4;
/// One fall arrow every two yards, squared up with the hole.
const ARROW_STEP: f64 = 2.0 * 0.9144;
/// Arrows take the slope over a metre (central differences 50 cm each way): the slope a
/// putt feels, as the slope grid on the course does (game/render/slope.ts).
const ARROW_H: f64 = 0.5;
/// Under this slope (0.15%) an arrow has no direction worth drawing (slope.ts's FLAT).
const FLAT: f64 = 0.0015;
/// Points within this of a straight line through their neighbours are dropped, m.
const SIMPLIFY_M: f64 = 0.1;

#[derive(Serialize)]
pub struct Book {
    /// The hole's line (unit, x and z), from the tees to the green: the book draws it up the page.
    pub axis: P2,
    pub fairways: Vec<Vec<P2>>,
    /// Closed loops around the mown ground; outside them the course's outer ground starts.
    pub rough: Vec<Vec<P2>>,
    pub green: Vec<P2>,
    /// The fringe's outer edge.
    pub collar: Vec<P2>,
    pub tees: Vec<[P2; 4]>,
    pub bunkers: Vec<Vec<P2>>,
    pub water: Vec<Pond>,
    pub areas: Vec<Patch>,
    /// The out-of-bounds line.
    pub bounds: Vec<P2>,
    /// Contour lines over the green and fringe, every `contour_m` of height.
    pub contours: Vec<Contour>,
    pub contour_m: f64,
    /// Fall lines on a two-yard grid over the green.
    pub arrows: Vec<Arrow>,
    /// The green's highest and lowest points.
    pub high: P2,
    pub low: P2,
}

#[derive(Serialize)]
pub struct Pond {
    pub pts: Vec<P2>,
    pub sea: bool,
}

#[derive(Serialize)]
pub struct Patch {
    pub pts: Vec<P2>,
    pub surface: Surface,
}

#[derive(Serialize)]
pub struct Contour {
    /// Height, m (the course's datum).
    pub h: f64,
    pub pts: Vec<P2>,
    pub closed: bool,
}

#[derive(Serialize)]
pub struct Arrow {
    pub p: P2,
    /// Downhill, unit (zero where the green is flat).
    pub fall: P2,
    /// Rise over run.
    pub slope: f64,
}

pub fn book(h: &Hole) -> Book {
    let spec = &h.spec;
    let gc = h.green_center();
    let mut tee = [0.0, 0.0];
    for t in &spec.tees {
        tee[0] += t.c[0] / spec.tees.len() as f64;
        tee[1] += t.c[1] / spec.tees.len() as f64;
    }
    let (dx, dz) = (gc[0] - tee[0], gc[1] - tee[1]);
    let l = hypot2(dx, dz).max(1e-9);
    let axis = [dx / l, dz / l];

    // The hole's fields, over the bounds with room for the rough beyond them.
    let (mut x0, mut z0, mut x1, mut z1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for p in &spec.bounds {
        x0 = x0.min(p[0]);
        z0 = z0.min(p[1]);
        x1 = x1.max(p[0]);
        z1 = z1.max(p[1]);
    }
    let pad = 24.0;
    let fairways = if spec.fairways.is_empty() {
        Vec::new()
    } else {
        let f = |p: P2| h.fairway_sdf(p);
        loops(&Grid::sample([x0 - pad, z0 - pad], [x1 + pad, z1 + pad], HOLE_STEP, true, f), 0.0, &f)
    };
    let f = |p: P2| h.rough_sdf(p);
    let rough = loops(&Grid::sample([x0 - pad, z0 - pad], [x1 + pad, z1 + pad], HOLE_STEP, true, f), 0.0, &f);

    let outline = |pts: Vec<P2>| closed_simplify(&pts).into_iter().map(cm).collect::<Vec<P2>>();
    let green = outline(h.green_region().outline(0.25, 0.0));
    let collar = outline(h.green_region().outline(0.25, COLLAR));
    let bunkers = h.bunker_regions().map(|r| outline(r.outline(0.5, 0.0))).collect();
    // A pond's edge is the drawn one. A sea's shore wanders (`Hole::water_sdf`), so it is
    // contoured, over a box wide enough that the page never reaches the box's own edge.
    let mut water = Vec::new();
    for (i, (r, w)) in h.water_regions().zip(&spec.water).enumerate() {
        if !w.sea {
            water.push(Pond { pts: outline(r.outline(1.0, 0.0)), sea: false });
            continue;
        }
        let f = |p: P2| h.water_sdf(i, p);
        let g = Grid::sample([x0 - SEA_PAD, z0 - SEA_PAD], [x1 + SEA_PAD, z1 + SEA_PAD], SEA_STEP, true, f);
        water.extend(loops(&g, 0.0, &f).into_iter().map(|l| Pond { pts: outline(l), sea: true }));
    }
    let areas = h.area_regions().iter().map(|(r, s)| Patch { pts: outline(r.outline(1.0, 0.0)), surface: *s }).collect();
    let tees = h.tee_corners().into_iter().map(|c| c.map(cm)).collect();

    // The green: heights over the fringe's box, contoured, clipped to just past the fringe.
    let (mut gx0, mut gz0, mut gx1, mut gz1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for p in &collar {
        gx0 = gx0.min(p[0]);
        gz0 = gz0.min(p[1]);
        gx1 = gx1.max(p[0]);
        gz1 = gz1.max(p[1]);
    }
    let gg = Grid::sample([gx0 - 1.0, gz0 - 1.0], [gx1 + 1.0, gz1 + 1.0], GREEN_STEP, false, |p| h.height(p[0], p[1]));
    let (mut lo, mut hi) = (f64::MAX, f64::MIN);
    let (mut high, mut low) = (gc, gc);
    let (mut top, mut bottom) = (f64::MIN, f64::MAX);
    for j in 0..gg.nz {
        for i in 0..gg.nx {
            let p = gg.at(i, j);
            let v = gg.v[j * gg.nx + i];
            let d = h.green_sdf(p);
            if d < COLLAR {
                lo = lo.min(v);
                hi = hi.max(v);
            }
            if d < 0.0 {
                if v > top {
                    top = v;
                    high = p;
                }
                if v < bottom {
                    bottom = v;
                    low = p;
                }
            }
        }
    }
    let inside = |p: P2| h.green_sdf(p) < COLLAR + 0.4;
    let mut contours = Vec::new();
    if lo < hi {
        let k0 = ceil(lo / CONTOUR_M) as i64;
        let k1 = floor(hi / CONTOUR_M) as i64;
        for k in k0..=k1 {
            let iso = k as f64 * CONTOUR_M;
            for (line, closed) in lines(&gg, iso, None) {
                // Keep the runs over the green and fringe (the client clips to the fringe exactly).
                if closed && line.iter().all(|p| inside(*p)) {
                    contours.push(Contour { h: iso, pts: closed_simplify(&line).into_iter().map(cm).collect(), closed: true });
                    continue;
                }
                let mut run: Vec<P2> = Vec::new();
                let mut flush = |run: &mut Vec<P2>| {
                    if run.len() >= 2 {
                        contours.push(Contour { h: iso, pts: simplify(run).into_iter().map(cm).collect(), closed: false });
                    }
                    run.clear();
                };
                for p in line.iter().chain(if closed { line.first() } else { None }) {
                    if inside(*p) {
                        run.push(*p);
                    } else {
                        flush(&mut run);
                    }
                }
                flush(&mut run);
            }
        }
    }

    // Fall arrows on a grid squared up with the hole, centred on the green.
    let right = [-axis[1], axis[0]];
    let reach = (gx1 - gx0).max(gz1 - gz0);
    let n = ceil(reach / ARROW_STEP) as i64;
    let mut arrows = Vec::new();
    for a in -n..=n {
        for b in -n..=n {
            let p = [
                gc[0] + axis[0] * a as f64 * ARROW_STEP + right[0] * b as f64 * ARROW_STEP,
                gc[1] + axis[1] * a as f64 * ARROW_STEP + right[1] * b as f64 * ARROW_STEP,
            ];
            if h.green_sdf(p) > -0.3 {
                continue;
            }
            let gx = (h.height(p[0] + ARROW_H, p[1]) - h.height(p[0] - ARROW_H, p[1])) / (2.0 * ARROW_H);
            let gz = (h.height(p[0], p[1] + ARROW_H) - h.height(p[0], p[1] - ARROW_H)) / (2.0 * ARROW_H);
            let slope = hypot2(gx, gz);
            let fall = if slope > FLAT { [-gx / slope, -gz / slope] } else { [0.0, 0.0] };
            arrows.push(Arrow { p: cm(p), fall: [r4(fall[0]), r4(fall[1])], slope: r4(slope) });
        }
    }

    Book {
        axis,
        fairways,
        rough,
        green,
        collar,
        tees,
        bunkers,
        water,
        areas,
        bounds: spec.bounds.clone(),
        contours,
        contour_m: CONTOUR_M,
        arrows,
        high: cm(high),
        low: cm(low),
    }
}

/// To the centimetre: the book is drawn, not measured.
fn cm(p: P2) -> P2 {
    [floor(p[0] * 100.0 + 0.5) / 100.0, floor(p[1] * 100.0 + 0.5) / 100.0]
}

fn r4(v: f64) -> f64 {
    floor(v * 10_000.0 + 0.5) / 10_000.0
}

/// A field sampled on a square grid.
struct Grid {
    x0: f64,
    z0: f64,
    step: f64,
    nx: usize,
    nz: usize,
    v: Vec<f64>,
}

impl Grid {
    /// Samples `f` from `a` to `b`. With `ring`, a ring of far-outside values surrounds the
    /// samples, so every iso-line closes into a loop.
    fn sample(a: P2, b: P2, step: f64, ring: bool, f: impl Fn(P2) -> f64) -> Grid {
        let r = if ring { 1 } else { 0 };
        let nx = ceil((b[0] - a[0]) / step) as usize + 1 + 2 * r;
        let nz = ceil((b[1] - a[1]) / step) as usize + 1 + 2 * r;
        let x0 = a[0] - r as f64 * step;
        let z0 = a[1] - r as f64 * step;
        let mut v = Vec::with_capacity(nx * nz);
        for j in 0..nz {
            for i in 0..nx {
                let edge = ring && (i == 0 || j == 0 || i == nx - 1 || j == nz - 1);
                v.push(if edge { 1e9 } else { f([x0 + i as f64 * step, z0 + j as f64 * step]) });
            }
        }
        Grid { x0, z0, step, nx, nz, v }
    }

    fn at(&self, i: usize, j: usize) -> P2 {
        [self.x0 + i as f64 * self.step, self.z0 + j as f64 * self.step]
    }

    /// Where the field crosses `iso` on the edge a key names: even keys are the edge from
    /// node (i, j) to (i+1, j), odd keys the edge from (i, j) to (i, j+1). With `exact`, the
    /// crossing is bisected against the field itself (to 2 mm on a 2 m edge), so a crease in
    /// a field made of several (a minimum) is followed rather than cut across.
    fn crossing(&self, key: usize, iso: f64, exact: Option<&dyn Fn(P2) -> f64>) -> P2 {
        let idx = key / 2;
        let (i, j) = (idx % self.nx, idx / self.nx);
        let (i2, j2) = if key % 2 == 0 { (i + 1, j) } else { (i, j + 1) };
        let va = self.v[j * self.nx + i];
        let vb = self.v[j2 * self.nx + i2];
        let (pa, pb) = (self.at(i, j), self.at(i2, j2));
        let at = |t: f64| [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t];
        if let Some(f) = exact {
            // The ring's stand-in values aren't the field's, so only bisect between real samples.
            if va < 1e8 && vb < 1e8 {
                let (mut lo, mut hi) = (0.0, 1.0);
                let a_in = va < iso;
                for _ in 0..10 {
                    let m = 0.5 * (lo + hi);
                    if (f(at(m)) < iso) == a_in {
                        lo = m;
                    } else {
                        hi = m;
                    }
                }
                return at(0.5 * (lo + hi));
            }
        }
        let t = if vb != va { ((iso - va) / (vb - va)).clamp(0.0, 1.0) } else { 0.5 };
        at(t)
    }
}

/// Closed iso-line loops, simplified and rounded (fields sampled with a ring).
fn loops(g: &Grid, iso: f64, exact: &dyn Fn(P2) -> f64) -> Vec<Vec<P2>> {
    lines(g, iso, Some(exact))
        .into_iter()
        .filter(|(l, closed)| *closed && l.len() >= 3)
        .map(|(l, _)| closed_simplify(&l).into_iter().map(cm).collect())
        .collect()
}

/// Marching squares: the iso-lines of `g` at `iso`, each joined into one polyline (closed
/// loops without the repeated first point). Saddles split by the cell's centre value.
fn lines(g: &Grid, iso: f64, exact: Option<&dyn Fn(P2) -> f64>) -> Vec<(Vec<P2>, bool)> {
    let nx = g.nx;
    let inside = |i: usize, j: usize| g.v[j * nx + i] < iso;
    let mut segs: Vec<(usize, usize)> = Vec::new();
    for j in 0..g.nz.saturating_sub(1) {
        for i in 0..nx.saturating_sub(1) {
            let case = inside(i, j) as u8 | (inside(i + 1, j) as u8) << 1 | (inside(i + 1, j + 1) as u8) << 2 | (inside(i, j + 1) as u8) << 3;
            if case == 0 || case == 15 {
                continue;
            }
            // Edges: 0 bottom (i,j)-(i+1,j), 1 right (i+1,j)-(i+1,j+1), 2 top (i,j+1)-(i+1,j+1), 3 left (i,j)-(i,j+1).
            let e = [2 * (j * nx + i), 2 * (j * nx + i + 1) + 1, 2 * ((j + 1) * nx + i), 2 * (j * nx + i) + 1];
            let mid = || (g.v[j * nx + i] + g.v[j * nx + i + 1] + g.v[(j + 1) * nx + i + 1] + g.v[(j + 1) * nx + i]) * 0.25 < iso;
            let pairs: &[(usize, usize)] = match case {
                1 | 14 => &[(3, 0)],
                2 | 13 => &[(0, 1)],
                3 | 12 => &[(3, 1)],
                4 | 11 => &[(1, 2)],
                6 | 9 => &[(0, 2)],
                7 | 8 => &[(2, 3)],
                5 => {
                    if mid() {
                        &[(0, 1), (2, 3)]
                    } else {
                        &[(3, 0), (1, 2)]
                    }
                }
                10 => {
                    if mid() {
                        &[(3, 0), (1, 2)]
                    } else {
                        &[(0, 1), (2, 3)]
                    }
                }
                _ => &[],
            };
            for &(a, b) in pairs {
                segs.push((e[a], e[b]));
            }
        }
    }
    // Join: every crossing is shared by at most two segments (the cells either side of its edge).
    let mut by_key: HashMap<usize, [usize; 2]> = HashMap::new();
    for (s, &(a, b)) in segs.iter().enumerate() {
        for k in [a, b] {
            let slot = by_key.entry(k).or_insert([usize::MAX; 2]);
            if slot[0] == usize::MAX {
                slot[0] = s;
            } else {
                slot[1] = s;
            }
        }
    }
    let mut used = vec![false; segs.len()];
    let next = |k: usize, used: &[bool]| -> Option<usize> { by_key.get(&k)?.iter().copied().find(|&s| s != usize::MAX && !used[s]) };
    let mut out = Vec::new();
    for s0 in 0..segs.len() {
        if used[s0] {
            continue;
        }
        used[s0] = true;
        let mut fwd = vec![segs[s0].0, segs[s0].1];
        let mut closed = false;
        while let Some(s) = next(*fwd.last().unwrap(), &used) {
            used[s] = true;
            let last = *fwd.last().unwrap();
            let k = if segs[s].0 == last { segs[s].1 } else { segs[s].0 };
            if k == fwd[0] {
                closed = true;
                break;
            }
            fwd.push(k);
        }
        let mut keys = Vec::new();
        if !closed {
            let mut back = vec![fwd[0]];
            while let Some(s) = next(*back.last().unwrap(), &used) {
                used[s] = true;
                let last = *back.last().unwrap();
                back.push(if segs[s].0 == last { segs[s].1 } else { segs[s].0 });
            }
            keys.extend(back.iter().rev());
            keys.extend(&fwd[1..]);
        } else {
            keys = fwd;
        }
        out.push((keys.iter().map(|&k| g.crossing(k, iso, exact)).collect(), closed));
    }
    out
}

/// Ramer–Douglas–Peucker on an open polyline.
fn simplify(pts: &[P2]) -> Vec<P2> {
    let n = pts.len();
    if n < 3 {
        return pts.to_vec();
    }
    let mut keep = vec![false; n];
    keep[0] = true;
    keep[n - 1] = true;
    let mut stack = vec![(0usize, n - 1)];
    while let Some((a, b)) = stack.pop() {
        let (mut best, mut at) = (0.0, 0);
        for (i, p) in pts.iter().enumerate().take(b).skip(a + 1) {
            let d = seg_dist(*p, pts[a], pts[b]).0;
            if d > best {
                best = d;
                at = i;
            }
        }
        if best > SIMPLIFY_M {
            keep[at] = true;
            stack.push((a, at));
            stack.push((at, b));
        }
    }
    pts.iter().zip(keep).filter(|(_, k)| *k).map(|(p, _)| *p).collect()
}

/// RDP on a closed loop: split in two at the halfway point and simplify each half.
fn closed_simplify(pts: &[P2]) -> Vec<P2> {
    let n = pts.len();
    if n < 6 {
        return pts.to_vec();
    }
    let m = n / 2;
    let mut a = simplify(&pts[..=m]);
    let mut tail: Vec<P2> = pts[m..].to_vec();
    tail.push(pts[0]);
    let b = simplify(&tail);
    a.pop();
    a.extend(&b[..b.len() - 1]);
    a
}
