// Authors the three original courses as data and writes data/courses/<id>.json.
//
// There is no scan of any of these places: every hole is drawn here on purpose, in the
// sim's frame (x east, y up, z south, metres), and every green's contours are written
// out feature by feature. The sim turns each spec into one height function; physics and
// the renderer both read that function, so what you see is what the ball rolls on.
//
//   node scripts/courses.mjs          # writes every course
//
// Holes are authored in their own world-aligned frame, so each hole's compass bearing is
// the direction from its tee to its green (the sun and the wind use it).

import fs from "node:fs"
import path from "node:path"

const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "data", "courses")

const blob = (c, rx, rz, o = {}) => ({ t: "blob", c, rx, rz, ...o })
const cap = (a, b, r) => ({ t: "cap", a, b, r })
const poly = (pts) => ({ t: "poly", pts })

/** A revetted links pot: small, deep, steep-faced, with a grass lip. */
const pot = (c, r = 2.4, seed = 1, o = {}) => ({
  shape: blob(c, r, r * 0.86, { wob: 0.1, seed, rot: 20 * seed }),
  depth: 1.35,
  edge: 0.55,
  lip: 0.22,
  ...o,
})

/** A dune: an elongated mound running along `rot` degrees. */
const dune = (p, h, r, stretch = 2.2, rot = 0) => ({ p, h, r, stretch, rot })

/** Three tees on the line to the green: back, medal and forward. */
function tees(back, medal, forward, elev) {
  return [
    { c: back, elev: elev[0], name: "back" },
    { c: medal, elev: elev[1], name: "medal" },
    { c: forward, elev: elev[2], name: "forward", len: 10, wid: 8 },
  ]
}

const rect = (x0, z0, x1, z1) => [
  [x0, z0],
  [x1, z0],
  [x1, z1],
  [x0, z1],
]

// ---------------------------------------------------------------------------------------
// Gannet Head: links. A strip of fescue and marram between dunes and the North Sea, set
// at 56.4°N on an east-facing coast (the location sets the sun, nothing else). Firm,
// fast-running turf, revetted pots, wind off the water.
// ---------------------------------------------------------------------------------------

const gannetHead = {
  id: "gannet-head",
  name: "Gannet Head",
  style: "links",
  lat: 56.42,
  lon: -2.68,
  altitude_m: 6,
  utc_offset_h: 1,
  firmness: 0.62,
  stimp_ft: 10,
  outer: "DeepRough",
  licensed_slot: false,
  holes: [
    {
      number: 1,
      par: 4,
      name: "Outward",
      // 385 yd from the back. The sea runs the whole right side beyond the dunes; the
      // drive wants the left half, where three pots wait at 235 to 260 m, to open the
      // green, which falls away at the front and steps up to a back shelf.
      tees: tees([0, 0], [22, -3], [58, -2], [3.4, 3.0, 2.6]),
      green: {
        c: [352, 16],
        rx: 17,
        rz: 13,
        rot: 12,
        wob: 0.07,
        seed: 11,
        elev: 2.6,
        tilt: [1.4, -0.6],
        bank: 8,
        features: [
          { k: "front", p: [-12.5, 0], dir: 180, h: 0.42, w: 3.2 },
          { k: "tier", p: [5, -1], dir: 8, h: 0.42, w: 2.6 },
          { k: "bump", p: [-3, 6], r: 3.6, h: 0.14 },
          { k: "ridge", a: [-8, -7], b: [2, -9], h: 0.12, w: 2.2 },
        ],
      },
      pins: [
        [-6, 3],
        [9, -4],
        [1, 6.5],
        [10, 4],
      ],
      fairways: [
        {
          spine: [
            [46, -2],
            [150, -4],
            [236, 1],
            [298, 9],
            [330, 14],
          ],
          width: [28, 33, 36, 30, 22],
        },
      ],
      bunkers: [
        pot([236, -19], 2.5, 1),
        pot([252, -15], 2.2, 2),
        pot([262, -21], 2.0, 3),
        pot([300, -2], 2.1, 4, { depth: 1.5 }),
        pot([333, -5], 2.8, 5),
        pot([347, 33], 3.0, 6, { depth: 1.2 }),
      ],
      water: [{ shape: poly(rect(-4000, 108, 4400, 4108)), level: -1.2, depth: 3, bank: 14, sea: true }],
      forests: [
        { shape: blob([150, -64], 125, 13, { wob: 0.25, seed: 4 }), kind: "Bush", spacing: 5.5, h: [1.1, 2.1], seed: 5, fill: 0.55 },
        { shape: blob([395, -38], 30, 14, { wob: 0.2, seed: 9 }), kind: "Bush", spacing: 5, h: [1.2, 2.2], seed: 6, fill: 0.6 },
      ],
      mounds: [
        // The dune ridge between the hole and the beach.
        dune([-20, 70], 5.5, 16, 2.4, 4),
        dune([60, 74], 7, 18, 2.6, -6),
        dune([150, 72], 6, 17, 2.2, 8),
        dune([235, 78], 7.5, 19, 2.5, -3),
        dune([320, 80], 6.5, 17, 2.2, 6),
        dune([400, 70], 5, 15, 2.0, -10),
        // Links humps along the fairway edges.
        { p: [120, -24], h: 1.6, r: 8, stretch: 1.6, rot: 15 },
        { p: [200, 24], h: 1.4, r: 9, stretch: 1.4, rot: -20 },
        { p: [278, -24], h: 1.8, r: 7 },
        { p: [318, 34], h: 1.5, r: 7, stretch: 1.3, rot: 30 },
        { p: [372, 2], h: 1.3, r: 6 },
        // A swale short-right of the green that gathers the run-up.
        { p: [326, 26], h: -0.8, r: 7, stretch: 1.6, rot: 25 },
      ],
      base: { elev: 1.8, amp: 1.1, scale: 30, seed: 101 },
      bounds: rect(-60, -105, 430, 82),
      rough: 15,
      aim: [238, 1],
    },
  ],
}


// ---------------------------------------------------------------------------------------
// The other holes are drawn with one helper. Each is authored in its own frame, play
// running along +x from the back tee at [0, 0] with +z to the right of the line, then
// turned to its compass heading (degrees from east toward south: 0 east, 90 south, 180
// west, -90 north). Turning moves every point, adds the heading to every angle and turns
// every slope vector, so a hole is the same hole at any heading; the heading only decides
// how the sun and the wind meet it.
//
// What the helper fills in is what every links hole shares: the three tees on the opening
// line, the sea and its dune ridge, the out-of-bounds line and the driving target. What it
// takes from each hole is everything that makes the hole itself: the green and every one
// of its contours, the four pins, the fairway's line and widths, the pots, the gorse and
// the humps.
// ---------------------------------------------------------------------------------------

const rad = (d) => (d * Math.PI) / 180
const turn = (p, th) => [p[0] * Math.cos(th) - p[1] * Math.sin(th), p[0] * Math.sin(th) + p[1] * Math.cos(th)]

function turnShape(s, th, deg) {
  if (s.t === "blob") return { ...s, c: turn(s.c, th), rot: (s.rot ?? 0) + deg }
  if (s.t === "cap") return { ...s, a: turn(s.a, th), b: turn(s.b, th) }
  return { ...s, pts: s.pts.map((p) => turn(p, th)) }
}

function turnHole(h, deg) {
  if (!deg) return h
  const th = rad(deg)
  const T = (p) => turn(p, th)
  const g = h.green
  return {
    ...h,
    ...(h.areas ? { areas: h.areas.map((a) => ({ ...a, shape: turnShape(a.shape, th, deg) })) } : {}),
    ...(h.trees ? { trees: h.trees.map((t) => ({ ...t, p: T(t.p) })) } : {}),
    tees: h.tees.map((t) => ({ ...t, c: T(t.c) })),
    green: {
      ...g,
      c: T(g.c),
      rot: g.rot + deg,
      tilt: T(g.tilt),
      features: g.features.map((f) =>
        f.k === "ridge" ? { ...f, a: T(f.a), b: T(f.b) } : f.k === "bump" ? { ...f, p: T(f.p) } : { ...f, p: T(f.p), dir: f.dir + deg },
      ),
    },
    pins: h.pins.map(T),
    fairways: h.fairways.map((f) => ({ ...f, spine: f.spine.map(T) })),
    bunkers: h.bunkers.map((b) => ({ ...b, shape: turnShape(b.shape, th, deg) })),
    water: h.water.map((w) => ({ ...w, shape: turnShape(w.shape, th, deg) })),
    forests: h.forests.map((f) => ({ ...f, shape: turnShape(f.shape, th, deg) })),
    mounds: h.mounds.map((m) => ({ ...m, p: T(m.p), rot: (m.rot ?? 0) + deg })),
    base: { ...h.base, ...(h.base.tilt ? { tilt: T(h.base.tilt) } : {}) },
    bounds: h.bounds.map(T),
    ...(h.aim ? { aim: T(h.aim) } : {}),
  }
}

/** A small seeded PRNG (mulberry32), so the dune ridges are the same on every run. */
function prng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Green contours, in metres from the green centre. */
const front = (x, z, dir, h, w) => ({ k: "front", p: [x, z], dir, h, w })
const tier = (x, z, dir, h, w) => ({ k: "tier", p: [x, z], dir, h, w })
const bump = (x, z, r, h) => ({ k: "bump", p: [x, z], r, h })
const ridge = (a, b, h, w) => ({ k: "ridge", a, b, h, w })

/** The point `s` metres along the line from the tee through the fairway's spine. */
function along(spine, s) {
  let prev = [0, 0]
  for (const p of spine) {
    const l = Math.hypot(p[0] - prev[0], p[1] - prev[1])
    if (s <= l) return [prev[0] + ((p[0] - prev[0]) * s) / l, prev[1] + ((p[1] - prev[1]) * s) / l]
    s -= l
    prev = p
  }
  return prev
}

