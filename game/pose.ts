// The golfer's body as kinematics only: where every joint is at address for a club and a
// setup, and how a swing moves them. Rendering lives in render/golfer.ts; this file is plain
// arithmetic so it can be tested without a GPU.
//
// Frame: origin on the ground under the ball, +X down the body line (toward the target),
// +Y up, +Z from the golfer toward the ball. A right-handed golfer stands at −Z; a
// left-hander is drawn as the mirror image, so every angle here is in the golfer's own
// terms (path and face + = toward the ball side: in-to-out, open).
//
// The address is built backwards from the club, as a fitter would: the lie and length put
// the hands, the hands put the shoulders, the shoulders put the hips, and the hips put the
// feet. The swing moves the hands round a circle in the plane of the shaft (the hand path of
// a one-plane swing), cocks the wrists, turns the hips and chest, and two-bone IK puts the
// elbows and knees between. Nothing is motion-captured.

import type { ClubId, Sample, Setup } from "./types"

export type Vec = [number, number, number]

const DEG = Math.PI / 180
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const mul = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k]
const madd = (a: Vec, b: Vec, k: number): Vec => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const dist = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const norm = (a: Vec): Vec => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
const lerpV = (a: Vec, b: Vec, t: number): Vec => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
/** Rotate v about the unit axis k by a radians (Rodrigues). */
const rot = (v: Vec, k: Vec, a: number): Vec => {
  const c = Math.cos(a)
  const s = Math.sin(a)
  const kv = cross(k, v)
  const kd = dot(k, v) * (1 - c)
  return [v[0] * c + kv[0] * s + k[0] * kd, v[1] * c + kv[1] * s + k[1] * kd, v[2] * c + kv[2] * s + k[2] * kd]
}
const X: Vec = [1, 0, 0]
const Y: Vec = [0, 1, 0]
const Z: Vec = [0, 0, 1]
/** + turns toward the target (X toward −Z), as three.js rotates about +Y. */
const rotY = (v: Vec, a: number) => rot(v, Y, a)

/** A 1.80 m golfer, metres. */
export const BODY = {
  hipHalf: 0.09,
  thigh: 0.45,
  shin: 0.45,
  /** Ankle joint above the sole. */
  ankle: 0.08,
  /** Hip joints' midpoint to the base of the neck (C7). */
  torso: 0.59,
  shoulderDrop: 0.05,
  shoulderHalf: 0.17,
  /** Shoulders rolled forward at address. */
  protract: 0.04,
  upperArm: 0.33,
  /** Elbow to the middle of the hand on the grip. */
  foreArm: 0.35,
  /** Ankle to the ball of the foot. */
  foot: 0.15,
}

export type ClubKind = "driver" | "wood" | "iron" | "wedge" | "putter"

/** Length in inches (as crates/sim/src/clubs.rs) and a standard static lie, degrees. */
const CLUBS: Record<ClubId, [lenIn: number, lie: number, kind: ClubKind]> = {
  Driver: [45.5, 58, "driver"],
  Wood3: [43, 58.5, "wood"],
  Wood5: [42, 59, "wood"],
  Hybrid: [40.5, 59.5, "wood"],
  Iron3: [39, 60, "iron"],
  Iron4: [38.5, 60.5, "iron"],
  Iron5: [38, 61, "iron"],
  Iron6: [37.5, 61.5, "iron"],
  Iron7: [37, 62, "iron"],
  Iron8: [36.5, 62.5, "iron"],
  Iron9: [36, 63, "iron"],
  PitchingWedge: [35.75, 63.5, "wedge"],
  GapWedge: [35.5, 64, "wedge"],
  SandWedge: [35.25, 64, "wedge"],
  LobWedge: [35, 64, "wedge"],
  Putter: [34, 70, "putter"],
}

export const clubKind = (c: ClubId): ClubKind => CLUBS[c][2]

