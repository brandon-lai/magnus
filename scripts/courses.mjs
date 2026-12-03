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
      water: [{ shape: poly(rect(-400, 108, 800, 700)), level: -1.2, depth: 3, bank: 14, sea: true }],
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
    water.push({ shape: poly(s > 0 ? rect(-400, d, L + 400, d + 600) : rect(-400, -d - 600, L + 400, -d)), level: -1.2, depth: 3, bank: 14, sea: true })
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
    number: 3, par: 3, name: "Gannet's Nest", heading: 10, sea: "right", seaD: 92,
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

const courses = [gannetHead]

/** Round to 3 decimals so the files diff cleanly. */
const tidy = (k, v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v)

fs.mkdirSync(OUT, { recursive: true })
for (const c of courses) {
  const file = path.join(OUT, `${c.id}.json`)
  fs.writeFileSync(file, JSON.stringify(c, tidy, 1) + "\n")
  console.log(`${c.id}: ${c.holes.length} holes → ${path.relative(process.cwd(), file)}`)
}