function linksHole(o) {
  const rnd = prng(o.number * 7919)
  const g = o.green
  const L = g.c[0]
  const fw = o.fw ?? [
    [L - 50, g.c[1] * 0.6],
    [L - g.rx + 2, g.c[1]],
  ]
  const w = o.w ?? [16, 22]
  const toward = o.par === 3 ? g.c : fw[0]
  const dl = Math.hypot(toward[0], toward[1])
  const at = (d) => [(toward[0] * d) / dl, (toward[1] * d) / dl]
  const e = o.teeElev ?? [3.2, 2.9, 2.6]
  const [md, fd] = o.par === 3 ? [14, 34] : [20, 55]

  const mounds = []
  const ridgeOfDunes = (sgn, d) => {
    for (let x = -30; x < L + 70; x += 80 + rnd() * 15) {
      mounds.push({ p: [x, sgn * (d + (rnd() - 0.5) * 12)], h: 5 + rnd() * 2.5, r: 15 + rnd() * 4, stretch: 2 + rnd() * 0.6, rot: (rnd() - 0.5) * 20 })
    }
  }
  const water = []
  const zs = [...fw, g.c].map((p) => p[1])
  let lo = Math.min(...zs) - 95
  let hi = Math.max(...zs) + 95
  if (o.sea) {
    const s = o.sea === "right" ? 1 : -1
    const d = o.seaD ?? 108
    // The sea runs on past the far terrain (4 km round the green), so no end of it shows; the
    // sim wanders its shore into bays and points (PreparedWater::sdf).
    water.push({ shape: poly(s > 0 ? rect(-4000, d, L + 4000, d + 4000) : rect(-4000, -d - 4000, L + 4000, -d)), level: -1.2, depth: 3, bank: 14, sea: true })
    ridgeOfDunes(s, d - 34)
    if (s > 0) hi = Math.min(hi, d - 26)
    else lo = Math.max(lo, -d + 26)
  }
  for (const side of o.dunes ?? []) ridgeOfDunes(side === "right" ? 1 : -1, o.duneD ?? 84)
  for (const [x, z, h, r, stretch = 1, rot = 0] of o.humps ?? []) mounds.push({ p: [x, z], h, r, stretch, rot })

  const hole = {
    number: o.number,
    par: o.par,
    name: o.name,
    tees: [
      { c: [0, 0], elev: e[0], name: "back" },
      { c: at(o.medal ?? md), elev: e[1], name: "medal" },
      { c: at(o.forward ?? fd), elev: e[2], name: "forward", len: 10, wid: 8 },
    ],
    green: { c: g.c, rx: g.rx, rz: g.rz, rot: g.rot ?? 0, wob: g.wob ?? 0.07, seed: o.number * 3 + 1, elev: g.elev, tilt: g.tilt, bank: g.bank ?? 8, features: g.f },
    pins: o.pins,
    fairways: [{ spine: fw, width: w }],
    bunkers: (o.pots ?? []).map(([x, z, r = 2.4, depth], i) => pot([x, z], r, o.number * 10 + i + 1, depth ? { depth } : {})),
    water,
    forests: (o.gorse ?? []).map(([x, z, rx, rz], i) => ({
      shape: blob([x, z], rx, rz, { wob: 0.22, seed: o.number * 10 + i }),
      kind: "Bush",
      spacing: 5.5,
      h: [1.1, 2.2],
      seed: o.number * 10 + i,
      fill: 0.55,
    })),
    mounds,
    base: { elev: o.base ?? 1.8, amp: o.amp ?? 1.1, scale: 30, seed: 100 + o.number },
    bounds: rect(-60, lo, L + 80, hi),
    rough: o.rough ?? 15,
    ...(o.par === 3 ? {} : { aim: o.aim ?? along(fw, Math.min(235, 0.7 * L)) }),
  }
  return turnHole(hole, o.heading ?? 0)
}