export type Rig = {
  kind: ClubKind
  /** Playing length after gripping down, m. */
  L: number
  hosel: Vec
  /** Club direction at address, unit, from the hands toward the head. */
  c0: Vec
  hands: Vec
  pelvis: Vec
  pelvisYaw: number
  tilt: number
  bend: number
  ankleL: Vec
  ankleT: Vec
  toeL: Vec
  toeT: Vec
  head: Vec
  /** The hand circle: centre, radius, in-plane down direction, normal, start angle (deg). */
  hub: Vec
  R: number
  d: Vec
  n: Vec
  theta0: number
  /** Normal of the shaft plane (the plane of the target line and the shaft at address). */
  ns: Vec
  /** Face to the body line at address, radians, + open. */
  face: number
  /** Shoulders open at address, degrees. */
  chest0: number
}

/** The setup fields the body reads. */
export type Stance = Pick<Setup, "club" | "ball_pos" | "stance_width" | "stance_open_deg" | "weight" | "grip_down_in" | "face_deg" | "body_deg">

function spineAxis(tilt: number, bend: number): Vec {
  // Bent forward toward the ball by `tilt`, and sideways away from the target by `bend`.
  return norm([-Math.sin(bend), Math.cos(bend) * Math.cos(tilt), Math.cos(bend) * Math.sin(tilt)])
}

function chestFrame(u: Vec, turn: number, roll = 0) {
  let lat = norm(madd(X, u, -dot(X, u)))
  lat = rot(lat, u, turn)
  let fwd = cross(lat, u)
  if (roll) {
    lat = rot(lat, fwd, roll)
    fwd = cross(lat, u)
  }
  return { lat, fwd }
}

function upper(P: Vec, u: Vec, lat: Vec, fwd: Vec) {
  const neck = madd(P, u, BODY.torso)
  const base = madd(madd(neck, u, -BODY.shoulderDrop), fwd, BODY.protract)
  return { neck, base, shL: madd(base, lat, BODY.shoulderHalf), shT: madd(base, lat, -BODY.shoulderHalf) }
}

/**
 * The shoulder girdle: a shoulder slides (protracts) up to 8 cm toward a hand that is
 * past the arm's reach, as a scapula does, so a straight arm never has to stretch.
 */
function girdle(sh: Vec, hand: Vec): Vec {
  const full = BODY.upperArm + BODY.foreArm
  const e = clamp(dist(sh, hand) - full * 0.985, 0, 0.08)
  return e > 0 ? madd(sh, norm(sub(hand, sh)), e) : sh
}

/** Where the head sits on the neck: a little up the spine and out over the ball. */
const headAt = (neck: Vec, u: Vec, fwd: Vec) => madd(madd(neck, u, 0.13), fwd, 0.05)

/**
 * The address for a club and setup. `ground(x, z)` gives the ground under a local point,
 * relative to the ground under the ball (slopes, bunkers); feet stand on it.
 */
