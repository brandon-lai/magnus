//! Courses as data: authored hole specs, and the analytic terrain they define.
//!
//! There is no LiDAR here, so every hole is an authored spec: a routing (tee, fairway
//! spine, green), shaped features (mounds, bunkers, water, tree lines, areas of heather,
//! fescue, pine straw or desert) and, for every green, a contour description written on
//! purpose (tilt, tiers, ridges, swales, bumps). `Hole::height` turns the spec into one
//! smooth height function. Physics queries it directly (so a green's slope is exact at
//! any resolution), and the renderer bakes its meshes from the same function, so what you
//! see is what the ball rolls on.
//!
//! Frame: x east, y up, z south (metres). Holes are authored in their own world-aligned
//! frame, so a hole's compass bearing is simply the direction from tee to green.

use crate::math::{atan2, clamp, cos, exp, floor, lerp, sin, smoothstep, sqrt};
use crate::rng::{hash_str, seed_of, Rng};
use serde::{Deserialize, Serialize};

pub type P2 = [f64; 2];

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Surface {
    Tee,
    Fairway,
    FirstCut,
    Rough,
    /// Fescue on a links, heather on a heath: the ball sits down and the grass grabs.
    DeepRough,
    /// The collar: fringe mown between green and first cut.
    Fringe,
    Green,
    Bunker,
    Water,
    PineStraw,
    /// Hardpan and desert floor: bare, firm, bouncy.
    Waste,
    OutOfBounds,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum TreeKind {
    Pine,
    Birch,
    Oak,
    /// Gorse, broom, desert scrub: a dense bush the ball dies in.
    Bush,
    /// A columnar cactus: trunk only.
    Cactus,
    /// A desert tree (palo verde, mesquite): thin, open canopy.
    Desert,
}

/// A 2D region.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "t")]
pub enum Shape {
    /// An organic blob: an ellipse whose edge wobbles (seeded).
    #[serde(rename = "blob")]
    Blob {
        c: P2,
        rx: f64,
        rz: f64,
        #[serde(default)]
        rot: f64,
        #[serde(default)]
        wob: f64,
        #[serde(default)]
        seed: u64,
    },
    #[serde(rename = "poly")]
    Poly { pts: Vec<P2> },
    /// A capsule: a segment with a radius (a burn, a path, a strip of heather).
    #[serde(rename = "cap")]
    Cap { a: P2, b: P2, r: f64 },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Base {
    /// Height at the hole origin, m.
    #[serde(default)]
    pub elev: f64,
    /// Plane slope (rise per metre toward +x, +z).
    #[serde(default)]
    pub tilt: P2,
    /// Amplitude of seeded natural undulation, m.
    #[serde(default)]
    pub amp: f64,
    /// Feature size of the undulation, m.
    #[serde(default = "default_scale")]
    pub scale: f64,
    #[serde(default)]
    pub seed: u64,
}

fn default_scale() -> f64 {
    60.0
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Mound {
    pub p: P2,
    /// Radius (1/e), m.
    pub r: f64,
    /// Height, m (negative for a hollow).
    pub h: f64,
    /// Elongation along `rot`: 1 = round.
    #[serde(default = "one")]
    pub stretch: f64,
    #[serde(default)]
    pub rot: f64,
}

fn one() -> f64 {
    1.0
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Fairway {
    /// Spine points from the tee end to the green end.
    pub spine: Vec<P2>,
    /// Full width at each spine point, m.
    pub width: Vec<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TeeBox {
    pub c: P2,
    /// Size along the line of play and across, m.
    #[serde(default = "tee_len")]
    pub len: f64,
    #[serde(default = "tee_wid")]
    pub wid: f64,
    /// Pad height, m.
    pub elev: f64,
    #[serde(default = "tee_name")]
    pub name: String,
}

fn tee_len() -> f64 {
    14.0
}
fn tee_wid() -> f64 {
    9.0
}
fn tee_name() -> String {
    "back".into()
}

/// A green, with contours authored as data.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Green {
    pub c: P2,
    pub rx: f64,
    pub rz: f64,
    #[serde(default)]
    pub rot: f64,
    #[serde(default)]
    pub wob: f64,
    #[serde(default)]
    pub seed: u64,
    /// Height of the green surface at its centre, m.
    pub elev: f64,
    /// Overall tilt in percent (rise per 100 m toward +x, +z).
    #[serde(default)]
    pub tilt: P2,
    #[serde(default)]
    pub features: Vec<GreenFeature>,
    /// Width of the bank that blends the green into its surrounds, m.
    #[serde(default = "green_bank")]
    pub bank: f64,
}

fn green_bank() -> f64 {
    7.0
}

/// One authored contour on a green. Positions are relative to the green centre.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "k")]
pub enum GreenFeature {
    /// A crown or (negative h) a hollow.
    #[serde(rename = "bump")]
    Bump { p: P2, r: f64, h: f64 },
    /// A tier: everything beyond the line through `p`, in direction `dir` (degrees in the
    /// xz plane, 0 = +x, 90 = +z), stands `h` higher; the step is `w` wide.
    #[serde(rename = "tier")]
    Tier { p: P2, dir: f64, h: f64, w: f64 },
    /// A ridge (or, negative h, a swale) along a segment.
    #[serde(rename = "ridge")]
    Ridge { a: P2, b: P2, h: f64, w: f64 },
    /// A false front: the first `w` metres beyond `p` toward `dir` drop away by `h`.
    #[serde(rename = "front")]
    FalseFront { p: P2, dir: f64, h: f64, w: f64 },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Bunker {
    pub shape: Shape,
    /// Floor depth below the surrounds, m.
    pub depth: f64,
    /// Width of the slope from edge to floor, m (pot bunkers are steep: about 0.5).
    #[serde(default = "bunker_edge")]
    pub edge: f64,
    /// Raised grass lip at the edge, m.
    #[serde(default)]
    pub lip: f64,
}

fn bunker_edge() -> f64 {
    1.4
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Water {
    pub shape: Shape,
    /// Surface height, m.
    pub level: f64,
    #[serde(default = "water_depth")]
    pub depth: f64,
    #[serde(default = "water_bank")]
    pub bank: f64,
    /// The sea: rendered with swell and surf.
    #[serde(default)]
    pub sea: bool,
}

fn water_depth() -> f64 {
    1.5
}
fn water_bank() -> f64 {
    4.0
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TreeSpec {
    pub p: P2,
    pub kind: TreeKind,
    /// Height, m.
    pub h: f64,
    /// Canopy radius, m.
    pub r: f64,
}

/// A stand of trees, placed by a seeded jittered grid.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Forest {
    pub shape: Shape,
    pub kind: TreeKind,
    pub spacing: f64,
    pub h: P2,
    #[serde(default)]
    pub seed: u64,
    /// Share of grid cells that hold a tree.
    #[serde(default = "fill")]
    pub fill: f64,
}

fn fill() -> f64 {
    0.85
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Area {
    pub shape: Shape,
    pub surface: Surface,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct HoleSpec {
    pub number: u32,
    pub par: u32,
    #[serde(default)]
    pub name: String,
    pub tees: Vec<TeeBox>,
    pub green: Green,
    /// Cup positions for Thursday, Friday, Saturday and Sunday, relative to the green centre.
    pub pins: [P2; 4],
    #[serde(default)]
    pub fairways: Vec<Fairway>,
    #[serde(default)]
    pub bunkers: Vec<Bunker>,
    #[serde(default)]
    pub water: Vec<Water>,
    #[serde(default)]
    pub trees: Vec<TreeSpec>,
    #[serde(default)]
    pub forests: Vec<Forest>,
    #[serde(default)]
    pub areas: Vec<Area>,
    #[serde(default)]
    pub mounds: Vec<Mound>,
    pub base: Base,
    /// In-bounds polygon. Outside it a ball at rest is out of bounds.
    pub bounds: Vec<P2>,
    /// First cut plus rough, measured from fairway and green edges, before the outer
    /// surface (fescue, heather, desert) begins.
    #[serde(default = "rough_width")]
    pub rough: f64,
    /// Ideal driving target for the caddie and the yardage book (optional).
    #[serde(default)]
    pub aim: Option<P2>,
}

fn rough_width() -> f64 {
    14.0
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CourseSpec {
    pub id: String,
    pub name: String,
    /// "links", "heathland" or "desert".
    pub style: String,
    pub lat: f64,
    pub lon: f64,
    pub altitude_m: f64,
    /// Hours from UTC, for the sun.
    pub utc_offset_h: f64,
    /// Baseline ground firmness, 0 (soft parkland after rain) to 1 (a dry links).
    pub firmness: f64,
    /// Baseline green speed, Stimpmeter feet.
    pub stimp_ft: f64,
    /// The surface beyond the rough: DeepRough (fescue, heather) or Waste (desert).
    pub outer: Surface,
    pub holes: Vec<HoleSpec>,
    /// Marks the slot the licensed course takes when the deal is signed.
    #[serde(default)]
    pub licensed_slot: bool,
}

/// A tree placed on the hole (authored, or generated from a forest).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Tree {
    pub x: f64,
    pub z: f64,
    pub kind: TreeKind,
    pub h: f64,
    pub r: f64,
    /// Ground height at the trunk.
    pub y: f64,
}

impl Tree {
    pub fn trunk_r(&self) -> f64 {
        match self.kind {
            // Scots pine: about 55 cm across at chest height on a 20 m tree.
            TreeKind::Pine => 0.12 + 0.008 * self.h,
            TreeKind::Oak => 0.3 + 0.02 * self.h,
            TreeKind::Birch => 0.12 + 0.008 * self.h,
            TreeKind::Bush => 0.0,
            TreeKind::Cactus => 0.22,
            TreeKind::Desert => 0.15 + 0.01 * self.h,
        }
    }
    /// Canopy as an ellipsoid: centre height above ground and vertical half-height.
    pub fn canopy(&self) -> (f64, f64) {
        match self.kind {
            // A mature Scots pine carries its crown in the top third, over a bare trunk; the
            // drawn crown (game/render/trees.ts) spans 0.65 to 1.0 of the height.
            TreeKind::Pine => (self.h * 0.81, self.h * 0.18),
            TreeKind::Oak => (self.h * 0.6, self.h * 0.38),
            TreeKind::Birch => (self.h * 0.62, self.h * 0.36),
            TreeKind::Bush => (self.h * 0.5, self.h * 0.5),
            TreeKind::Cactus => (0.0, 0.0),
            TreeKind::Desert => (self.h * 0.62, self.h * 0.3),
        }
    }
    /// Chance per metre of flight through the canopy that the ball meets a branch.
    pub fn density(&self) -> f64 {
        match self.kind {
            TreeKind::Pine => 0.45,
            TreeKind::Oak => 0.6,
            TreeKind::Birch => 0.3,
            TreeKind::Bush => 2.5,
            TreeKind::Cactus => 0.0,
            TreeKind::Desert => 0.2,
        }
    }
}

// --------------------------------------------------------------------------------------
// 2D helpers

#[inline]
fn sub(a: P2, b: P2) -> P2 {
    [a[0] - b[0], a[1] - b[1]]
}
#[inline]
fn dot(a: P2, b: P2) -> f64 {
    a[0] * b[0] + a[1] * b[1]
}
#[inline]
fn len(a: P2) -> f64 {
    sqrt(a[0] * a[0] + a[1] * a[1])
}

/// Distance from p to segment ab and the parameter t of the closest point.
#[inline]
pub fn seg_dist(p: P2, a: P2, b: P2) -> (f64, f64) {
    let ab = sub(b, a);
    let ap = sub(p, a);
    let l2 = dot(ab, ab);
    let t = if l2 > 0.0 { clamp(dot(ap, ab) / l2, 0.0, 1.0) } else { 0.0 };
    let q = [a[0] + ab[0] * t, a[1] + ab[1] * t];
    (len(sub(p, q)), t)
}

/// Phases cached per blob so the hot path doesn't reseed a PRNG.
#[derive(Clone, Copy, Debug)]
struct Wob {
    p: [f64; 3],
}

impl Wob {
    fn new(seed: u64) -> Wob {
        let mut r = Rng::new(seed_of(&[seed, 0x776f62]));
        Wob { p: [r.range(0.0, crate::math::TAU), r.range(0.0, crate::math::TAU), r.range(0.0, crate::math::TAU)] }
    }
    #[inline]
    fn at(&self, th: f64) -> f64 {
        0.5 * sin(2.0 * th + self.p[0]) + 0.3 * sin(3.0 * th + self.p[1]) + 0.2 * sin(5.0 * th + self.p[2])
    }
}

/// A shape prepared for fast signed-distance queries (negative inside).
#[derive(Clone, Debug)]
pub struct Region {
    kind: RegionKind,
    /// Centre and radius of a bounding circle.
    bc: P2,
    br: f64,
}

#[derive(Clone, Debug)]
enum RegionKind {
    Blob { c: P2, rx: f64, rz: f64, cr: f64, sr: f64, wob: f64, w: Wob },
    Poly { pts: Vec<P2> },
    Cap { a: P2, b: P2, r: f64 },
}

impl Region {
    pub fn new(s: &Shape) -> Region {
        match s {
            Shape::Blob { c, rx, rz, rot, wob, seed } => {
                let r = crate::math::rad(*rot);
                Region {
                    kind: RegionKind::Blob { c: *c, rx: *rx, rz: *rz, cr: cos(r), sr: sin(r), wob: *wob, w: Wob::new(*seed) },
                    bc: *c,
                    br: rx.max(*rz) * (1.0 + wob.abs()),
                }
            }
            Shape::Poly { pts } => {
                let mut c = [0.0, 0.0];
                for p in pts {
                    c[0] += p[0];
                    c[1] += p[1];
                }
                let n = pts.len().max(1) as f64;
                c = [c[0] / n, c[1] / n];
                let mut br = 0.0f64;
                for p in pts {
                    br = br.max(len(sub(*p, c)));
                }
                Region { kind: RegionKind::Poly { pts: pts.clone() }, bc: c, br }
            }
            Shape::Cap { a, b, r } => {
                let c = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
                Region { kind: RegionKind::Cap { a: *a, b: *b, r: *r }, bc: c, br: len(sub(*b, *a)) * 0.5 + r }
            }
        }
    }

    /// Signed distance, negative inside. Exact for polygons and capsules, a close
    /// approximation for blobs. Beyond `far` outside the bounding circle it returns a
    /// cheap lower bound, which is still at least `far`: every blend in this file
    /// saturates well within that.
    #[inline]
    pub fn sdf(&self, p: P2) -> f64 {
        const FAR: f64 = 60.0;
        let dc = len(sub(p, self.bc)) - self.br;
        if dc > FAR {
            return dc;
        }
        match &self.kind {
            RegionKind::Blob { c, rx, rz, cr, sr, wob, w } => {
                let d = sub(p, *c);
                let qx = d[0] * cr + d[1] * sr;
                let qz = -d[0] * sr + d[1] * cr;
                let ux = qx / rx;
                let uz = qz / rz;
                let rho = sqrt(ux * ux + uz * uz);
                let edge = if *wob != 0.0 { 1.0 + wob * w.at(atan2(uz, ux)) } else { 1.0 };
                (rho - edge) * rx.min(*rz)
            }
            RegionKind::Poly { pts } => sd_poly(p, pts),
            RegionKind::Cap { a, b, r } => seg_dist(p, *a, *b).0 - r,
        }
    }

    pub fn contains(&self, p: P2) -> bool {
        self.sdf(p) < 0.0
    }

    /// Points around the edge, counter-clockwise in (x, z), about `step` metres apart, for
    /// drawing (the yardage book). `offset` moves a blob's or capsule's edge outward the way
    /// `sdf` measures it (a blob's fringe is the iso-line sdf = offset); a polygon ignores it.
    pub fn outline(&self, step: f64, offset: f64) -> Vec<P2> {
        let step = step.max(0.05);
        match &self.kind {
            RegionKind::Blob { c, rx, rz, cr, sr, wob, w } => {
                let n = clamp(crate::math::TAU * rx.max(*rz) * (1.0 + wob.abs()) / step, 24.0, 720.0) as usize;
                let grow = offset / rx.min(*rz);
                (0..n)
                    .map(|i| {
                        // `sdf` takes the wobble at the angle in the unit circle the ellipse
                        // maps to, so the edge is rho = edge(th) there.
                        let th = crate::math::TAU * i as f64 / n as f64;
                        let e = if *wob != 0.0 { 1.0 + wob * w.at(th) } else { 1.0 } + grow;
                        let qx = rx * e * cos(th);
                        let qz = rz * e * sin(th);
                        [c[0] + qx * cr - qz * sr, c[1] + qx * sr + qz * cr]
                    })
                    .collect()
            }
            RegionKind::Poly { pts } => pts.clone(),
            RegionKind::Cap { a, b, r } => {
                let r = r + offset;
                let d = sub(*b, *a);
                let base = atan2(d[1], d[0]);
                let k = clamp(crate::math::PI * r / step, 8.0, 64.0) as usize;
                let mut out = Vec::with_capacity(2 * k + 2);
                for (end, from) in [(*b, base - 0.5 * crate::math::PI), (*a, base + 0.5 * crate::math::PI)] {
                    for i in 0..=k {
                        let t = from + crate::math::PI * i as f64 / k as f64;
                        out.push([end[0] + r * cos(t), end[1] + r * sin(t)]);
                    }
                }
                out
            }
        }
    }
}

/// Exact signed distance to a polygon (after Inigo Quilez, "2D distance functions").
fn sd_poly(p: P2, v: &[P2]) -> f64 {
    let n = v.len();
    if n < 3 {
        return 1e9;
    }
    let d0 = sub(p, v[0]);
    let mut d = dot(d0, d0);
    let mut s = 1.0;
    let mut j = n - 1;
    for i in 0..n {
        let e = sub(v[j], v[i]);
        let w = sub(p, v[i]);
        let t = clamp(dot(w, e) / dot(e, e).max(1e-12), 0.0, 1.0);
        let b = [w[0] - e[0] * t, w[1] - e[1] * t];
        d = d.min(dot(b, b));
        let c1 = p[1] >= v[i][1];
        let c2 = p[1] < v[j][1];
        let c3 = e[0] * w[1] > e[1] * w[0];
        if (c1 && c2 && c3) || (!c1 && !c2 && !c3) {
            s = -s;
        }
        j = i;
    }
    s * sqrt(d)
}

// --------------------------------------------------------------------------------------
// Noise: seeded value noise, quintic-smoothed, summed in octaves. Integer hashing only.

#[inline]
fn lattice(seed: u64, ix: i64, iz: i64) -> f64 {
    let mut h = seed ^ (ix as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ (iz as u64).wrapping_mul(0xC2B2_AE3D_27D4_EB4F);
    h ^= h >> 30;
    h = h.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    h ^= h >> 27;
    h = h.wrapping_mul(0x94D0_49BB_1331_11EB);
    h ^= h >> 31;
    (h >> 11) as f64 * (1.0 / 9_007_199_254_740_992.0) * 2.0 - 1.0
}

#[inline]
fn quintic(t: f64) -> f64 {
    t * t * t * (t * (t * 6.0 - 15.0) + 10.0)
}

fn value_noise(seed: u64, x: f64, z: f64) -> f64 {
    let fx = floor(x);
    let fz = floor(z);
    let ix = fx as i64;
    let iz = fz as i64;
    let tx = quintic(x - fx);
    let tz = quintic(z - fz);
    let a = lattice(seed, ix, iz);
    let b = lattice(seed, ix + 1, iz);
    let c = lattice(seed, ix, iz + 1);
    let d = lattice(seed, ix + 1, iz + 1);
    lerp(lerp(a, b, tx), lerp(c, d, tx), tz)
}

pub fn fbm(seed: u64, x: f64, z: f64) -> f64 {
    let mut amp = 0.5;
    let mut f = 1.0;
    let mut s = 0.0;
    for o in 0..4u64 {
        s += amp * value_noise(seed.wrapping_add(o * 0x51ED), x * f, z * f);
        f *= 2.03;
        amp *= 0.5;
    }
    s
}

// --------------------------------------------------------------------------------------
// The prepared hole

#[derive(Clone, Debug)]
struct PreparedBunker {
    r: Region,
    depth: f64,
    edge: f64,
    lip: f64,
}

#[derive(Clone, Debug)]
struct PreparedWater {
    r: Region,
    level: f64,
    depth: f64,
    bank: f64,
    /// Seed of a sea's wandering shore; None for a pond, whose edge is the drawn one.
    shore: Option<u64>,
}

/// How far a sea's shore wanders from the straight edge a course draws, m: out to sea (a
/// point) and in toward the land (a cove). Links holes put the out-of-bounds line 26 m inside
/// the drawn edge, so a cove and its 14 m bank stop at it; a point is out of play anyway.
const SHORE_OUT: f64 = 60.0;
const SHORE_IN: f64 = 12.0;

impl PreparedWater {
    /// Signed distance to the water's edge, negative in the water. A course draws a sea as a
    /// polygon, and its straight side read as a ruler line from the air, so a sea's edge is
    /// pushed in and out by three scales of noise: long stretches of beach and headland, a
    /// point or a cove every couple of hundred metres, and smaller wander within them.
    #[inline]
    fn sdf(&self, p: P2) -> f64 {
        let d = self.r.sdf(p);
        let Some(seed) = self.shore else { return d };
        // Past these the push can't move the point across the edge or out of the bank.
        if d > self.bank + SHORE_IN || d < -(self.bank + SHORE_OUT) {
            return d;
        }
        let n = 0.5 * value_noise(seed, p[0] / 420.0, p[1] / 420.0)
            + 0.35 * value_noise(seed ^ 0x5EA, p[0] / 160.0, p[1] / 160.0)
            + 0.15 * value_noise(seed ^ 0xC0A57, p[0] / 60.0, p[1] / 60.0);
        let n = clamp(1.6 * n, -1.0, 1.0);
        d + if n > 0.0 { SHORE_OUT * n } else { SHORE_IN * n }
    }
}

#[derive(Clone, Debug)]
struct PreparedTee {
    c: P2,
    f: P2,
    half_len: f64,
    half_wid: f64,
    elev: f64,
}

#[derive(Clone, Debug)]
struct PreparedMound {
    p: P2,
    inv_r2_a: f64,
    inv_r2_b: f64,
    ca: f64,
    sa: f64,
    h: f64,
    reach: f64,
}

#[derive(Clone, Debug)]
pub struct Hole {
    pub spec: HoleSpec,
    pub outer: Surface,
    green: Region,
    green_c: P2,
    bunkers: Vec<PreparedBunker>,
    water: Vec<PreparedWater>,
    tees: Vec<PreparedTee>,
    mounds: Vec<PreparedMound>,
    areas: Vec<(Region, Surface)>,
    bounds: Region,
    pub trees: Vec<Tree>,
    tree_grid: TreeGrid,
    noise_seed: u64,
    /// An upper bound on terrain height anywhere on the hole.
    pub h_max: f64,
    /// An upper bound on the top of any tree.
    pub tree_top: f64,
}

#[derive(Clone, Debug, Default)]
struct TreeGrid {
    x0: f64,
    z0: f64,
    nx: usize,
    nz: usize,
    cells: Vec<Vec<u32>>,
}

const TREE_CELL: f64 = 12.0;

/// Fringe (collar) width around every green, m.
pub const COLLAR: f64 = 1.0;
/// First cut beyond the fairway edge, m.
pub const FIRST_CUT: f64 = 1.8;

impl Hole {
    pub fn new(spec: &HoleSpec, outer: Surface, course_seed: u64) -> Hole {
        let g = &spec.green;
        let green = Region::new(&Shape::Blob { c: g.c, rx: g.rx, rz: g.rz, rot: g.rot, wob: g.wob, seed: g.seed });
        let bunkers = spec
            .bunkers
            .iter()
            .map(|b| PreparedBunker { r: Region::new(&b.shape), depth: b.depth, edge: b.edge.max(0.2), lip: b.lip })
            .collect();
        let noise_seed = seed_of(&[course_seed, spec.number as u64, spec.base.seed]);
        let water = spec
            .water
            .iter()
            .enumerate()
            .map(|(i, w)| PreparedWater {
                r: Region::new(&w.shape),
                level: w.level,
                depth: w.depth,
                bank: w.bank.max(0.5),
                shore: w.sea.then(|| seed_of(&[noise_seed, 0x5EA, i as u64])),
            })
            .collect();
        let target = g.c;
        let tees = spec
            .tees
            .iter()
            .map(|t| {
                let d = sub(target, t.c);
                let l = len(d).max(1e-9);
                PreparedTee { c: t.c, f: [d[0] / l, d[1] / l], half_len: t.len * 0.5, half_wid: t.wid * 0.5, elev: t.elev }
            })
            .collect();
        let mounds = spec
            .mounds
            .iter()
            .map(|m| {
                let a = crate::math::rad(m.rot);
                let ra = m.r * m.stretch.max(0.05);
                let rb = m.r;
                PreparedMound {
                    p: m.p,
                    inv_r2_a: 1.0 / (ra * ra),
                    inv_r2_b: 1.0 / (rb * rb),
                    ca: cos(a),
                    sa: sin(a),
                    h: m.h,
                    reach: 3.2 * ra.max(rb),
                }
            })
            .collect();
        let areas = spec.areas.iter().map(|a| (Region::new(&a.shape), a.surface)).collect();
        let bounds = Region::new(&Shape::Poly { pts: spec.bounds.clone() });
        let mut hole = Hole {
            spec: spec.clone(),
            outer,
            green,
            green_c: g.c,
            bunkers,
            water,
            tees,
            mounds,
            areas,
            bounds,
            trees: Vec::new(),
            tree_grid: TreeGrid::default(),
            noise_seed,
            h_max: 0.0,
            tree_top: f64::MIN,
        };
        hole.h_max = hole.height_bound();
        hole.place_trees(course_seed);
        hole.tree_top = hole.trees.iter().map(|t| t.y + t.h + 0.5).fold(f64::MIN, f64::max);
        hole
    }

    fn height_bound(&self) -> f64 {
        let b = &self.spec.base;
        let mut tilt_max = 0.0f64;
        for p in &self.spec.bounds {
            tilt_max = tilt_max.max(b.tilt[0] * p[0] + b.tilt[1] * p[1]);
        }
        let mounds: f64 = self.spec.mounds.iter().map(|m| m.h.max(0.0)).sum();
        let lips: f64 = self.spec.bunkers.iter().map(|m| m.lip.max(0.0)).sum();
        let g = &self.spec.green;
        let gf: f64 = g
            .features
            .iter()
            .map(|f| match f {
                GreenFeature::Bump { h, .. } | GreenFeature::Tier { h, .. } | GreenFeature::Ridge { h, .. } => h.abs(),
                GreenFeature::FalseFront { h, .. } => h.abs(),
            })
            .sum();
        let green_top = g.elev + (g.tilt[0].abs() + g.tilt[1].abs()) * 0.01 * (g.rx + g.rz) + gf;
        let tees = self.spec.tees.iter().map(|t| t.elev).fold(f64::MIN, f64::max);
        let water = self.spec.water.iter().map(|w| w.level + 0.12).fold(f64::MIN, f64::max);
        let ground = b.elev + tilt_max + mounds + lips + b.amp.abs();
        ground.max(green_top).max(tees).max(water) + 1.0
    }

    fn place_trees(&mut self, course_seed: u64) {
        let mut trees: Vec<Tree> = Vec::new();
        for t in &self.spec.trees {
            trees.push(Tree { x: t.p[0], z: t.p[1], kind: t.kind, h: t.h, r: t.r, y: 0.0 });
        }
        for (fi, f) in self.spec.forests.iter().enumerate() {
            let reg = Region::new(&f.shape);
            let mut rng = Rng::new(seed_of(&[course_seed, self.spec.number as u64, fi as u64, f.seed, 0x7472]));
            let s = f.spacing.max(2.0);
            let x0 = reg.bc[0] - reg.br;
            let z0 = reg.bc[1] - reg.br;
            let n = (2.0 * reg.br / s) as i64 + 1;
            for i in 0..n {
                for j in 0..n {
                    let x = x0 + (i as f64 + rng.range(0.15, 0.85)) * s;
                    let z = z0 + (j as f64 + rng.range(0.15, 0.85)) * s;
                    let keep = rng.f64() < f.fill;
                    let h = rng.range(f.h[0], f.h[1]);
                    if keep && reg.sdf([x, z]) < -1.0 {
                        let r = match f.kind {
                            TreeKind::Pine => h * rng.range(0.18, 0.24),
                            TreeKind::Oak => h * rng.range(0.35, 0.45),
                            TreeKind::Birch => h * rng.range(0.2, 0.26),
                            TreeKind::Bush => h * rng.range(0.7, 1.1),
                            TreeKind::Cactus => 0.6,
                            TreeKind::Desert => h * rng.range(0.4, 0.55),
                        };
                        trees.push(Tree { x, z, kind: f.kind, h, r, y: 0.0 });
                    }
                }
            }
        }
        // Keep the playing surfaces clear: no tree on a green, tee, fairway, bunker or water.
        let mut kept = Vec::with_capacity(trees.len());
        for mut t in trees {
            let s = self.surface_raw([t.x, t.z]);
            let clear = !matches!(s, Surface::Green | Surface::Fringe | Surface::Tee | Surface::Fairway | Surface::Bunker | Surface::Water)
                && self.green.sdf([t.x, t.z]) > 3.0;
            if clear {
                t.y = self.height(t.x, t.z);
                kept.push(t);
            }
        }
        self.trees = kept;
        self.build_tree_grid();
    }

    fn build_tree_grid(&mut self) {
        if self.trees.is_empty() {
            self.tree_grid = TreeGrid::default();
            return;
        }
        let (mut x0, mut z0, mut x1, mut z1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
        for t in &self.trees {
            x0 = x0.min(t.x - t.r);
            z0 = z0.min(t.z - t.r);
            x1 = x1.max(t.x + t.r);
            z1 = z1.max(t.z + t.r);
        }
        let nx = ((x1 - x0) / TREE_CELL) as usize + 1;
        let nz = ((z1 - z0) / TREE_CELL) as usize + 1;
        let mut cells = vec![Vec::new(); nx * nz];
        for (i, t) in self.trees.iter().enumerate() {
            let r = t.r.max(t.trunk_r()) + 0.05;
            let i0 = (((t.x - r - x0) / TREE_CELL).max(0.0)) as usize;
            let i1 = ((((t.x + r - x0) / TREE_CELL).max(0.0)) as usize).min(nx - 1);
            let j0 = (((t.z - r - z0) / TREE_CELL).max(0.0)) as usize;
            let j1 = ((((t.z + r - z0) / TREE_CELL).max(0.0)) as usize).min(nz - 1);
            for a in i0..=i1 {
                for b in j0..=j1 {
                    cells[b * nx + a].push(i as u32);
                }
            }
        }
        self.tree_grid = TreeGrid { x0, z0, nx, nz, cells };
    }

    /// Trees whose footprint may contain (x, z), in a fixed order.
    pub fn trees_near(&self, x: f64, z: f64) -> &[u32] {
        let g = &self.tree_grid;
        if g.nx == 0 {
            return &[];
        }
        let fx = (x - g.x0) / TREE_CELL;
        let fz = (z - g.z0) / TREE_CELL;
        if fx < 0.0 || fz < 0.0 {
            return &[];
        }
        let (i, j) = (fx as usize, fz as usize);
        if i >= g.nx || j >= g.nz {
            return &[];
        }
        &g.cells[j * g.nx + i]
    }

    pub fn pin(&self, day: usize) -> P2 {
        let p = self.spec.pins[day.min(3)];
        [self.green_c[0] + p[0], self.green_c[1] + p[1]]
    }

    pub fn tee(&self, name: Option<&str>) -> &TeeBox {
        if let Some(n) = name {
            if let Some(t) = self.spec.tees.iter().find(|t| t.name == n) {
                return t;
            }
        }
        &self.spec.tees[0]
    }

    pub fn green_sdf(&self, p: P2) -> f64 {
        self.green.sdf(p)
    }

    pub fn green_center(&self) -> P2 {
        self.green_c
    }

    /// The green's prepared shape (the yardage book draws its edge and fringe from it).
    pub fn green_region(&self) -> &Region {
        &self.green
    }

    pub fn bunker_regions(&self) -> impl Iterator<Item = &Region> {
        self.bunkers.iter().map(|b| &b.r)
    }

    /// Water bodies, in the spec's order (so `spec.water[i].sea` belongs to the i-th).
    pub fn water_regions(&self) -> impl Iterator<Item = &Region> {
        self.water.iter().map(|w| &w.r)
    }

    /// Signed distance to the i-th water body's edge as play and the ground see it: a sea's
    /// shore wanders from its drawn polygon (`PreparedWater::sdf`).
    pub fn water_sdf(&self, i: usize, p: P2) -> f64 {
        self.water[i].sdf(p)
    }

    pub fn area_regions(&self) -> &[(Region, Surface)] {
        &self.areas
    }

    /// Each teeing ground's corners, squared up with its line to the green.
    pub fn tee_corners(&self) -> Vec<[P2; 4]> {
        self.tees
            .iter()
            .map(|t| {
                let (f, n) = (t.f, [-t.f[1], t.f[0]]);
                let at = |a: f64, b: f64| [t.c[0] + f[0] * a + n[0] * b, t.c[1] + f[1] * a + n[1] * b];
                [at(-t.half_len, -t.half_wid), at(t.half_len, -t.half_wid), at(t.half_len, t.half_wid), at(-t.half_len, t.half_wid)]
            })
            .collect()
    }

    /// Negative where `surface_raw` gives mown ground (fairway, rough, tee or green) and
    /// positive where the course's outer ground (fescue, heather, desert) takes over, before
    /// bunkers, water and authored areas are laid on top. Its zero line is the rough's edge.
    pub fn rough_sdf(&self, p: P2) -> f64 {
        let near_tee = self
            .tees
            .iter()
            .map(|t| len(sub(p, t.c)) - t.half_len.max(t.half_wid))
            .fold(1e9, f64::min);
        (self.fairway_sdf(p) - self.spec.rough).min(self.green.sdf(p) - COLLAR - self.spec.rough).min(near_tee - 8.0)
    }

    pub fn fairway_sdf(&self, p: P2) -> f64 {
        let mut best = 1e9f64;
        for f in &self.spec.fairways {
            let n = f.spine.len();
            for i in 0..n.saturating_sub(1) {
                let (d, t) = seg_dist(p, f.spine[i], f.spine[i + 1]);
                let w = lerp(f.width[i.min(f.width.len() - 1)], f.width[(i + 1).min(f.width.len() - 1)], t) * 0.5;
                best = best.min(d - w);
            }
        }
        best
    }

    /// The authored green surface at p (absolute height).
    pub fn green_height(&self, p: P2) -> f64 {
        let g = &self.spec.green;
        let q = sub(p, g.c);
        let mut h = g.elev + 0.01 * (g.tilt[0] * q[0] + g.tilt[1] * q[1]);
        for f in &g.features {
            match f {
                GreenFeature::Bump { p, r, h: bh } => {
                    let d = sub(q, *p);
                    h += bh * exp(-dot(d, d) / (r * r));
                }
                GreenFeature::Tier { p, dir, h: th, w } => {
                    let a = crate::math::rad(*dir);
                    let s = (q[0] - p[0]) * cos(a) + (q[1] - p[1]) * sin(a);
                    h += th * smoothstep(-0.5 * w, 0.5 * w, s);
                }
                GreenFeature::Ridge { a, b, h: rh, w } => {
                    let (d, _) = seg_dist(q, *a, *b);
                    h += rh * exp(-(d * d) / (w * w));
                }
                GreenFeature::FalseFront { p, dir, h: fh, w } => {
                    let a = crate::math::rad(*dir);
                    let s = (q[0] - p[0]) * cos(a) + (q[1] - p[1]) * sin(a);
                    // Beyond the line, falling away over w metres (toward dir).
                    h -= fh * smoothstep(0.0, *w, s);
                }
            }
        }
        h
    }

    /// Terrain height at (x, z).
    pub fn height(&self, x: f64, z: f64) -> f64 {
        let p = [x, z];
        let b = &self.spec.base;
        let mut h = b.elev + b.tilt[0] * x + b.tilt[1] * z;
        for m in &self.mounds {
            let dx = x - m.p[0];
            let dz = z - m.p[1];
            if dx.abs() > m.reach || dz.abs() > m.reach {
                continue;
            }
            let u = dx * m.ca + dz * m.sa;
            let v = -dx * m.sa + dz * m.ca;
            h += m.h * exp(-(u * u * m.inv_r2_a + v * v * m.inv_r2_b));
        }
        // Natural undulation, calmer on fairways (they were shaped and mown).
        let fw = self.fairway_sdf(p);
        let fw_mask = 1.0 - smoothstep(-2.0, 6.0, fw);
        if b.amp != 0.0 {
            let n = fbm(self.noise_seed, x / b.scale, z / b.scale);
            h += b.amp * n * (1.0 - 0.55 * fw_mask);
        }
        // Tee pads: flat, raised or cut in.
        for t in &self.tees {
            let d = sub(p, t.c);
            let u = (dot(d, t.f)).abs() - t.half_len;
            let v = (d[0] * -t.f[1] + d[1] * t.f[0]).abs() - t.half_wid;
            let outside = len([u.max(0.0), v.max(0.0)]) + u.max(v).min(0.0);
            let w = 1.0 - smoothstep(0.0, 3.0, outside);
            if w > 0.0 {
                h = lerp(h, t.elev, w);
            }
        }
        // The green: the authored surface, blended into the surrounds over its bank.
        let gd = self.green.sdf(p);
        if gd < self.spec.green.bank {
            let w = 1.0 - smoothstep(0.0, self.spec.green.bank, gd);
            let gh = self.green_height(p);
            h = lerp(h, gh, w);
        }
        // Bunkers cut into whatever surrounds them (after the green blend, so a
        // greenside bunker keeps its full depth): a floor with a sloped or revetted face,
        // and a grass lip.
        for bk in &self.bunkers {
            let d = bk.r.sdf(p);
            if d > 3.0 {
                continue;
            }
            if d < 0.0 {
                h -= bk.depth * smoothstep(0.0, -bk.edge, d);
            }
            if bk.lip != 0.0 {
                h += bk.lip * exp(-(d - 0.4) * (d - 0.4) / 0.6);
            }
        }
        // Water: the bed is set by the level alone; the banks ease to just above it.
        for wt in &self.water {
            let d = wt.sdf(p);
            if d > wt.bank {
                continue;
            }
            let edge = wt.level + 0.12;
            if d < 0.0 {
                h = edge - (0.37 + wt.depth) * smoothstep(0.0, -wt.bank, d);
            } else {
                h = lerp(h, edge, 1.0 - smoothstep(0.0, wt.bank, d));
            }
        }
        h
    }

    /// Height gradient by central differences (exact enough at 2 cm for a green).
    pub fn grad(&self, x: f64, z: f64) -> P2 {
        const E: f64 = 0.02;
        let hx = (self.height(x + E, z) - self.height(x - E, z)) / (2.0 * E);
        let hz = (self.height(x, z + E) - self.height(x, z - E)) / (2.0 * E);
        [hx, hz]
    }

    /// Water at p: the body's surface level, if p is inside one.
    pub fn water_at(&self, p: P2) -> Option<f64> {
        for w in &self.water {
            if w.sdf(p) < 0.0 {
                return Some(w.level);
            }
        }
        None
    }

    pub fn in_bounds(&self, p: P2) -> bool {
        self.bounds.sdf(p) < 0.0
    }

    /// The surface the ground is made of at p, ignoring the out-of-bounds line (what a
    /// ball bounces and rolls on).
    pub fn surface_raw(&self, p: P2) -> Surface {
        for w in &self.water {
            if w.sdf(p) < 0.0 {
                return Surface::Water;
            }
        }
        for b in &self.bunkers {
            if b.r.sdf(p) < 0.0 {
                return Surface::Bunker;
            }
        }
        let gd = self.green.sdf(p);
        if gd < 0.0 {
            return Surface::Green;
        }
        if gd < COLLAR {
            return Surface::Fringe;
        }
        for t in &self.tees {
            let d = sub(p, t.c);
            if dot(d, t.f).abs() <= t.half_len && (d[0] * -t.f[1] + d[1] * t.f[0]).abs() <= t.half_wid {
                return Surface::Tee;
            }
        }
        let fw = self.fairway_sdf(p);
        if fw < 0.0 {
            return Surface::Fairway;
        }
        // Authored areas override the rough bands (last listed wins).
        let mut area = None;
        for (r, s) in &self.areas {
            if r.sdf(p) < 0.0 {
                area = Some(*s);
            }
        }
        if let Some(s) = area {
            return s;
        }
        if fw < FIRST_CUT || gd < COLLAR + 1.5 {
            return Surface::FirstCut;
        }
        let near = fw.min(gd - COLLAR);
        let near_tee = self
            .tees
            .iter()
            .map(|t| len(sub(p, t.c)) - t.half_len.max(t.half_wid))
            .fold(1e9, f64::min);
        if near < self.spec.rough || near_tee < 8.0 {
            return Surface::Rough;
        }
        self.outer
    }

    /// The surface the ball sits on at p, including out of bounds.
    pub fn surface(&self, p: P2) -> Surface {
        let s = self.surface_raw(p);
        if s != Surface::Water && !self.in_bounds(p) {
            return Surface::OutOfBounds;
        }
        s
    }
}

/// A course ready to play: holes prepared, the seed fixed.
#[derive(Clone, Debug)]
pub struct Course {
    pub spec: CourseSpec,
    pub holes: Vec<Hole>,
    pub seed: u64,
}

impl Course {
    pub fn new(spec: CourseSpec) -> Course {
        let seed = hash_str(&spec.id);
        let holes = spec.holes.iter().map(|h| Hole::new(h, spec.outer, seed)).collect();
        Course { spec, holes, seed }
    }

    pub fn hole(&self, number: u32) -> Option<&Hole> {
        self.holes.iter().find(|h| h.spec.number == number)
    }
}