// The rest of Gannet Head. The outward nine runs along the shore with the sea on the
// right; the inward nine turns for home on the inland side, so the wind that helped going
// out is in your face coming back. Lengths are from the back tee.
const gannetRest = [
  linksHole({
    number: 2, par: 4, name: "Marram", heading: -15, sea: "right", seaD: 112,
    // 428 yd. The shore bends right with the fairway; the pots on the left of the landing
    // area are the price of the safe line, and a back ridge splits the green in two.
    green: { c: [388, 22], rx: 16, rz: 12, rot: 8, elev: 2.5, tilt: [1.8, 0.6],
      f: [front(-11, 0, 180, 0.3, 3), bump(-2, -5, 3, 0.16), ridge([4, -8], [6, 6], 0.14, 2.2)] },
    pins: [[-5, -3], [8, 3], [2, 6], [9, -5]],
    fw: [[44, 0], [150, 2], [240, 8], [320, 16], [370, 20]], w: [26, 32, 34, 28, 22],
    pots: [[228, -14], [246, -10, 2.2], [262, -16, 2.0], [330, 8, 2.3], [376, 6, 2.6], [382, 36, 2.6]],
    gorse: [[140, -60, 70, 12], [300, -52, 40, 11]],
    humps: [[110, -22, 1.5, 8, 1.5, 10], [205, 28, 1.3, 8], [290, -26, 1.6, 7], [350, 40, 1.4, 6, 1.4, 25]],
    teeElev: [3.6, 3.2, 2.7],
  }),
  linksHole({
    number: 3, par: 3, name: "Gannet’s Nest", heading: 10, sea: "right", seaD: 92,
    // 168 yd to a green on a dune shelf above the beach. It leans toward the sea; the pots
    // short-left catch the bail-out.
    green: { c: [152, 6], rx: 14, rz: 11, rot: -10, elev: 4.2, tilt: [1.0, -1.2], bank: 9,
      f: [front(-10, 0, 180, 0.35, 2.8), bump(3, -5, 3.2, 0.15), tier(2, 0, 0, 0.3, 2.2)] },
    pins: [[-4, 2], [6, -3], [7, 4], [-2, -5]],
    fw: [[100, 2], [136, 4]], w: [16, 22],
    pots: [[128, -12, 2.3], [136, -18, 2.0], [140, 18, 2.2], [168, -10, 2.0]],
    gorse: [[70, -40, 30, 10]],
    humps: [[150, 6, 1.6, 18, 1.2, 0]],
    teeElev: [5.0, 4.6, 4.0], base: 2.2,
  }),
  linksHole({
    number: 4, par: 5, name: "Long Spit", heading: -10, sea: "right", seaD: 115,
    // 545 yd. A line of cross pots at 300 m decides the second shot: carry them and the
    // green is open, lay up and the pitch comes over a false front onto a two-level green.
    green: { c: [495, -12], rx: 17, rz: 14, rot: 20, elev: 2.2, tilt: [1.2, 0.5],
      f: [front(-13, 0, 180, 0.3, 3), bump(-4, 6, 4, 0.18), ridge([2, -9], [9, 3], 0.15, 2.5), tier(7, 0, 10, 0.32, 2.4)] },
    pins: [[-6, -2], [10, -3], [0, 7], [11, 5]],
    fw: [[48, 0], [160, 4], [260, 6], [300, 2], [380, -6], [450, -12], [478, -12]], w: [28, 34, 36, 30, 32, 28, 22],
    pots: [[262, -16], [300, -6, 2.6], [305, 10], [292, 22, 2.2], [420, 4, 2.3], [470, -30], [480, 6, 2.5]],
    gorse: [[130, -62, 80, 12], [380, -58, 70, 12]],
    humps: [[120, 24, 1.4, 8, 1.6, -15], [200, -26, 1.7, 8], [350, 24, 1.5, 7, 1.4, 20], [440, -28, 1.6, 7]],
    base: 1.6,
  }),
  linksHole({
    number: 5, par: 4, name: "Blind Hill", heading: -35, dunes: ["left", "right"], duneD: 80,
    // 360 yd through a valley of dunes. A dune ridge crosses the drive at 150 m and hides
    // the landing area: the yardage book and the aim post are how you play it.
    green: { c: [326, -14], rx: 15, rz: 13, rot: -15, elev: 2.6, tilt: [1.5, 0],
      f: [front(-11, 0, 180, 0.25, 2.5), ridge([-3, -10], [4, 9], 0.16, 2.4), bump(6, -4, 3, 0.14)] },
    pins: [[-5, 4], [7, -5], [3, 6], [-2, -6]],
    fw: [[40, 0], [130, -2], [210, -6], [280, -12], [312, -14]], w: [28, 30, 34, 28, 22],
    pots: [[215, 12], [228, -20, 2.2], [300, -32, 2.3], [312, 2]],
    gorse: [[180, -48, 60, 11], [270, 44, 40, 10]],
    humps: [[150, 0, 4.0, 13, 2.6, 90], [95, -24, 1.5, 8], [255, 22, 1.6, 8, 1.4, 10]],
    base: 2.0,
  }),
  linksHole({
    number: 6, par: 4, name: "Haar", heading: 5, sea: "right", seaD: 104,
    // 445 yd, and the green runs away from you: open at the front for a running approach,
    // falling to a lower back tier that a flown approach skips into.
    green: { c: [404, 10], rx: 18, rz: 13, rot: 5, elev: 2.3, tilt: [-0.8, 1.0],
      f: [bump(-6, -4, 4, 0.2), ridge([0, -9], [2, 9], 0.12, 3), tier(8, 0, 0, -0.3, 2.6)] },
    pins: [[-7, 2], [6, -5], [10, 4], [0, 6]],
    fw: [[46, 0], [160, -2], [260, 2], [340, 8], [390, 10]], w: [28, 32, 30, 24, 22],
    pots: [[250, -14, 2.3], [268, 16], [282, -10, 2.0], [360, -8], [388, 28, 2.3]],
    gorse: [[200, -60, 90, 12]],
    humps: [[140, 24, 1.5, 8], [320, -24, 1.7, 8, 1.4, 20], [370, 30, 1.3, 6]],
    base: 1.7,
  }),
  linksHole({
    number: 7, par: 3, name: "Whin", heading: -25, dunes: ["right"], duneD: 76,
    // 205 yd along a bank of gorse (whin) on the left; the pots wait on the right.
    green: { c: [186, -4], rx: 15, rz: 12, elev: 2.6, tilt: [1.4, -0.4],
      f: [front(-11, 0, 180, 0.3, 3), bump(2, 4, 3.5, 0.16), ridge([-5, -6], [6, -2], 0.12, 2)] },
    pins: [[-5, 3], [7, -3], [4, 5], [-1, -6]],
    fw: [[130, -2], [168, -4]], w: [18, 24],
    pots: [[160, 14], [172, 18, 2.2], [194, 16, 2.0], [168, -16, 2.2]],
    gorse: [[100, -34, 60, 12], [190, -32, 22, 8]],
    base: 1.9,
  }),
  linksHole({
    number: 8, par: 4, name: "Short Cut", heading: 20, sea: "right", seaD: 96,
    // 330 yd toward the shore. A long hitter can reach the green, through a gauntlet of
    // six pots and a false front onto a small, quick green.
    green: { c: [300, 8], rx: 13, rz: 11, rot: 10, elev: 2.8, tilt: [1.6, -0.6],
      f: [front(-9, 0, 180, 0.38, 2.4), bump(3, -4, 2.8, 0.18), tier(1, 0, 30, 0.3, 2)] },
    pins: [[-4, 2], [6, -3], [5, 4], [-1, -4]],
    fw: [[42, 0], [140, -4], [220, -2], [270, 4], [288, 6]], w: [28, 32, 34, 26, 20],
    pots: [[200, 10, 2.3], [232, -12, 2.1], [262, 16, 2.3], [278, -8], [292, 22, 2.2], [312, -10, 2.0]],
    gorse: [[120, -50, 50, 11]],
    humps: [[100, 22, 1.4, 7], [180, -22, 1.6, 8]],
    base: 2.0,
  }),
  linksHole({
    number: 9, par: 5, name: "Far End", heading: -5, sea: "right", seaD: 110,
    // 520 yd to the far end of the links, a green in an amphitheatre of dunes.
    green: { c: [472, -6], rx: 18, rz: 15, rot: -8, elev: 2.6, tilt: [1.0, 1.0],
      f: [front(-13, 0, 180, 0.28, 3.2), tier(4, 0, 350, 0.36, 2.6), bump(-5, -7, 3.4, 0.15), ridge([-2, 6], [9, 8], 0.12, 2)] },
    pins: [[-6, 4], [9, -6], [11, 4], [0, -8]],
    fw: [[48, 0], [170, 6], [280, 4], [360, -2], [430, -6], [454, -6]], w: [28, 34, 36, 30, 28, 22],
    pots: [[255, -12], [270, 18, 2.2], [372, 10], [384, -14, 2.2], [456, -26], [462, 14, 2.6]],
    gorse: [[150, -58, 80, 12], [330, -56, 60, 11]],
    humps: [[515, -6, 5, 16, 2.5, 90], [505, -44, 4, 14, 2, 40], [508, 34, 4.5, 14, 2, -40]],
  }),
  linksHole({
    number: 10, par: 4, name: "Homeward", heading: 180,
    // 400 yd, turning for home between banks of gorse. The green's spine runs front to
    // back, so the pin side matters more than the distance.
    green: { c: [364, 4], rx: 16, rz: 13, elev: 2.8, tilt: [1.4, 0.4],
      f: [front(-12, 0, 180, 0.3, 3), ridge([-2, -9], [-1, 9], 0.14, 2.4), bump(7, 5, 3, 0.16)] },
    pins: [[-6, -3], [8, -2], [6, 6], [-3, 6]],
    fw: [[44, 0], [150, 2], [240, 0], [320, 2], [348, 4]], w: [28, 32, 34, 28, 22],
    pots: [[232, -16, 2.3], [246, 18], [330, -14, 2.3], [352, 20]],
    gorse: [[160, -48, 100, 13], [180, 50, 100, 13], [380, -40, 30, 10]],
    humps: [[120, -24, 1.4, 8], [280, 24, 1.6, 8]],
    base: 2.4,
  }),
  linksHole({
    number: 11, par: 3, name: "Narrow Neck", heading: 200,
    // 175 yd to a long, thin green set on the diagonal: the right club depends on the pin.
    green: { c: [158, 2], rx: 20, rz: 9, rot: 25, elev: 2.8, tilt: [1.2, -0.8],
      f: [front(-14, -4, 200, 0.25, 2.5), tier(4, 2, 25, 0.34, 2.2), bump(-6, 1, 3, 0.12)] },
    pins: [[-8, -3], [9, 4], [2, 1], [12, 6]],
    fw: [[104, 0], [140, 0]], w: [16, 20],
    pots: [[136, -12, 2.2], [146, 14], [168, -10, 2.0], [174, 18, 2.2]],
    gorse: [[80, -36, 40, 10], [80, 36, 40, 10]],
    base: 2.2,
  }),
  linksHole({
    number: 12, par: 4, name: "Bents", heading: 170, sea: "left", seaD: 112,
    // 440 yd back along the shore, the sea on the left now and the wind with it.
    green: { c: [400, -16], rx: 17, rz: 13, rot: -10, elev: 2.5, tilt: [1.6, 0.6],
      f: [front(-12, 0, 180, 0.35, 3), bump(2, 6, 3.6, 0.16), ridge([-6, -6], [6, -9], 0.13, 2.2), tier(6, 0, 0, 0.28, 2.4)] },
    pins: [[-6, 2], [8, -4], [3, 6], [10, 3]],
    fw: [[46, 0], [160, -4], [260, -10], [340, -14], [384, -16]], w: [28, 34, 34, 28, 22],
    pots: [[240, 12], [256, -26, 2.3], [350, 4, 2.2], [372, -34], [388, 2, 2.5]],
    gorse: [[200, 56, 100, 12]],
    humps: [[140, -26, 1.6, 8], [300, 22, 1.5, 8, 1.4, 15]],
    base: 1.9,
  }),
  linksHole({
    number: 13, par: 5, name: "Long Walk", heading: 190, dunes: ["left"], duneD: 80,
    // 560 yd. A nest of three cross pots at 300 m turns the second shot into a decision.
    green: { c: [508, 10], rx: 16, rz: 14, rot: 15, elev: 2.6, tilt: [1.2, -0.6],
      f: [front(-12, 0, 180, 0.32, 3), tier(3, -2, 340, 0.3, 2.4), bump(-4, 6, 3.2, 0.15), ridge([5, 2], [10, 9], 0.12, 2)] },
    pins: [[-6, 2], [8, -5], [2, 7], [10, 4]],
    fw: [[48, 0], [170, -6], [290, -4], [360, 4], [440, 8], [492, 10]], w: [28, 34, 36, 28, 32, 22],
    pots: [[250, -22, 2.3], [262, 12, 2.2], [300, -10], [312, 2, 2.6], [318, 14, 2.2], [490, -8], [500, 28], [526, 22, 2.0]],
    gorse: [[200, 48, 120, 13], [420, 46, 60, 11]],
    base: 2.2,
  }),
  linksHole({
    number: 14, par: 4, name: "Kittiwake", heading: 200, dunes: ["right"], duneD: 84,
    // 375 yd, a dogleg left around gorse. Cut the corner over the two pots and the green
    // is a pitch; play away from them and it is a mid-iron.
    green: { c: [338, -30], rx: 15, rz: 13, rot: -20, elev: 2.7, tilt: [1.5, 0],
      f: [front(-11, 2, 170, 0.3, 2.8), bump(4, 4, 3, 0.16), ridge([-6, -7], [2, -10], 0.12, 2)] },
    pins: [[-5, 3], [7, -4], [4, 6], [-1, -6]],
    fw: [[44, 0], [150, 0], [230, -6], [300, -22], [326, -28]], w: [28, 34, 32, 26, 20],
    pots: [[236, -30, 2.6], [250, -24, 2.2], [262, 14], [318, -46, 2.3], [330, -10]],
    gorse: [[200, -70, 70, 14], [120, 46, 70, 11]],
    humps: [[100, -24, 1.5, 8], [280, 18, 1.4, 7]],
    base: 2.3,
  }),
  linksHole({
    number: 15, par: 4, name: "Spindrift", heading: 175, sea: "left", seaD: 100,
    // 455 yd along the beach, the longest par 4 and the one the wind decides.
    green: { c: [414, 6], rx: 17, rz: 14, rot: 5, elev: 2.4, tilt: [1.2, 0.8],
      f: [front(-13, 0, 180, 0.3, 3), tier(2, 0, 0, 0.34, 2.4), bump(-5, -6, 3.4, 0.14), ridge([6, -8], [10, 6], 0.12, 2)] },
    pins: [[-7, 3], [8, -6], [9, 5], [-2, -7]],
    fw: [[46, 0], [170, -4], [270, 0], [350, 4], [398, 6]], w: [28, 32, 34, 28, 22],
    pots: [[262, -14], [274, 16], [288, -8, 2.0], [370, 20, 2.3], [394, -12, 2.5], [430, 24, 2.2]],
    gorse: [[200, 56, 110, 12]],
    humps: [[140, 24, 1.5, 8], [330, -24, 1.6, 8]],
  }),
  linksHole({
    number: 16, par: 3, name: "Ring of Pots", heading: 190,
    // 150 yd to a crowned green ringed by seven pots. Miss it anywhere and you are in one.
    green: { c: [136, 0], rx: 14, rz: 12, elev: 2.9, tilt: [0.8, 0.6],
      f: [bump(0, 0, 4.5, 0.22), ridge([-8, 5], [6, 8], 0.1, 2), front(-10, 0, 180, 0.3, 2.4)] },
    pins: [[-5, -5], [6, 4], [5, -5], [-4, 6]],
    fw: [[86, 0], [118, 0]], w: [16, 22],
    pots: [[122, -14, 2.2], [134, -18, 2.0], [150, -14, 2.2], [156, 0, 2.0], [150, 14, 2.2], [134, 18, 2.0], [121, 15, 2.2]],
    gorse: [[60, -36, 40, 10], [60, 36, 40, 10]],
    base: 2.4,
  }),
  linksHole({
    number: 17, par: 5, name: "Long Haul", heading: 185,
    // 530 yd between gorse, a three-shot hole into the wind on most days.
    green: { c: [482, -8], rx: 18, rz: 13, rot: -10, elev: 2.6, tilt: [1.4, -0.5],
      f: [front(-13, 0, 180, 0.32, 3), tier(5, 0, 350, 0.32, 2.4), bump(-4, 5, 3.4, 0.16), ridge([-2, -8], [8, -6], 0.12, 2)] },
    pins: [[-7, 2], [9, -4], [10, 4], [0, 6]],
    fw: [[48, 0], [170, 4], [290, 2], [370, -4], [440, -8], [464, -8]], w: [28, 34, 34, 28, 30, 22],
    pots: [[258, 14], [270, -18], [350, -10, 2.2], [362, 12, 2.3], [462, -26], [466, 12], [500, 16, 2.0]],
    gorse: [[190, -52, 110, 13], [190, 52, 110, 13]],
    humps: [[120, 24, 1.4, 8], [320, -24, 1.6, 8]],
    base: 2.2,
  }),
  linksHole({
    number: 18, par: 4, name: "Hollow", heading: 180,
    // 410 yd home. The widest fairway on the course, and a deep grass hollow in front of
    // the green that swallows anything short.
    green: { c: [372, 0], rx: 19, rz: 15, elev: 2.8, tilt: [1.0, 0.4],
      f: [tier(4, 0, 0, 0.3, 3), bump(-6, -6, 3.6, 0.14), ridge([-4, 8], [10, 6], 0.12, 2.4)] },
    pins: [[-7, 3], [9, -5], [10, 5], [0, -8]],
    fw: [[44, 0], [150, 0], [250, 2], [330, 0], [356, 0]], w: [34, 40, 42, 36, 30],
    pots: [[240, -24], [252, 26, 2.2], [380, -24, 2.2]],
    gorse: [[120, -56, 80, 12], [130, 56, 80, 12]],
    humps: [[344, 0, -1.6, 9, 1.8, 90], [200, -26, 1.4, 8]],
    base: 2.4,
  }),
]