export function rig(s: Stance, ground: (x: number, z: number) => number = () => 0): Rig {
  const [lenIn, lie, kind] = CLUBS[s.club]
  const L = (lenIn - clamp(s.grip_down_in, 0, 3)) * 0.0254
  // Longer clubs sit flatter at address than their static lie: the shaft flexes toe-down
  // and the player stands further away (a driver's shaft is about 45° to the ground).
  const alpha = (lie - Math.max(0, L - 0.9) * 50) * DEG
  // Ball back in the stance puts the hands further ahead of it, and forward, level with it.
  const lean = ({ driver: -1, wood: 1, iron: 5, wedge: 6, putter: 2 }[kind] - 1.5 * clamp(s.ball_pos, -3, 3)) * DEG
  const hosel: Vec = kind === "driver" || kind === "wood" ? [-0.035, 0.02, -0.055] : kind === "putter" ? [-0.03, 0.015, -0.05] : [-0.025, 0.015, -0.032]
  const shaft = norm([Math.tan(lean), Math.sin(alpha), -Math.cos(alpha)])
  const butt = madd(hosel, shaft, L - 0.03)
  const hands = madd(butt, shaft, -0.1)
  const handL = madd(butt, shaft, -0.055)

  const W = ({ driver: 0.5, wood: 0.46, iron: 0.36 + (L - 0.9) * 0.8, wedge: 0.33, putter: 0.3 }[kind]) + 0.05 * clamp(s.stance_width, -2, 2)
  const fwdBall = ({ driver: 0.11, wood: 0.08, iron: 0.03 + (L - 0.94) * 0.4, wedge: 0, putter: 0.04 }[kind]) + 0.06 * clamp(s.ball_pos, -3, 3)
  const tilt = ({ driver: 30, wood: 32, iron: 34 + (0.94 - L) * 30, wedge: 36, putter: 42 }[kind]) * DEG
  // Side bend away from the target: the trail hand is lower on the grip, so the trail
  // shoulder sits lower (about 12° of shoulder tilt with an iron).
  const bend = ({ driver: 14, wood: 13, iron: 12, wedge: 10, putter: 5 }[kind]) * DEG
  // Taller with the long clubs, more knee flex with the short ones.
  const hipH = { driver: 0.93, wood: 0.92, iron: 0.91 - (0.94 - L) * 0.2, wedge: 0.89, putter: 0.93 }[kind]
  const open = clamp(s.stance_open_deg, -20, 20) * DEG
  const cx = -fwdBall
  // The hips sit a touch toward the target as the spine tilts away from it.
  // The feet move the whole way when the ball moves; the hips only half of it.
  const px = cx + 0.03 * clamp(s.ball_pos, -3, 3) + 0.03 * clamp(s.weight, -1, 1) + (kind === "putter" ? 0 : 0.025)
  const u = spineAxis(tilt, bend)
  const { lat, fwd } = chestFrame(u, 0)
  const up0 = upper([0, 0, 0], u, lat, fwd)
  const a = up0.shL
  const reach = (BODY.upperArm + BODY.foreArm) * (kind === "putter" ? 0.88 : 0.95)
  // The arms hang a little out from the shoulders toward the ball; the knees flex to put
  // the shoulders there, within what a body can do.
  const hang = (kind === "putter" ? 4 : 12) * DEG

  const solve = (gL: number, gT: number) => {
    const g0 = (gL + gT) / 2
    const dx = px + a[0] - handL[0]
    const py = clamp(handL[1] + Math.sqrt(Math.max(0, reach * reach - dx * dx)) * Math.cos(hang) - a[1], g0 + hipH - 0.1, g0 + hipH)
    const dy = py + a[1] - handL[1]
    const h2 = Math.max(0.03 * 0.03, reach * reach - dx * dx - dy * dy)
    // The trail arm reaches across the body to a lower hand; its shoulder rolls forward to
    // meet it (see `girdle`), so the lead arm alone sets how far the body stands.
    const pz = handL[2] - a[2] - Math.sqrt(h2)
    // The balls of the feet sit under the shoulders.
    const zA = pz + up0.base[2] - 0.13
    const half = rotY([W / 2, 0, 0], open)
    const ankleL: Vec = [cx + half[0], 0, zA + half[2]]
    const ankleT: Vec = [cx - half[0], 0, zA - half[2]]
    return { P: [px, py, pz] as Vec, ankleL, ankleT }
  }
  let r = solve(0, 0)
  const gL = ground(r.ankleL[0], r.ankleL[2])
  const gT = ground(r.ankleT[0], r.ankleT[2])
  r = solve(gL, gT)
  const ankleL: Vec = [r.ankleL[0], gL + BODY.ankle, r.ankleL[2]]
  const ankleT: Vec = [r.ankleT[0], gT + BODY.ankle, r.ankleT[2]]
  // Toes flare: the lead foot toward the target, the trail foot a little away.
  const toeL = madd(ankleL, rotY(Z, open + 22 * DEG), BODY.foot)
  const toeT = madd(ankleT, rotY(Z, open - 8 * DEG), BODY.foot)
  toeL[1] = gL + 0.02
  toeT[1] = gT + 0.02

  // Open the shoulders at address just enough for the trail hand to reach the grip (as a
  // golfer does with the ball forward): a few degrees at most.
  const handT = madd(butt, shaft, -0.145)
  let chest0 = 0
  let fr = chestFrame(u, 0)
  for (; chest0 < 20; chest0 += 1) {
    fr = chestFrame(u, chest0 * DEG)
    const shT = girdle(upper(r.P, u, fr.lat, fr.fwd).shT, handT)
    if (dist(shT, handT) <= (BODY.upperArm + BODY.foreArm) * 0.985 + 0.012) break
  }
  const up = upper(r.P, u, fr.lat, fr.fwd)
  const hub = up.base
  const v = sub(hands, hub)
  const d = norm(madd(v, X, -dot(v, X)))
  return {
    kind,
    L,
    hosel,
    c0: mul(shaft, -1),
    hands,
    pelvis: r.P,
    pelvisYaw: open * 0.5,
    tilt,
    bend,
    ankleL,
    ankleT,
    toeL,
    toeT,
    head: headAt(up.neck, u, fr.fwd),
    chest0,
    hub,
    R: Math.hypot(v[0], v[1], v[2]),
    d,
    n: cross(X, d),
    theta0: Math.atan2(-dot(v, X), dot(v, d)) / DEG,
    ns: norm(cross(X, mul(shaft, -1))),
    face: (s.face_deg - s.body_deg) * DEG,
  }
}

