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

const courses = [gannetHead]

/** Round to 3 decimals so the files diff cleanly. */
const tidy = (k, v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v)

fs.mkdirSync(OUT, { recursive: true })
for (const c of courses) {
  const file = path.join(OUT, `${c.id}.json`)
  fs.writeFileSync(file, JSON.stringify(c, tidy, 1) + "\n")
  console.log(`${c.id}: ${c.holes.length} holes → ${path.relative(process.cwd(), file)}`)
}