gannetHead.holes.push(...gannetRest)

// ---------------------------------------------------------------------------------------
// The sim's natural ground, ported exactly from crates/sim/src/course.rs (the base plane,
// the mounds and the seeded undulation, calmer on fairways). The inland courses sit their
// greens, tees and ponds on it: a green is raised a little above its own ground, a pond's
// surface sits just below the lowest point of its banks, so nothing floats or sinks.
// ---------------------------------------------------------------------------------------

const M64 = (1n << 64n) - 1n
const u64 = (v) => BigInt.asUintN(64, BigInt(v))
const wmul = (a, b) => (a * b) & M64

function splitmix(st) {
  st.s = (st.s + 0x9e3779b97f4a7c15n) & M64
  let z = st.s
  z = wmul(z ^ (z >> 30n), 0xbf58476d1ce4e5b9n)
  z = wmul(z ^ (z >> 27n), 0x94d049bb133111ebn)
  return z ^ (z >> 31n)
}

function seedOf(parts) {
  const st = { s: 0x6d61676e75730001n }
  let out = 0n
  for (const p of parts) {
    st.s ^= wmul(u64(p), 0xd6e8feb86659fd93n)
    out = splitmix(st)
  }
  return out
}

function hashStr(s) {
  let h = 0xcbf29ce484222325n
  for (const b of Buffer.from(s, "utf8")) h = wmul(h ^ BigInt(b), 0x100000001b3n)
  return h
}

function lattice(seed, ix, iz) {
  let h = seed ^ wmul(u64(ix), 0x9e3779b97f4a7c15n) ^ wmul(u64(iz), 0xc2b2ae3d27d4eb4fn)
  h ^= h >> 30n
  h = wmul(h, 0xbf58476d1ce4e5b9n)
  h ^= h >> 27n
  h = wmul(h, 0x94d049bb133111ebn)
  h ^= h >> 31n
  return Number(h >> 11n) * (1 / 9007199254740992) * 2 - 1
}

const quintic = (t) => t * t * t * (t * (t * 6 - 15) + 10)
const lerp = (a, b, t) => a + (b - a) * t
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

function vnoise(seed, x, z) {
  const fx = Math.floor(x)
  const fz = Math.floor(z)
  const tx = quintic(x - fx)
  const tz = quintic(z - fz)
  const a = lattice(seed, fx, fz)
  const b = lattice(seed, fx + 1, fz)
  const c = lattice(seed, fx, fz + 1)
  const d = lattice(seed, fx + 1, fz + 1)
  return lerp(lerp(a, b, tx), lerp(c, d, tx), tz)
}

function fbm(seed, x, z) {
  let amp = 0.5
  let f = 1
  let s = 0
  for (let o = 0; o < 4; o++) {
    s += amp * vnoise((seed + BigInt(o * 0x51ed)) & M64, x * f, z * f)
    f *= 2.03
    amp *= 0.5
  }
  return s
}

function segDist(p, a, b) {
  const ab = [b[0] - a[0], b[1] - a[1]]
  const l2 = ab[0] * ab[0] + ab[1] * ab[1]
  const t = l2 > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / l2)) : 0
  return [Math.hypot(p[0] - a[0] - ab[0] * t, p[1] - a[1] - ab[1] * t), t]
}

function fairwaySdf(h, p) {
  let best = 1e9
  for (const f of h.fairways) {
    const n = f.width.length
    for (let i = 0; i + 1 < f.spine.length; i++) {
      const [d, t] = segDist(p, f.spine[i], f.spine[i + 1])
      best = Math.min(best, d - lerp(f.width[Math.min(i, n - 1)], f.width[Math.min(i + 1, n - 1)], t) * 0.5)
    }
  }
  return best
}

/** Ground height before tees, green, bunkers and water are cut in. */
function natural(courseSeed, h, [x, z]) {
  const b = h.base
  let y = (b.elev ?? 0) + (b.tilt?.[0] ?? 0) * x + (b.tilt?.[1] ?? 0) * z
  for (const m of h.mounds) {
    const a = rad(m.rot ?? 0)
    const ra = m.r * Math.max(m.stretch ?? 1, 0.05)
    const rb = m.r
    const dx = x - m.p[0]
    const dz = z - m.p[1]
    const reach = 3.2 * Math.max(ra, rb)
    if (Math.abs(dx) > reach || Math.abs(dz) > reach) continue
    const u = dx * Math.cos(a) + dz * Math.sin(a)
    const v = -dx * Math.sin(a) + dz * Math.cos(a)
    y += m.h * Math.exp(-((u * u) / (ra * ra) + (v * v) / (rb * rb)))
  }
  if (b.amp) {
    const mask = 1 - smooth(-2, 6, fairwaySdf(h, [x, z]))
    const seed = seedOf([courseSeed, h.number, b.seed ?? 0])
    const sc = b.scale ?? 60
    y += b.amp * fbm(seed, x / sc, z / sc) * (1 - 0.55 * mask)
  }
  return y
}

/** The authored green surface, relative to its centre height (for the pin lint). */
function greenRel(g, q) {
  let y = 0.01 * (g.tilt[0] * q[0] + g.tilt[1] * q[1])
  for (const f of g.features) {
    if (f.k === "bump") y += f.h * Math.exp(-((q[0] - f.p[0]) ** 2 + (q[1] - f.p[1]) ** 2) / (f.r * f.r))
    else if (f.k === "ridge") y += f.h * Math.exp(-(segDist(q, f.a, f.b)[0] ** 2) / (f.w * f.w))
    else {
      const a = rad(f.dir)
      const s = (q[0] - f.p[0]) * Math.cos(a) + (q[1] - f.p[1]) * Math.sin(a)
      y += f.k === "tier" ? f.h * smooth(-0.5 * f.w, 0.5 * f.w, s) : -f.h * smooth(0, f.w, s)
    }
  }
  return y
}

/** Rough signed distance to an ellipse (negative inside), good enough to lint overlaps. */
function ellipseSdf(c, rx, rz, rotDeg, p) {
  const a = rad(rotDeg)
  const dx = p[0] - c[0]
  const dz = p[1] - c[1]
  const u = dx * Math.cos(a) + dz * Math.sin(a)
  const v = -dx * Math.sin(a) + dz * Math.cos(a)
  return (Math.hypot(u / rx, v / rz) - 1) * Math.min(rx, rz)
}

function outline(s, n = 24, k = 1) {
  const a = rad(s.rot ?? 0)
  const pts = []
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2
    const u = Math.cos(t) * s.rx * k
    const v = Math.sin(t) * s.rz * k
    pts.push([s.c[0] + u * Math.cos(a) - v * Math.sin(a), s.c[1] + u * Math.sin(a) + v * Math.cos(a)])
  }
  return pts
}

// ---------------------------------------------------------------------------------------
// The inland holes. Same frame as the links helper: authored along +x from the back tee
// at [0, 0], +z to the right, then turned to the heading. What a heath and a desert hole
// share is drawn here: tees on the opening line (lifted on a perch where the hole asks
// for one), flashed bunkers, ponds that sit in their ground, and the woods or desert
// growth that line the hole in bands following its routing. Everything that makes a hole
// itself is in its own entry: the green and every contour, the pins, the fairway, the
// bunkers, the water and the ground's lean.
// ---------------------------------------------------------------------------------------

function lineLen(pts) {
  let l = 0
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  return l
}

function pointAt(pts, s) {
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
    if (s <= l || i === pts.length - 1) {
      const t = s / l
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]
    }
    s -= l
  }
  return pts[pts.length - 1]
}

/** A band beside the routing line, `d0` to `d1` metres out on one side, from s0 to s1. */
function band(line, s0, s1, d0, d1, side, step = 20) {
  const inner = []
  const outer = []
  for (let s = s0; ; s += step) {
    const t = Math.min(s, s1)
    const p = pointAt(line, t)
    const a = pointAt(line, Math.max(0, t - 4))
    const b = pointAt(line, t + 4)
    const l = Math.hypot(b[0] - a[0], b[1] - a[1])
    const n = [(-(b[1] - a[1]) / l) * side, ((b[0] - a[0]) / l) * side]
    inner.push([p[0] + n[0] * d0, p[1] + n[1] * d0])
    outer.push([p[0] + n[0] * d1, p[1] + n[1] * d1])
    if (t >= s1) break
  }
  return poly([...inner, ...outer.reverse()])
}

const HEATH = {
  courseId: "ling-common",
  rough: 9,
  raise: 0.5,
  bunker: { wob: 0.24, depth: 0.95, edge: 1.8, lip: 0.08 },
  base: { elev: 40, amp: 2.4, scale: 70 },
  teeRaise: [0.8, 0.7, 0.5],
}

const DESERT = {
  courseId: "caliche-wash",
  rough: 5,
  raise: 0.8,
  bunker: { wob: 0.18, depth: 0.85, edge: 1.5, lip: 0.05 },
  base: { elev: 0, amp: 1.5, scale: 50 },
  teeRaise: [0.9, 0.8, 0.6],
}

/** Pine and birch: the heath's woods stand back beyond a strip of heather. */
function heathWoods(o, line, hw) {
  const total = lineLen(line)
  const forests = []
  const areas = []
  const d0 = hw + HEATH.rough + (o.heatherStrip ?? 16)
  const spec = o.woods ?? [
    [-1, 0, total, "Pine"],
    [1, 0, total, "Pine"],
  ]
  spec.forEach(([side, s0, s1, kind, a = d0, b = 112, fill], i) => {
    const pine = kind === "Pine"
    const shape = band(line, s0, Math.min(s1, total), a, b, side)
    forests.push({
      shape,
      kind,
      spacing: pine ? 8.5 : 7,
      h: pine ? [13, 24] : kind === "Birch" ? [9, 16] : [12, 20],
      seed: o.number * 20 + i,
      fill: fill ?? (pine ? 0.62 : 0.55),
    })
    // Needles under the pines: a ball that runs in sits on pine straw, not heather.
    if (pine) areas.push({ shape: band(line, s0, Math.min(s1, total), a - 3, b, side), surface: "PineStraw" })
  })
  return { forests, areas }
}