export type Phase = "address" | "back" | "down" | "follow"

/**
 * Where the swing is. `theta` is the arms' angle round the hand circle in degrees: + going
 * back (150 is a full turn), − through to the finish. `top` is how far back it went. `path`
 * and `face` (radians, + in-to-out and open) arrive from the sim at impact. `settle` takes
 * the follow-through's body back to address (1 = fully through, 0 = at address).
 */
export type Motion = { phase: Phase; theta: number; top: number; path: number; face: number; settle: number }

export const ADDRESS: Motion = { phase: "address", theta: 0, top: 0, path: 0, face: 0, settle: 1 }

export type Joints = {
  pelvis: Vec
  pelvisLat: Vec
  pelvisFwd: Vec
  spine: Vec
  chestLat: Vec
  chestFwd: Vec
  neck: Vec
  head: Vec
  gaze: Vec
  shL: Vec
  shT: Vec
  elL: Vec
  elT: Vec
  haL: Vec
  haT: Vec
  hipL: Vec
  hipT: Vec
  knL: Vec
  knT: Vec
  anL: Vec
  anT: Vec
  toeL: Vec
  toeT: Vec
  butt: Vec
  hosel: Vec
  /** Unit, from the butt toward the head. */
  shaft: Vec
  /** Unit, heel to toe along the sole. */
  toe: Vec
  /** Unit, out of the face. */
  faceN: Vec
}

/** Two-bone IK: the middle joint for a root, a target and a pole the joint bends toward. */
export function ik(root: Vec, target: Vec, a: number, b: number, pole: Vec): { mid: Vec; reach: number } {
  const t = sub(target, root)
  const D0 = Math.hypot(t[0], t[1], t[2])
  const u: Vec = D0 > 1e-6 ? mul(t, 1 / D0) : [0, -1, 0]
  const D = clamp(D0, Math.abs(a - b) + 1e-4, a + b - 1e-4)
  const x = (a * a - b * b + D * D) / (2 * D)
  const h = Math.sqrt(Math.max(0, a * a - x * x))
  let p = sub(pole, root)
  p = madd(p, u, -dot(p, u))
  const pl = Math.hypot(p[0], p[1], p[2])
  const pn: Vec = pl > 1e-6 ? mul(p, 1 / pl) : norm(cross(u, Math.abs(u[1]) < 0.9 ? Y : X))
  return { mid: add(madd(root, u, x), mul(pn, h)), reach: D0 - (a + b) }
}

/** Wrist cock going back, degrees: most of it set by the time the arms are level. */
const cockBack = (theta: number) => 120 * (1 - Math.pow(1 - clamp(theta / 150, 0, 1), 1.6))