/** Creosote, saguaro and palo verde scattered through the desert either side. */
function desertGrowth(o, line, hw, toward, fw0) {
  const total = lineLen(line)
  const d0 = hw + DESERT.rough + 3
  const forests = []
  const kinds = [
    ["Bush", 7.5, [0.7, 1.6], 0.2],
    ["Cactus", 15, [3.5, 9], 0.28],
    ["Desert", 13, [3.5, 7], 0.22],
  ]
  for (const side of [-1, 1]) {
    kinds.forEach(([kind, spacing, h, fill], i) => {
      forests.push({ shape: band(line, 0, total, d0, 112, side), kind, spacing, h, seed: o.number * 20 + i * 2 + (side > 0 ? 1 : 0), fill })
    })
  }
  // Low growth in the carry from the tee: nothing tall enough to catch a drive.
  if (fw0 > 90) {
    const ang = (Math.atan2(toward[1], toward[0]) * 180) / Math.PI
    const dl = Math.hypot(toward[0], toward[1])
    const mid = (40 + fw0 - 22) / 2
    forests.push({
      shape: blob([(toward[0] * mid) / dl, (toward[1] * mid) / dl], (fw0 - 62) / 2, 24, { rot: ang, wob: 0.2, seed: o.number }),
      kind: "Bush",
      spacing: 7,
      h: [0.5, 1.2],
      seed: o.number * 20 + 9,
      fill: 0.22,
    })
  }
  return { forests, areas: [] }
}

/** A distant range to the north-east of every green: the same skyline from every hole. */
function range(gc, seed) {
  const r = prng(seed)
  const peaks = [
    [12, 3300, 210, 480],
    [28, 2950, 300, 560],
    [44, 3150, 250, 500],
    [58, 2850, 330, 620],
    [74, 3250, 230, 520],
    [92, 3450, 180, 460],
    [318, 3600, 170, 560],
  ]
  return peaks.map(([bearing, dist, h, rr]) => {
    const b = rad(bearing)
    return { p: [gc[0] + Math.sin(b) * dist, gc[1] - Math.cos(b) * dist], h: h * (0.9 + 0.2 * r()), r: rr, stretch: 1.8, rot: bearing }
  })
}

const lints = []

function inlandHole(o, S, courseSeed) {
  const g = o.green
  const L = g.c[0]
  const fws = []
  if (o.fw !== null) fws.push({ spine: o.fw ?? [[L - 40, g.c[1]], [L - g.rx + 2, g.c[1]]], width: o.w ?? [16, 22] })
  if (o.fw2) fws.push({ spine: o.fw2, width: o.w2 })
  const toward = o.par === 3 || !fws.length ? g.c : fws[0].spine[0]
  const dl = Math.hypot(toward[0], toward[1])
  const at = (d) => [(toward[0] * d) / dl, (toward[1] * d) / dl]
  const [md, fd] = o.par === 3 ? [14, 34] : [20, 55]
  const medal = at(o.medal ?? md)
  const fwd = at(o.forward ?? fd)

  // The routing line, run on 40 m behind the tee and 70 m past the green, carries the woods.
  const spine = o.par === 3 ? [] : fws.flatMap((f) => f.spine)
  const route = [[0, 0], ...spine, g.c]
  const last = route[route.length - 2]
  const dir = [g.c[0] - last[0], g.c[1] - last[1]]
  const dlen = Math.hypot(dir[0], dir[1])
  const line = [[(-toward[0] * 40) / dl, (-toward[1] * 40) / dl], ...route, [g.c[0] + (dir[0] * 70) / dlen, g.c[1] + (dir[1] * 70) / dlen]]
  const hw = Math.max(...fws.flatMap((f) => f.width), 24) / 2
  const growth = S === HEATH ? heathWoods(o, line, hw) : desertGrowth(o, line, hw, toward, fws.length ? Math.hypot(...fws[0].spine[0]) : 0)

  const mounds = (o.humps ?? []).map(([x, z, h, r, stretch = 1, rot = 0]) => ({ p: [x, z], h, r, stretch, rot }))
  if (o.perch) {
    // A tee perch: a long, broad rise under the back and medal tees.
    const c = at((o.medal ?? md) / 2)
    mounds.push({ p: c, h: o.perch, r: 20 + (o.medal ?? md) / 2, stretch: 1.5, rot: (Math.atan2(toward[1], toward[0]) * 180) / Math.PI })
  }
  const areas = [...growth.areas]
  for (const [a, b, r] of o.washes ?? []) {
    // A dry wash: a sandy channel cut a metre and more into the desert floor.
    areas.push({ shape: cap(a, b, r), surface: "Waste" })
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / (r * 3)))
    const rot = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI
    for (let i = 0; i <= n; i++) mounds.push({ p: [lerp(a[0], b[0], i / n), lerp(a[1], b[1], i / n)], h: -1.3, r: r * 0.9, stretch: 1.6, rot })
  }
  for (const [shape, surface] of o.areas ?? []) areas.push({ shape, surface })

  const zs = [...fws.flatMap((f) => f.spine), g.c].map((p) => p[1])
  const lo = Math.min(...zs, 0) - 95
  const hi = Math.max(...zs, 0) + 95
  const base = { elev: S.base.elev, tilt: o.tilt ?? [0, 0], amp: o.amp ?? S.base.amp, scale: S.base.scale, seed: 200 + o.number }

  let hole = {
    number: o.number,
    par: o.par,
    name: o.name,
    tees: [
      { c: [0, 0], elev: 0, name: "back" },
      { c: medal, elev: 0, name: "medal" },
      { c: fwd, elev: 0, name: "forward", len: 10, wid: 8 },
    ],
    green: { c: g.c, rx: g.rx, rz: g.rz, rot: g.rot ?? 0, wob: g.wob ?? 0.07, seed: o.number * 3 + 2, elev: 0, tilt: g.tilt, bank: g.bank ?? 8, features: g.f },
    pins: o.pins,
    fairways: fws,
    bunkers: (o.bunkers ?? []).map(([x, z, rx, rz, rot = 0, depth], i) => ({
      shape: blob([x, z], rx, rz, { wob: S.bunker.wob, seed: o.number * 10 + i + 1, rot }),
      depth: depth ?? S.bunker.depth,
      edge: S.bunker.edge,
      lip: S.bunker.lip,
    })),
    water: (o.ponds ?? []).map(([x, z, rx, rz, rot = 0]) => ({ shape: blob([x, z], rx, rz, { wob: 0.12, seed: o.number * 7, rot }), level: 0, depth: 1.6, bank: 4 })),
    trees: (o.trees ?? []).map(([x, z, kind, h, r]) => ({ p: [x, z], kind, h, r: r ?? h * 0.4 })),
    forests: growth.forests,
    areas,
    mounds,
    base,
    bounds: rect(-60, lo, L + 80, hi),
    rough: o.rough ?? S.rough,
    ...(o.par === 3 ? {} : { aim: o.aim ?? along(fws[0].spine, Math.min(235, 0.7 * L)) }),
  }
  hole = turnHole(hole, o.heading ?? 0)
  if (S === DESERT) hole.mounds.push(...range(hole.green.c, 31))

  // Sit everything on its own ground, now that the hole is turned into the world.
  const ground = (p) => natural(courseSeed, hole, p)
  const tr = o.teeRaise ?? S.teeRaise
  hole.tees.forEach((t, i) => (t.elev = ground(t.c) + tr[i]))
  hole.green.elev = ground(hole.green.c) + (g.raise ?? S.raise)
  for (const w of hole.water) w.level = Math.min(...outline(w.shape, 24, 1.15).map(ground)) - 0.45

  // Lint what the eye would catch: sand or water eating a green or tee, a cup on a slope.
  const G = hole.green
  for (const [i, b] of hole.bunkers.entries()) {
    const gap = Math.min(...outline(b.shape).map((p) => ellipseSdf(G.c, G.rx, G.rz, G.rot, p)))
    if (gap < 2.5) lints.push(`${S.courseId} ${o.number}: bunker ${i} is ${gap.toFixed(1)} m from the green`)
    for (const t of hole.tees) {
      if (Math.min(...outline(b.shape).map((p) => Math.hypot(p[0] - t.c[0], p[1] - t.c[1]))) < 10) lints.push(`${S.courseId} ${o.number}: bunker ${i} crowds the ${t.name} tee`)
    }
  }
  for (const w of hole.water) {
    const gap = Math.min(...outline(w.shape).map((p) => ellipseSdf(G.c, G.rx, G.rz, G.rot, p)))
    if (gap < 7) lints.push(`${S.courseId} ${o.number}: pond is ${gap.toFixed(1)} m from the green`)
  }
  o.pins.forEach((q, i) => {
    const pq = turn(q, rad(o.heading ?? 0))
    const p = [G.c[0] + pq[0], G.c[1] + pq[1]]
    const inside = ellipseSdf(G.c, G.rx, G.rz, G.rot, p)
    const e = 0.05
    const sx = (greenRel(G, [pq[0] + e, pq[1]]) - greenRel(G, [pq[0] - e, pq[1]])) / (2 * e)
    const sz = (greenRel(G, [pq[0], pq[1] + e]) - greenRel(G, [pq[0], pq[1] - e])) / (2 * e)
    const slope = Math.hypot(sx, sz) * 100
    if (inside > -2.5) lints.push(`${S.courseId} ${o.number}: pin ${i} is ${(-inside).toFixed(1)} m inside the edge`)
    if (slope > 3.5) lints.push(`${S.courseId} ${o.number}: pin ${i} sits on ${slope.toFixed(1)}%`)
  })
  return hole
}

// ---------------------------------------------------------------------------------------
// Ling Common: heathland. Sandy, free-draining heath at 51.3°N, where the fairways are
// cut through heather and the holes are walled by Scots pine and birch. Every tee shot
// carries heather to a fairway that starts well out; the bunkers are big, flashed and
// white; the greens sit up a little on the rolling ground. This is the course marked as
// the licensed slot: when a real heathland course is signed, it replaces this one.
// ---------------------------------------------------------------------------------------