export function pose(g: Rig, m: Motion): Joints {
  const putt = g.kind === "putter"
  const th = m.theta
  const topU = clamp(m.top / 150, 0, 1.1)
  let kappa = 0
  let pelvisT = 0
  let chest = 0
  let roll = 0
  let tilt = g.tilt
  let bend = g.bend
  let shift = 0
  let rise = 0
  let heel = 0
  let look = 0
  let steady = 0.7
  let R = g.R
  let pathW = 0
  // The arms' plane turns with the body: inside going back, round to the lead side through.
  let tau = 0
  if (putt) {
    // A pendulum: shoulders rock with the arms, no wrist, no turn, eyes down until it's gone.
    roll = -th * DEG
    steady = 1
    if (m.phase === "follow") look = 0.6 * smooth(0.6, 1, -th / Math.max(1, m.top)) * m.settle
  } else if (m.phase === "address" || m.phase === "back") {
    const u = clamp(th / 150, 0, 1.1)
    kappa = cockBack(th)
    chest = -90 * u
    pelvisT = -45 * u
    shift = -0.02 * u
    R = g.R * (1 - 0.2 * u * u)
    tau = -40 * u
  } else if (m.phase === "down") {
    // The hips lead: they are open before the arms are halfway down.
    const k = m.top > 0 ? clamp(th / m.top, 0, 1) : 0
    kappa = cockBack(m.top) * Math.pow(k, 0.75)
    const p0 = 40 * topU
    const c0 = 20 * topU
    pelvisT = p0 + (-45 * topU - p0) * Math.pow(k, 1.5)
    chest = c0 + (-90 * topU - c0) * Math.pow(k, 1.2)
    shift = 0.07 * topU - 0.09 * topU * k
    bend += 12 * DEG * topU * (1 - k)
    R = g.R * (1 - 0.2 * topU * topU * k)
    tau = -40 * topU * Math.pow(k, 1.1)
  } else {
    const v = clamp(-th / 150, 0, 1.1)
    const s = m.settle
    kappa = -150 * (1 - Math.pow(1 - Math.min(1, v), 1.6))
    pelvisT = (40 * topU) * s + 50 * v
    chest = (20 * topU) * s + 90 * v
    tilt = g.tilt * (1 - 0.7 * smooth(0.2, 1, v))
    bend += 12 * DEG * topU * (1 - v) * s - 10 * DEG * smooth(0.3, 1, v)
    shift = 0.07 * topU * s + 0.09 * v
    rise = 0.04 * smooth(0.2, 1, v)
    heel = smooth(0.15, 0.6, v)
    look = smooth(0.08, 0.5, v)
    steady = 0.7 * (1 - smooth(0, 0.4, v))
    R = g.R * (1 - 0.22 * smooth(0.4, 1, v))
    pathW = smooth(0, 40, -th) * s
    tau = 45 * smooth(0.05, 1, v)
  }

  // Trunk.
  const P: Vec = [g.pelvis[0] + shift, g.pelvis[1] + rise, g.pelvis[2]]
  const pelvisLat = rotY(X, g.pelvisYaw + pelvisT * DEG)
  const pelvisFwd = cross(pelvisLat, Y)
  const u = spineAxis(tilt, bend)
  const { lat, fwd } = chestFrame(u, (chest + g.chest0) * DEG, roll)
  const up = upper(P, u, lat, fwd)

  // Hands round the circle, then the club from the hands.
  const hub: Vec = [g.hub[0] + shift, g.hub[1] + rise, g.hub[2]]
  const yaw = -m.path * pathW
  // The hands travel less far round than the club: a full turn puts them by the trail ear.
  const thH = putt ? th : th * 0.83
  const hands = add(hub, rotY(mul(rot(g.d, g.n, (thH + g.theta0) * DEG), R), yaw + tau * DEG))
  // The club swings in its own plane. It follows the turn inside early, and is back on
  // line (parallel to the target line) by the top and the finish.
  const yawC = yaw + tau * DEG * (1 - smooth(60, 150, Math.abs(th)))
  const clubAt = (a: number) => rotY(rot(g.c0, g.ns, a * DEG), yawC)
  // Near impact the shaft leans so the head comes back to the ball, whatever the hands did.
  let corr = 0
  if (!putt && m.phase !== "back" && m.phase !== "address") {
    const w = 1 - smooth(0, 50, Math.abs(th))
    if (w > 0) {
      const handsImp = add([g.hub[0] + 0.07 * topU, g.hub[1], g.hub[2]], mul(rot(g.d, g.n, g.theta0 * DEG), g.R))
      const want = norm(sub(g.hosel, handsImp))
      corr = (Math.atan2(dot(cross(g.c0, want), g.ns), dot(g.c0, want)) / DEG) * w * m.settle
    }
  }
  const shaft = clubAt(th + kappa + corr)
  const haL = madd(hands, shaft, -0.045)
  const haT = madd(hands, shaft, 0.045)
  const butt = madd(hands, shaft, -0.1)
  const hosel = madd(butt, shaft, g.L - 0.03)
  const turn = (v: Vec) => rotY(rot(v, g.ns, (th + kappa + corr) * DEG), yawC)
  const faceRoll = g.face + (m.phase === "follow" ? (m.face - g.face) * smooth(0, 8, -th) : 0)
  const axis = mul(shaft, -1)
  const toe = rot(turn(Z), axis, -faceRoll)
  const faceN = rot(turn(X), axis, -faceRoll)

  // Arms: elbows hang toward the hips; the trail elbow folds down behind.
  const shL = girdle(up.shL, haL)
  const shT = girdle(up.shT, haT)
  const below = (sh: Vec, k: number): Vec => madd(madd(sh, Y, -0.5), fwd, -k)
  const L = ik(shL, haL, BODY.upperArm, BODY.foreArm, below(shL, 0.1))
  const T = ik(shT, haT, BODY.upperArm, BODY.foreArm, below(shT, 0.25))

  // Legs: hips to fixed ankles; the trail heel comes up and turns through.
  const hipL = madd(P, pelvisLat, BODY.hipHalf)
  const hipT = madd(P, pelvisLat, -BODY.hipHalf)
  let anT = g.ankleT
  let toeT = g.toeT
  if (heel > 0) {
    const back = sub(g.ankleT, g.toeT)
    const side = norm(cross(back, Y))
    let lifted = rot(back, side, 55 * DEG * heel)
    if (lifted[1] < back[1]) lifted = rot(back, side, -55 * DEG * heel)
    anT = add(g.toeT, rotY(lifted, 35 * DEG * heel))
    toeT = g.toeT
  }
  const knL = ik(hipL, g.ankleL, BODY.thigh, BODY.shin, madd(lerpV(hipL, g.ankleL, 0.5), pelvisFwd, 0.6)).mid
  const knT = ik(hipT, anT, BODY.thigh, BODY.shin, madd(madd(lerpV(hipT, anT, 0.5), pelvisFwd, 0.6), X, 0.5 * heel)).mid

  // Head: steadier than the shoulders until the ball is gone, then up to watch it.
  const headNow = headAt(up.neck, u, fwd)
  const head = lerpV(headNow, g.head, steady)
  const toBall = norm(sub([0, 0.02, 0], head))
  const gaze = norm(lerpV(toBall, norm([1, -0.12, 0.05]), look))

  return {
    pelvis: P,
    pelvisLat,
    pelvisFwd,
    spine: u,
    chestLat: lat,
    chestFwd: fwd,
    neck: up.neck,
    head,
    gaze,
    shL,
    shT,
    elL: L.mid,
    elT: T.mid,
    haL,
    haT,
    hipL,
    hipT,
    knL,
    knT,
    anL: g.ankleL,
    anT,
    toeL: g.toeL,
    toeT,
    butt,
    hosel,
    shaft,
    toe,
    faceN,
  }
}