const lingSeed = hashStr("ling-common")
const lingHoles = [
  {
    number: 1, par: 4, name: "Common Gate", heading: 20, tilt: [-0.012, 0],
    // 410 yd, gently downhill off the first tee: heather to carry, a bunker each side
    // where the drive lands and a green that falls away at the front.
    green: { c: [375, 4], rx: 16, rz: 13, rot: 8, tilt: [1.8, -0.4], f: [front(-12, 0, 180, 0.3, 3), ridge([-1, -9], [2, 9], 0.14, 2.4), bump(8, 6, 3, 0.14)] },
    pins: [[-6, -3], [7, -5], [5, 2], [10, 0]],
    fw: [[140, -2], [220, -4], [290, 0], [340, 3], [361, 4]], w: [30, 34, 32, 26, 22],
    bunkers: [[245, -22, 9, 5, 15], [270, 21, 10, 6, -10], [354, -16, 7, 4, 30], [368, 25, 8, 4, -20]],
    humps: [[180, 28, 1.4, 10, 1.6, 20]],
  },
  {
    number: 2, par: 5, name: "The Firs", heading: -30,
    // 530 yd, bending right around a stand of firs. The longer the drive hugs the corner,
    // the more of the second shot opens; the green steps up at the back.
    green: { c: [478, 68], rx: 17, rz: 14, rot: 30, tilt: [1.4, 0.6], f: [front(-12, 0, 200, 0.25, 3), tier(3, 0, 20, 0.35, 2.4), bump(-5, -5, 3, 0.15)] },
    pins: [[-7, 2], [8, -4], [9, 4], [-3, -6]],
    fw: [[130, 0], [230, 2], [290, 14], [370, 40], [430, 58], [460, 64]], w: [30, 34, 30, 30, 26, 20],
    bunkers: [[305, -4, 10, 5, 60], [286, 36, 8, 5], [458, 46, 8, 4, 30], [494, 88, 7, 4]],
    humps: [[340, 76, 2.5, 18, 1.6, 30]],
  },
  {
    number: 3, par: 3, name: "Ling", heading: 60,
    // 175 yd across the heather to a green set up on a shelf, a bunker short-left, one
    // right and a pot behind for the overclub.
    green: { c: [160, 0], rx: 15, rz: 12, raise: 1.2, tilt: [1.6, 0.5], f: [front(-11, 0, 180, 0.35, 2.6), ridge([-4, -8], [5, 6], 0.15, 2.2)] },
    pins: [[-4, 4], [6, -4], [8, 1], [-6, -3]],
    fw: [[128, 0], [143, 0]], w: [14, 20],
    bunkers: [[144, -17, 7, 4, 20], [158, 20, 8, 4, -15], [183, -4, 3.5, 6, 0]],
    woods: [[-1, 0, 400, "Birch"], [1, 0, 400, "Pine"]],
  },
  {
    number: 4, par: 4, name: "Long Rise", heading: -80, tilt: [0.02, 0],
    // 430 yd and uphill all the way, so it plays nearer 450. The green tilts hard back to
    // front, toward you: below the hole is the place to be.
    green: { c: [396, 0], rx: 16, rz: 13, tilt: [2.2, 0], f: [front(-12, 0, 180, 0.35, 3), bump(5, -6, 3.4, 0.16), ridge([-6, 4], [6, 9], 0.12, 2.2)] },
    pins: [[-6, -3], [6, 2], [-2, -6], [9, -1]],
    fw: [[135, 0], [230, -3], [300, -2], [360, 0], [380, 0]], w: [30, 33, 30, 26, 22],
    bunkers: [[250, -20, 10, 5, 10], [262, 21, 7, 4], [370, -18, 8, 4, 40], [378, 20, 6, 4]],
  },
  {
    number: 5, par: 4, name: "Cross Banks", heading: 10,
    // 360 yd. Two bunkers run across the fairway at 225 m: lay up short of them, or carry
    // them to leave a flick onto a two-tier green.
    green: { c: [332, 0], rx: 14, rz: 12, rot: -10, tilt: [1.2, -1.0], f: [tier(2, 0, 350, 0.38, 2.2), bump(-6, 5, 3, 0.14), front(-10, 0, 180, 0.2, 2.4)] },
    pins: [[-6, -3], [7, -3], [6, 4], [-4, 5]],
    fw: [[120, 0], [210, 2], [245, 4], [300, 2], [318, 0]], w: [28, 30, 30, 26, 22],
    bunkers: [[225, -6, 3.5, 10, 0], [229, 15, 3, 6, 10], [315, -17, 7, 4, 30], [321, 18.5, 6, 4], [351, 11, 5, 3, 60]],
  },
  {
    number: 6, par: 3, name: "Birch Hollow", heading: 100,
    // 210 yd down into a hollow of birches. The green sits in a bowl of low banks that
    // feed a running shot in; the bunkers guard the front corners.
    green: { c: [192, 2], rx: 16, rz: 13, rot: 10, raise: 0.1, tilt: [1.0, -0.8], f: [front(-12, 0, 180, 0.25, 3), ridge([2, -9], [5, 8], 0.13, 2.4), bump(-6, 6, 3, 0.12)] },
    pins: [[-6, -3], [8, -4], [9, 5], [-4, 5]],
    fw: [[160, 2], [174, 2]], w: [16, 22],
    bunkers: [[172, -17, 8, 4, 20], [177, 20, 9, 4, -15]],
    humps: [[178, -26, 2.5, 10], [200, -26, 2.2, 9], [208, 22, 2.4, 9], [218, 2, 1.8, 10, 1.6, 90]],
    woods: [[-1, 0, 400, "Birch"], [1, 0, 400, "Birch"]],
  },
  {
    number: 7, par: 4, name: "Dog’s Leg", heading: -10,
    // 445 yd, turning left around a wood. Cut the corner over the inside bunker and the
    // second is a mid-iron; bail out right and it is a long one to a green that runs away.
    green: { c: [410, -58], rx: 16, rz: 14, rot: -25, tilt: [1.5, 0.6], f: [front(-12, 0, 160, 0.3, 3), tier(4, 0, 340, 0.3, 2.4), bump(-4, -6, 3, 0.14)] },
    pins: [[-6, 3], [9, -3], [9, 4], [-3, -7]],
    fw: [[140, 0], [240, 0], [300, -14], [360, -40], [394, -52]], w: [30, 34, 30, 26, 22],
    bunkers: [[272, 24, 10, 5, -20], [262, -26, 8, 5, 30], [392, -78, 8, 4, -30], [424, -36, 7, 4, 20]],
  },
  {
    number: 8, par: 5, name: "Heather Carry", heading: 30,
    // 510 yd, and reachable, but a band of heather crosses the fairway at 330 m: the
    // second must carry it, or stop short and pitch over.
    green: { c: [468, 0], rx: 17, rz: 13, rot: 5, tilt: [1.2, -0.6], f: [front(-12, 0, 180, 0.3, 3), ridge([0, -9], [3, 8], 0.14, 2.6), bump(8, 4, 3, 0.14)] },
    pins: [[-6, -3], [7, -5], [-5, 5], [10, 3]],
    fw: [[130, 0], [230, 2], [300, 4]], w: [30, 34, 32],
    fw2: [[356, 4], [420, 2], [450, 0]], w2: [30, 26, 22],
    areas: [[cap([328, -40], [328, 40], 9), "DeepRough"]],
    bunkers: [[250, -19, 9, 5], [258, 21, 9, 5], [445, -18, 8, 4], [450, 19, 9, 4], [492, 0, 3, 6, 0]],
  },
  {
    number: 9, par: 4, name: "Clubhouse Rise", heading: 190, tilt: [0.018, 0],
    // 400 yd, back up the hill to the clubhouse, an old oak on the right of the green.
    green: { c: [366, 2], rx: 17, rz: 13, raise: 0.9, tilt: [2.0, 0.3], f: [front(-12, 0, 180, 0.35, 3), tier(3, 0, 0, 0.33, 2.4), bump(-5, 6, 3, 0.14)] },
    pins: [[-6, -4], [8, -4], [9, 4], [-4, 6]],
    fw: [[130, 0], [220, 2], [300, 0], [348, 0]], w: [30, 34, 30, 24],
    bunkers: [[238, -20, 10, 5, 10], [348, -18, 8, 4, 30], [350, 21, 8, 4, -30]],
    trees: [[372, 34, "Oak", 17, 7]],
  },
  {
    number: 10, par: 4, name: "Long View", heading: 160, tilt: [-0.015, 0], perch: 6,
    // 420 yd from the highest tee on the course, down to a fairway that drifts right.
    green: { c: [384, 4], rx: 16, rz: 13, tilt: [1.3, -0.4], f: [front(-12, 0, 180, 0.28, 3), bump(4, -5, 3.6, 0.16), ridge([-6, 6], [6, 8], 0.12, 2)] },
    pins: [[-6, -3], [10, 1], [-4, 3], [-3, -7]],
    fw: [[140, 0], [230, 4], [300, 6], [366, 4]], w: [32, 36, 32, 24],
    bunkers: [[262, -21, 10, 5], [270, 23, 8, 5], [364, -16, 7, 4], [368, 22, 9, 4]],
  },
  {
    number: 11, par: 3, name: "Short Ling", heading: 120,
    // 155 yd to a narrow two-tier green ringed by four bunkers: the tier decides the club.
    green: { c: [142, 0], rx: 15, rz: 11, rot: 15, tilt: [1.4, 0], f: [tier(1, 0, 15, 0.45, 2.2), bump(-7, -3, 2.8, 0.14)] },
    pins: [[-6, 2], [7, -2], [8, 3], [-5, -4]],
    fw: [[110, 0], [126, 0]], w: [14, 18],
    bunkers: [[124, -15, 6, 4, 30], [128, 16, 6, 4, -30], [158, -14, 5, 3, 60], [160, 13, 5, 3, -60]],
    woods: [[-1, 0, 400, "Pine"], [1, 0, 400, "Birch"]],
  },
  {
    number: 12, par: 4, name: "Fir Lane", heading: 200,
    // 450 yd down a corridor of firs, the narrowest fairway on the course.
    green: { c: [412, 0], rx: 16, rz: 13, rot: -8, tilt: [1.6, 0.7], f: [front(-12, 0, 180, 0.3, 3), ridge([-2, -9], [2, 9], 0.14, 2.4), bump(7, -4, 3, 0.15)] },
    pins: [[-6, 4], [3, -7], [9, 4], [-5, -5]],
    fw: [[135, 0], [240, 0], [330, 2], [394, 0]], w: [28, 30, 28, 22],
    bunkers: [[258, -18, 9, 4], [276, 18, 8, 4], [392, -17, 7, 4], [396, 18, 7, 4]],
    heatherStrip: 10,
  },
  {
    number: 13, par: 5, name: "Great Heath", heading: 230,
    // 560 yd across the open heath, a bunker across the fairway at 380 m for the second.
    green: { c: [512, -16], rx: 17, rz: 14, rot: -10, tilt: [1.3, 0.4], f: [front(-13, 0, 180, 0.3, 3), tier(4, 0, 10, 0.3, 2.4), bump(-5, 6, 3, 0.14)] },
    pins: [[-7, -3], [9, -4], [9, 5], [-4, 7]],
    fw: [[140, 0], [250, 8], [330, 4], [410, -10], [470, -16], [496, -16]], w: [30, 34, 32, 30, 26, 22],
    bunkers: [[262, -14, 9, 5], [280, 28, 9, 5], [382, 2, 4, 12, 0], [492, -36, 8, 4], [498, 6, 8, 4]],
    heatherStrip: 26,
  },
  {
    number: 14, par: 4, name: "Tempter", heading: 250,
    // 340 yd. Drivable for the brave, past a pair of bunkers at 230 m to a small green
    // set between two deep ones.
    green: { c: [312, 0], rx: 13, rz: 11, rot: 10, tilt: [1.8, -0.4], f: [front(-9, 0, 180, 0.4, 2.4), bump(2, 3, 2.8, 0.18)] },
    pins: [[-3, -4], [5, -4], [6, 3], [-4, 4]],
    fw: [[120, 0], [200, -2], [260, -2], [292, 0]], w: [28, 30, 28, 22],
    bunkers: [[232, -14, 8, 4], [238, 13, 8, 4], [297, -15, 6, 4, 30, 1.2], [299, 15, 6, 4, -30, 1.2], [331, 0, 3, 5, 0]],
  },
  {
    number: 15, par: 3, name: "The Pond", heading: 210,
    // 195 yd, the course's one water hole: a pond short and right of a green that leans
    // toward it.
    green: { c: [178, -2], rx: 16, rz: 12, rot: -10, tilt: [1.0, -1.2], f: [front(-11, 0, 180, 0.25, 2.6), ridge([-2, -7], [6, 4], 0.14, 2.2)] },
    pins: [[-5, 3], [8, -3], [1, 6], [-6, -2]],
    fw: [[150, -6], [163, -6]], w: [12, 16],
    ponds: [[128, 19, 26, 13, -10]],
    bunkers: [[176, -22, 8, 4, 10], [200.5, -9, 3, 5, 0]],
  },
  {
    number: 16, par: 4, name: "Firebreak", heading: 170,
    // 435 yd along a firebreak cut through the pines, the green tilted away on its back half.
    green: { c: [400, 4], rx: 16, rz: 13, tilt: [1.5, 0.5], f: [front(-12, 0, 180, 0.3, 3), tier(2, 0, 350, 0.3, 2.4), bump(-2, 0, 3, 0.14)] },
    pins: [[-6, 3], [8, -4], [9, 4], [-5, -6]],
    fw: [[135, 0], [240, 4], [320, 6], [382, 4]], w: [30, 34, 30, 22],
    bunkers: [[252, -19, 10, 5], [268, 22, 9, 5], [382, -16, 7, 4], [384, 20, 7, 4]],
  },
  {
    number: 17, par: 5, name: "Long Furlong", heading: 150, tilt: [0.01, 0],
    // 545 yd, climbing gently; a bunker across the fairway at 400 m guards the lay-up.
    green: { c: [498, 6], rx: 17, rz: 13, raise: 0.8, tilt: [1.6, 0], f: [front(-12, 0, 180, 0.32, 3), ridge([2, -8], [6, 8], 0.14, 2.4), bump(-6, 5, 3, 0.14)] },
    pins: [[-7, -3], [9, -3], [10, 3], [-4, 6]],
    fw: [[140, 0], [260, -4], [350, -2], [430, 4], [480, 6]], w: [30, 34, 30, 28, 22],
    bunkers: [[268, 18, 10, 5], [290, -20, 9, 5], [400, -2, 4, 12, 0], [478, -14, 7, 4], [482, 24, 8, 4]],
  },
  {
    number: 18, par: 4, name: "Home Common", heading: 190,
    // 440 yd home, the widest fairway on the heath and the biggest green, in three
    // parts, under the clubhouse oaks.
    green: { c: [404, 0], rx: 18, rz: 14, tilt: [1.4, -0.4], f: [front(-13, 0, 180, 0.3, 3), tier(3, 0, 0, 0.34, 2.6), bump(-6, 6, 3.4, 0.15), ridge([6, -9], [10, 6], 0.12, 2)] },
    pins: [[-7, -3], [9, -6], [12, 4], [-5, 7]],
    fw: [[140, 0], [250, -4], [330, -2], [386, 0]], w: [32, 36, 32, 24],
    bunkers: [[258, -22, 10, 5], [270, 21, 9, 5], [386, -18, 8, 4], [390, 20, 8, 4]],
    trees: [[438, -34, "Oak", 18, 8], [446, 30, "Oak", 16, 7]],
  },
]