/** How far the hands are past each arm's reach (m, + = out of reach): for tests. */
export function armSlack(g: Rig, j: Joints) {
  return {
    lead: dist(j.shL, j.haL) - (BODY.upperArm + BODY.foreArm),
    trail: dist(j.shT, j.haT) - (BODY.upperArm + BODY.foreArm),
  }
}

/**
 * The swing as it is captured: the trace's samples drive the arms live (pad y: 0 at
 * address, 1 a full backswing), the follow-through plays out from impact, a practice swing
 * settles back to address, and a refused swing returns there.
 */
export class SwingMotion {
  m: Motion = { ...ADDRESS }
  private yTop = 0
  private follow: { t: number; dur: number; to: number } | null = null
  private settle: { t: number; dur: number; from: number } | null = null
  private hold = -1
  /** Set when the swing reached impact (the live trace crossed back through the ball). */
  impacted = false

  constructor(public putt = false) {}

  reset() {
    this.m = { ...ADDRESS }
    this.yTop = 0
    this.follow = null
    this.settle = null
    this.hold = -1
    this.impacted = false
  }

  get busy() {
    return this.m.phase !== "address"
  }

  private thetaOf(y: number) {
    return this.putt ? 26 * clamp(y, 0, 1.6) : 150 * clamp(y, 0, 1.1)
  }