const lingCommon = {
  id: "ling-common",
  name: "Ling Common",
  style: "heathland",
  lat: 51.33,
  lon: -0.7,
  altitude_m: 60,
  utc_offset_h: 1,
  firmness: 0.48,
  stimp_ft: 10.5,
  outer: "DeepRough",
  licensed_slot: true,
  holes: lingHoles.map((o) => inlandHole(o, HEATH, lingSeed)),
}

// ---------------------------------------------------------------------------------------
// Caliche Wash: desert. Target golf at 760 m in the Sonoran desert (33.7°N), where the
// air is thin and the ball flies; turf ends at the desert floor, dry washes cut across
// the holes, and a range of mountains stands to the north-east of every green. Tees sit
// up on perches, the carries are desert, and two lakes make the closing stretch.
// ---------------------------------------------------------------------------------------

const calicheSeed = hashStr("caliche-wash")
const calicheHoles = [
  {
    number: 1, par: 4, name: "Arroyo Gate", heading: 30, tilt: [-0.01, 0], perch: 7,
    // 400 yd off a perch above the desert: the widest fairway on the course to start.
    green: { c: [368, 2], rx: 18, rz: 15, rot: 10, tilt: [1.6, -0.6], f: [tier(2, 0, 10, 0.45, 2.6), bump(-7, -6, 3.6, 0.16), front(-14, 0, 180, 0.25, 3)] },
    pins: [[-7, 4], [9, -4], [9, 5], [-5, -6]],
    fw: [[150, 0], [240, 4], [310, 4], [350, 2]], w: [36, 40, 34, 26],
    bunkers: [[252, -25, 9, 5, 20], [268, 26, 10, 6, -10], [346, -20, 8, 4, 30], [383, 23, 7, 4]],
  },
  {
    number: 2, par: 4, name: "The Wash", heading: -20,
    // 450 yd. A dry wash crosses at 280 m: lay up short of it with a fairway wood, or
    // carry it with a driver to leave a short iron.
    green: { c: [412, -4], rx: 17, rz: 14, rot: -10, tilt: [1.4, 0.8], f: [front(-13, 0, 180, 0.3, 3), ridge([0, -10], [2, 10], 0.16, 2.6), bump(7, 6, 3.4, 0.16)] },
    pins: [[-7, 3], [7, -6], [-4, -6], [10, 2]],
    fw: [[150, 0], [215, 2], [262, 2]], w: [36, 38, 34],
    fw2: [[302, 0], [360, -4], [394, -4]], w2: [32, 28, 24],
    washes: [[[282, -70], [278, 70], 9]],
    bunkers: [[242, -23, 8, 5], [394, -22, 8, 4], [398, 19, 8, 4]],
  },
  {
    number: 3, par: 3, name: "Saguaro", heading: 70, perch: 4,
    // 190 yd over the desert floor to a green with a ridge across its middle.
    green: { c: [174, 0], rx: 16, rz: 13, rot: -10, tilt: [1.2, 0.6], f: [tier(-1, 0, 20, 0.4, 2.4), bump(6, -5, 3, 0.15)] },
    pins: [[-7, 3], [6, 4], [8, -2], [-6, -5]],
    fw: [[140, 0], [157, 0]], w: [16, 22],
    bunkers: [[158, -19, 9, 4, 20], [192, 15, 7, 4, -30]],
  },
  {
    number: 4, par: 5, name: "Split Rock", heading: 60,
    // 560 yd. A wash runs diagonally across the lay-up: the longer you carry it, the
    // shorter the third; the green is the biggest on the course, in three levels.
    green: { c: [512, 6], rx: 18, rz: 15, rot: 10, tilt: [1.2, -0.4], f: [front(-14, 0, 180, 0.28, 3), tier(4, 0, 350, 0.4, 2.6), bump(-6, 7, 3.4, 0.16), ridge([7, -10], [11, 4], 0.12, 2)] },
    pins: [[-8, -4], [10, -3], [12, 4], [-4, 8]],
    fw: [[150, 0], [230, 0], [262, -2]], w: [36, 38, 34],
    fw2: [[332, 6], [420, 8], [494, 6]], w2: [32, 30, 22],
    washes: [[[252, -70], [322, 70], 8]],
    bunkers: [[236, 24, 9, 5], [430, -15, 9, 5], [492, -16, 8, 4], [498, 26, 9, 4]],
  },
  {
    number: 5, par: 4, name: "Mesquite", heading: 120, perch: 3,
    // 330 yd, drivable along a line of bunkers on the left; miss right and the desert
    // has the ball.
    green: { c: [304, 2], rx: 15, rz: 13, rot: 20, tilt: [1.8, -0.8], f: [front(-11, 0, 180, 0.32, 2.6), bump(4, 5, 3, 0.2), tier(-2, 0, 340, 0.3, 2)] },
    pins: [[-6, 2], [7, -3], [8, 2], [-5, -4]],
    fw: [[140, 0], [210, 4], [262, 6], [288, 4]], w: [32, 34, 30, 22],
    bunkers: [[246, -16, 7, 4], [270, -15, 6, 4], [288, -17, 6, 4], [286, 19, 7, 4], [325, 13.5, 5, 3]],
  },
  {
    number: 6, par: 4, name: "High Desert", heading: 200, tilt: [0.012, 0],
    // 460 yd uphill into the desert, the longest par 4, to a raised green.
    green: { c: [421, 0], rx: 18, rz: 14, raise: 1.1, tilt: [1.8, 0.3], f: [front(-13, 0, 180, 0.32, 3), ridge([-4, -10], [4, 10], 0.15, 2.6), bump(7, 6, 3.2, 0.16)] },
    pins: [[-8, 3], [8, -6], [10, 3], [-9, -4]],
    fw: [[160, 0], [250, -4], [330, -2], [402, 0]], w: [36, 40, 34, 26],
    bunkers: [[270, 22, 10, 5], [288, -24, 9, 5], [400, -19, 8, 4], [404, 20, 8, 4]],
  },
  {
    number: 7, par: 3, name: "Long Shadow", heading: 250, perch: 5,
    // 220 yd from a high tee, the long par 3, to a green that kicks left off a back tier.
    green: { c: [201, 0], rx: 18, rz: 13, rot: 10, tilt: [1.0, -0.8], f: [front(-13, 0, 180, 0.25, 3), tier(4, 2, 10, 0.4, 2.4), bump(-6, -5, 3, 0.14)] },
    pins: [[-7, 3], [9, -3], [10, 4], [-3, -6]],
    fw: [[160, 0], [182, 0]], w: [18, 24],
    bunkers: [[184, -20, 9, 4, 10], [188, 19, 8, 4, -10], [224, -6, 3, 6, 0]],
  },
  {
    number: 8, par: 4, name: "Cholla", heading: 10,
    // 410 yd, turning right around a wash. The more of the corner you take on, the more
    // desert you carry.
    green: { c: [376, 40], rx: 17, rz: 14, rot: 30, tilt: [1.4, 0.5], f: [front(-12, 0, 200, 0.3, 3), tier(3, 0, 20, 0.36, 2.4), bump(-4, -6, 3, 0.15)] },
    pins: [[-6, 3], [8, -4], [9, 4], [-2, -7]],
    fw: [[150, 0], [240, 0], [290, 10], [340, 30], [360, 36]], w: [36, 38, 32, 26, 22],
    washes: [[[220, 64], [330, 96], 10]],
    bunkers: [[262, -24, 10, 5], [282, 28, 8, 5], [356, 18, 7, 4], [364, 64, 7, 4]],
  },
  {
    number: 9, par: 5, name: "Oasis", heading: 80,
    // 545 yd. A lake waits short and right of the green; the green drains toward it.
    green: { c: [500, -2], rx: 18, rz: 14, rot: -10, tilt: [1.2, -0.8], f: [front(-13, 0, 180, 0.28, 3), ridge([0, -10], [4, 8], 0.14, 2.4), bump(7, -6, 3, 0.15)] },
    pins: [[-8, -3], [8, -6], [10, 4], [-5, 6]],
    fw: [[150, 0], [260, -4], [350, -4], [420, -6], [480, -4]], w: [36, 40, 34, 30, 22],
    ponds: [[462, 38, 34, 14, 10]],
    bunkers: [[270, 24, 10, 5], [290, -26, 9, 5], [484, -24, 8, 4], [525, -8, 3, 6, 0]],
  },
  {
    number: 10, par: 4, name: "Coyote", heading: 230, tilt: [-0.012, 0], perch: 8,
    // 425 yd from the highest perch on the course, down to a fairway framed by saguaro.
    green: { c: [389, 2], rx: 17, rz: 14, tilt: [1.5, -0.5], f: [front(-12, 0, 180, 0.3, 3), tier(1, 0, 350, 0.35, 2.4), bump(-5, 6, 3, 0.15)] },
    pins: [[-7, -3], [7, -5], [9, 4], [-5, 6]],
    fw: [[150, 0], [250, 4], [320, 4], [371, 2]], w: [36, 40, 34, 24],
    bunkers: [[262, -23, 9, 5], [276, 25, 10, 5], [370, -18, 7, 4], [374, 21, 8, 4]],
  },
  {
    number: 11, par: 5, name: "Long Climb", heading: 150, tilt: [0.01, 0],
    // 590 yd, climbing all the way: a true three-shotter with a bunker across the fairway
    // at 420 m.
    green: { c: [540, 0], rx: 17, rz: 14, raise: 0.9, tilt: [1.8, 0], f: [front(-12, 0, 180, 0.34, 3), ridge([-2, -10], [2, 10], 0.15, 2.4), bump(7, 5, 3.2, 0.16)] },
    pins: [[-7, -4], [8, -4], [10, 3], [-6, 5]],
    fw: [[160, 0], [270, 6], [360, 8], [450, 2], [522, 0]], w: [36, 40, 34, 30, 22],
    bunkers: [[420, -6, 5, 12, 0], [280, -22, 10, 5], [300, 29, 9, 5], [520, -18, 8, 4], [524, 19, 8, 4]],
  },
  {
    number: 12, par: 3, name: "Mirage", heading: 300,
    // 165 yd, all carry over the lake to a green with a step up on its right half.
    green: { c: [151, 0], rx: 16, rz: 13, rot: -5, tilt: [1.4, -0.6], f: [tier(2, 0, 5, 0.38, 2.2), bump(-6, 5, 2.8, 0.14)] },
    pins: [[-6, -3], [7, -4], [8, 3], [-5, 5]],
    fw: null,
    forward: 48,
    ponds: [[92, 2, 30, 22, 5]],
    bunkers: [[146, -21, 8, 4, 10], [168, 14, 6, 3, -30]],
  },
  {
    number: 13, par: 4, name: "Ironwood", heading: 20,
    // 440 yd, straight, with bunkers staggered either side of the landing area.
    green: { c: [404, -4], rx: 18, rz: 14, rot: -10, tilt: [1.6, 0.4], f: [front(-13, 0, 180, 0.3, 3), tier(4, 0, 0, 0.4, 2.6), bump(-5, -6, 3.2, 0.15)] },
    pins: [[-7, 4], [9, -5], [10, 4], [-9, -2]],
    fw: [[150, 0], [250, -6], [330, -8], [386, -4]], w: [34, 38, 32, 24],
    bunkers: [[258, 18, 10, 5], [280, -29, 9, 5], [386, -23, 8, 4], [390, 17, 8, 4]],
  },
  {
    number: 14, par: 4, name: "Ocotillo", heading: 100,
    // 380 yd, turning left; the green is angled so the approach is shorter from the left.
    green: { c: [350, -46], rx: 16, rz: 13, rot: -30, tilt: [1.4, 0.6], f: [front(-11, 0, 150, 0.3, 2.6), bump(4, 4, 3, 0.16), ridge([-6, -6], [4, -9], 0.12, 2)] },
    pins: [[-6, 3], [8, -2], [9, 4], [-5, -4]],
    fw: [[150, 0], [230, -4], [280, -18], [320, -36], [336, -40]], w: [36, 36, 32, 26, 22],
    bunkers: [[250, 24, 10, 5], [262, -32, 9, 5], [334, -66, 7, 4], [364, -26, 7, 4]],
  },
  {
    number: 15, par: 5, name: "Lagoon", heading: 260,
    // 540 yd, reachable in two, but a lake runs along the right of the green.
    green: { c: [496, -4], rx: 18, rz: 14, rot: 5, tilt: [1.2, -0.6], f: [front(-13, 0, 180, 0.28, 3), tier(3, 0, 10, 0.34, 2.4), bump(-6, -6, 3, 0.14)] },
    pins: [[-9, 2], [9, -4], [10, 4], [-3, 8]],
    fw: [[150, 0], [250, 4], [340, 2], [420, -2], [476, -4]], w: [36, 40, 34, 30, 22],
    ponds: [[482, 36, 42, 13, 5]],
    bunkers: [[270, -24, 10, 5], [290, 27, 9, 5], [478, -24, 8, 4], [518, -14, 3, 6, 0]],
  },
  {
    number: 16, par: 3, name: "Amphitheatre", heading: 180,
    // 160 yd into a bowl of high banks, the place a crowd would sit, to a green with a
    // back tier.
    green: { c: [146, 0], rx: 17, rz: 13, tilt: [1.4, 0], f: [tier(3, 0, 0, 0.4, 2.4), bump(-6, -5, 3, 0.15), ridge([-4, 6], [8, 8], 0.12, 2)] },
    pins: [[-7, 2], [8, -4], [9, 3], [-3, -6]],
    fw: [[118, 0], [128, 0]], w: [16, 20],
    humps: [[146, -44, 5, 14, 2.6, 0], [186, 0, 5, 14, 2.6, 90], [146, 44, 5, 14, 2.6, 0], [178, -34, 4, 12, 1.8, 45], [178, 34, 4, 12, 1.8, -45]],
    bunkers: [[128, -18, 8, 4, 20], [132, 19, 8, 4, -20], [168, -12, 3, 5, 30]],
  },
  {
    number: 17, par: 4, name: "Temptation", heading: 40,
    // 330 yd. Drivable, with a lake all down the left of the green: the bail-out is right.
    green: { c: [304, 4], rx: 15, rz: 12, rot: 15, tilt: [1.6, 0.8], f: [front(-11, 0, 180, 0.32, 2.6), bump(4, 4, 3, 0.18)] },
    pins: [[-6, 2], [6, -3], [7, 3], [-4, -4]],
    fw: [[150, 0], [230, 4], [270, 6], [288, 6]], w: [34, 34, 28, 22],
    ponds: [[272, -34, 34, 12, -10]],
    bunkers: [[250, 23, 8, 5], [292, 22, 7, 4], [323, 14, 3, 5, 60]],
  },
  {
    number: 18, par: 4, name: "Last Water", heading: 190, perch: 4,
    // 460 yd home with water down the left of the closing stretch and the green.
    green: { c: [421, 0], rx: 18, rz: 14, tilt: [1.4, 0.6], f: [front(-13, 0, 180, 0.3, 3), tier(4, 0, 350, 0.38, 2.6), bump(-6, 6, 3.2, 0.15), ridge([-2, -10], [8, -8], 0.12, 2)] },
    pins: [[-9, -2], [9, -4], [11, 4], [-4, 7]],
    fw: [[150, 0], [260, 2], [340, 2], [402, 0]], w: [36, 40, 34, 26],
    ponds: [[392, -50, 50, 15, 5]],
    bunkers: [[270, 25, 10, 5], [286, -27, 9, 5], [403, 21.5, 8, 4], [445.5, 6, 3, 6, 0]],
  },
]

const calicheWash = {
  id: "caliche-wash",
  name: "Caliche Wash",
  style: "desert",
  lat: 33.72,
  lon: -111.8,
  altitude_m: 760,
  utc_offset_h: -7,
  firmness: 0.5,
  stimp_ft: 11.5,
  outer: "Waste",
  licensed_slot: false,
  holes: calicheHoles.map((o) => inlandHole(o, DESERT, calicheSeed)),
}

for (const l of lints) console.warn("lint:", l)

const courses = [gannetHead, lingCommon, calicheWash]

/** Round to 3 decimals so the files diff cleanly. */
const tidy = (k, v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v)

fs.mkdirSync(OUT, { recursive: true })
for (const c of courses) {
  const file = path.join(OUT, `${c.id}.json`)
  fs.writeFileSync(file, JSON.stringify(c, tidy, 1) + "\n")
  console.log(`${c.id}: ${c.holes.length} holes → ${path.relative(process.cwd(), file)}`)
}