  /** The latest samples of a swing in progress. */
  live(s: Sample[]) {
    if (this.follow || this.settle || this.impacted) return
    const last = s[s.length - 1]
    if (!last) return
    const y = last[2]
    if (y > this.yTop) this.yTop = y
    // The same rule the input uses to call the top.
    const topped = this.yTop > 0.12 && y < this.yTop - 0.06
    if (!topped) {
      this.m = { ...this.m, phase: "back", theta: this.thetaOf(y), top: this.thetaOf(this.yTop) }
      return
    }
    const top = this.thetaOf(this.yTop)
    if (y <= 0) {
      this.through(top)
      return
    }
    this.m = { ...this.m, phase: "down", theta: top * clamp(y / this.yTop, 0, 1), top }
  }

  private through(top: number) {
    this.impacted = true
    const to = this.putt ? -top : -clamp(top * 1.05, 35, 150)
    const dur = this.putt ? 0.5 : 0.3 + 0.25 * (-to / 150)
    this.m = { ...this.m, phase: "follow", theta: 0, top, settle: 1 }
    this.follow = { t: 0, dur, to }
  }

  /** Impact, if the live trace didn't reach it (the sim found it between samples). */
  strike() {
    if (this.impacted || this.settle) return
    this.through(Math.max(this.m.top, this.thetaOf(this.yTop)))
  }

  /** The sim's delivery for the swing just made (local terms, radians). */
  deliver(path: number, face: number) {
    this.m = { ...this.m, path, face }
  }

  /** After a practice swing: hold the finish a moment, then settle back to address. */
  practiced() {
    this.hold = 0.7
  }

  /** The swing was refused: back to address from wherever the club is. */
  cancel() {
    if (this.m.phase === "address") return
    if (this.m.phase === "follow") {
      this.follow = null
      this.hold = 0.01
      return
    }
    this.settle = { t: 0, dur: 0.45, from: this.m.theta }
    this.m = { ...this.m, phase: "back" }
  }

  /** Advance the clock; true when the pose changed. */
  update(dt: number): boolean {
    const f = this.follow
    if (f) {
      f.t += dt
      const k = clamp(f.t / f.dur, 0, 1)
      this.m = { ...this.m, theta: f.to * (1 - (1 - k) ** 3) }
      if (k >= 1) this.follow = null
      return true
    }
    if (this.hold > 0) {
      this.hold -= dt
      if (this.hold <= 0) {
        this.hold = -1
        if (this.m.phase === "follow") this.settle = { t: 0, dur: 0.9, from: this.m.theta }
      }
      return false
    }
    const s = this.settle
    if (s) {
      s.t += dt
      const k = smooth(0, 1, s.t / s.dur)
      if (this.m.phase === "follow") this.m = { ...this.m, theta: s.from * (1 - k), settle: 1 - k }
      else this.m = { ...this.m, theta: s.from * (1 - k) }
      if (s.t >= s.dur) this.reset()
      return true
    }
    return false
  }
}
