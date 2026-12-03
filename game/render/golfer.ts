// The golfer, drawn from game/pose.ts: tapered limbs and rounded masses in plain cloth
// colours, every part casting a shadow. The pose is kinematics only, so what the body does
// on screen is what the hands did: the live trace drives the backswing and downswing, and
// the sim's delivered path and face shape the release and the finish.

import * as THREE from "three/webgpu"
import { pose, rig, SwingMotion, clubKind, type Joints, type Rig, type Vec } from "../pose"
import type { Sample, Setup } from "../types"

const DEG = Math.PI / 180
const UP = new THREE.Vector3(0, 1, 0)
const _a = new THREE.Vector3()
const _b = new THREE.Vector3()
const _c = new THREE.Vector3()
const _m = new THREE.Matrix4()
const put = (v: THREE.Vector3, p: Vec) => v.set(p[0], p[1], p[2])

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const mul = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k]
const madd = (a: Vec, b: Vec, k: number): Vec => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const lerp = (a: Vec, b: Vec, t: number): Vec => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: Vec): Vec => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}

/** A tapered cylinder from a to b: unit height along +Y, scaled to the bone. */
class Limb {
  readonly mesh: THREE.Mesh
  constructor(r0: number, r1: number, mat: THREE.Material, seg = 10) {
    this.mesh = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, 1, seg, 1).translate(0, 0.5, 0), mat)
    this.mesh.castShadow = true
    this.mesh.receiveShadow = true
  }
  set(a: Vec, b: Vec) {
    put(_a, a)
    put(_b, b).sub(_a)
    const len = _b.length()
    this.mesh.position.copy(_a)
    if (len > 1e-6) this.mesh.quaternion.setFromUnitVectors(UP, _b.divideScalar(len))
    this.mesh.scale.set(1, Math.max(1e-4, len), 1)
  }
}

/** A unit shape (sphere, or a box from -1 to 1) scaled to half-sizes and turned to a frame. */
class Mass {
  readonly mesh: THREE.Mesh
  constructor(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    private readonly half: [number, number, number],
  ) {
    this.mesh = new THREE.Mesh(geo, mat)
    this.mesh.castShadow = true
    this.mesh.receiveShadow = true
  }
  /** Centre, an x axis and a y axis (made perpendicular to x); z completes the frame. */
  set(c: Vec, x: Vec, y: Vec) {
    put(_a, x).normalize()
    put(_b, y)
    _b.addScaledVector(_a, -_b.dot(_a)).normalize()
    _c.crossVectors(_a, _b)
    _m.makeBasis(_a, _b, _c)
    this.mesh.quaternion.setFromRotationMatrix(_m)
    put(this.mesh.position, c)
    this.mesh.scale.set(this.half[0], this.half[1], this.half[2])
  }
}

const SPHERE = new THREE.SphereGeometry(1, 20, 14)
const BOX = new THREE.BoxGeometry(2, 2, 2)

type HeadKind = "driver" | "wood" | "iron" | "putter"

/**
 * Where each head sits off the hosel, in the head's own frame (toe, face normal, top). A
 * wood's head sits behind the hosel; an iron's blade runs out to the toe from it.
 */
const HEAD: Record<HeadKind, { toe: number; back: number; lift: number }> = {
  driver: { toe: 0.056, back: 0.05, lift: 0.009 },
  wood: { toe: 0.046, back: 0.04, lift: 0.003 },
  iron: { toe: 0.037, back: 0, lift: 0 },
  putter: { toe: 0.05, back: 0.013, lift: -0.003 },
}

export class Golfer {
  /** At the ball's ground point, turned to the aim line. */
  readonly group = new THREE.Group()
  /** Turned again to the body line. */
  private readonly body = new THREE.Group()
  readonly motion = new SwingMotion()
  private rig: Rig | null = null
  private key = ""
  private dirty = true
  private wedge = false

  private readonly pelvis: Mass
  private readonly belly: Mass
  private readonly chest: Mass
  private readonly yoke: Limb
  private readonly shoulderL: Mass
  private readonly shoulderT: Mass
  private readonly neck: Limb
  private readonly head: Mass
  private readonly crown: Mass
  private readonly brim: Mass
  private readonly upperL: Limb
  private readonly upperT: Limb
  private readonly foreL: Limb
  private readonly foreT: Limb
  private readonly handL: Mass
  private readonly handT: Mass
  private readonly thighL: Limb
  private readonly thighT: Limb
  private readonly shinL: Limb
  private readonly shinT: Limb
  private readonly shoeL: Mass
  private readonly shoeT: Mass
  private readonly grip: Limb
  private readonly shaft: Limb
  private readonly heads: Record<HeadKind, Mass>

  constructor() {
    this.group.name = "golfer"
    this.group.add(this.body)
    const cloth = (color: number, roughness = 0.88) => new THREE.MeshStandardNodeMaterial({ color, roughness })
    // Navy polo, stone trousers, white cap and shoes: a plain tour palette that reads at
    // distance against green and sand without matching either.
    const shirt = cloth(0x23324a)
    const trousers = cloth(0xc7c1b4)
    const skin = new THREE.MeshStandardNodeMaterial({ color: 0xb98a6a, roughness: 0.62 })
    const cap = cloth(0xf0ede6)
    const glove = cloth(0xf4f1ea, 0.7)
    const shoe = new THREE.MeshStandardNodeMaterial({ color: 0xece8e0, roughness: 0.5 })
    const gripMat = cloth(0x1b1b1c, 0.8)
    const steel = new THREE.MeshStandardNodeMaterial({ color: 0xc3c7cc, metalness: 1, roughness: 0.3 })
    const crownMat = new THREE.MeshStandardNodeMaterial({ color: 0x1c1d20, metalness: 0.4, roughness: 0.35 })
    const chrome = new THREE.MeshStandardNodeMaterial({ color: 0xd6d9dd, metalness: 1, roughness: 0.22 })

    this.pelvis = new Mass(SPHERE, trousers, [0.17, 0.12, 0.12])
    this.belly = new Mass(SPHERE, shirt, [0.16, 0.17, 0.115])
    this.chest = new Mass(SPHERE, shirt, [0.195, 0.17, 0.108])
    this.yoke = new Limb(0.058, 0.058, shirt, 12)
    this.shoulderL = new Mass(SPHERE, shirt, [0.064, 0.064, 0.064])
    this.shoulderT = new Mass(SPHERE, shirt, [0.064, 0.064, 0.064])
    this.neck = new Limb(0.055, 0.05, skin)
    this.head = new Mass(SPHERE, skin, [0.078, 0.105, 0.092])
    this.crown = new Mass(SPHERE, cap, [0.087, 0.068, 0.098])
    this.brim = new Mass(SPHERE, cap, [0.072, 0.007, 0.062])
    this.upperL = new Limb(0.052, 0.042, shirt)
    this.upperT = new Limb(0.052, 0.042, shirt)
    this.foreL = new Limb(0.037, 0.029, skin)
    this.foreT = new Limb(0.037, 0.029, skin)
    this.handL = new Mass(SPHERE, glove, [0.04, 0.05, 0.03])
    this.handT = new Mass(SPHERE, skin, [0.038, 0.048, 0.028])
    this.thighL = new Limb(0.096, 0.066, trousers)
    this.thighT = new Limb(0.096, 0.066, trousers)
    this.shinL = new Limb(0.064, 0.047, trousers)
    this.shinT = new Limb(0.064, 0.047, trousers)
    this.shoeL = new Mass(SPHERE, shoe, [0.05, 0.045, 0.145])
    this.shoeT = new Mass(SPHERE, shoe, [0.05, 0.045, 0.145])
    this.grip = new Limb(0.0115, 0.0095, gripMat, 8)
    this.shaft = new Limb(0.0068, 0.0045, steel, 6)
    this.heads = {
      driver: new Mass(SPHERE, crownMat, [0.058, 0.03, 0.05]),
      wood: new Mass(SPHERE, crownMat, [0.048, 0.022, 0.04]),
      iron: new Mass(BOX, chrome, [0.037, 0.022, 0.009]),
      putter: new Mass(BOX, chrome, [0.055, 0.012, 0.014]),
    }
    const parts = [
      this.pelvis, this.belly, this.chest, this.yoke, this.shoulderL, this.shoulderT, this.neck, this.head, this.crown, this.brim,
      this.upperL, this.upperT, this.foreL, this.foreT, this.handL, this.handT, this.thighL, this.thighT, this.shinL, this.shinT,
      this.shoeL, this.shoeT, this.grip, this.shaft, ...Object.values(this.heads),
    ]
    for (const p of parts) this.body.add(p.mesh)
    // A shaft is thinner than a shadow texel: its shadow would break into dots.
    this.grip.mesh.castShadow = false
    this.shaft.mesh.castShadow = false
    this.group.visible = false
  }

  /**
   * Stand over a ball: `ground` is the world point under it, `aim` the aim line (radians,
   * world) and `height(x, z)` the world terrain height, so the feet stand on the slope.
   */
  address(ground: THREE.Vector3, aim: number, setup: Setup, height: (x: number, z: number) => number) {
    this.group.position.copy(ground)
    this.group.rotation.y = -aim
    // A left-hander is the mirror image: the pose is always computed right-handed.
    const m = setup.left_handed ? -1 : 1
    this.group.scale.z = m
    this.body.rotation.y = -setup.body_deg * DEG * m
    this.group.updateMatrixWorld(true)
    const key = JSON.stringify([ground.x, ground.y, ground.z, aim, setup])
    if (key !== this.key || !this.rig) {
      this.key = key
      const w = new THREE.Vector3()
      const local = (x: number, z: number) => {
        w.set(x, 0, z)
        this.body.localToWorld(w)
        // A body doesn't stand in a hole or on a ledge: clamp what the feet will meet.
        return Math.max(-0.25, Math.min(0.25, height(w.x, w.z) - ground.y))
      }
      this.rig = rig(setup, local)
      this.wedge = clubKind(setup.club) === "wedge"
    }
    this.motion.putt = clubKind(setup.club) === "putter"
    this.motion.reset()
    this.dirty = true
  }

  /** A new swing begins. */
  start() {
    this.motion.reset()
    this.dirty = true
  }

  live(s: Sample[]) {
    if (!s.length) return this.cancel()
    this.motion.live(s)
    this.dirty = true
  }

  /** The sim's delivery, in world terms (degrees, + right of the aim line). */
  deliver(pathDeg: number, faceDeg: number, setup: Setup) {
    const m = setup.left_handed ? -1 : 1
    this.motion.deliver((m * pathDeg - setup.body_deg) * DEG, (m * faceDeg - setup.body_deg) * DEG)
    this.strike()
  }

  /** The ball is struck: play the follow-through if the live trace hasn't already. */
  strike() {
    this.motion.strike()
    this.dirty = true
  }

  /** A practice swing: hold the finish, then settle back to address. */
  practiced() {
    if (this.motion.impacted) this.motion.practiced()
    else this.motion.cancel()
    this.dirty = true
  }

  /** The swing was refused: back to address from wherever the club is. */
  cancel() {
    this.motion.cancel()
    this.dirty = true
  }

  set visible(v: boolean) {
    this.group.visible = v && !!this.rig
  }

  get visible() {
    return this.group.visible
  }

  update(dt: number) {
    const g = this.rig
    if (!g) return
    if (this.motion.update(dt)) this.dirty = true
    if (!this.dirty || !this.group.visible) return
    this.dirty = false
    this.draw(pose(g, this.motion.m), g)
  }

  private draw(j: Joints, g: Rig) {
    const up = j.spine
    // Trunk: the pelvis tilts half as far as the spine; belly and chest ride the spine.
    const pelvisUp = norm(lerp([0, 1, 0], up, 0.5))
    this.pelvis.set(madd(j.pelvis, pelvisUp, 0.03), j.pelvisLat, pelvisUp)
    const bellyLat = norm(lerp(j.pelvisLat, j.chestLat, 0.5))
    this.belly.set(madd(madd(j.pelvis, up, 0.2), j.chestFwd, 0.01), bellyLat, up)
    this.chest.set(madd(madd(j.pelvis, up, 0.42), j.chestFwd, 0.025), j.chestLat, up)
    this.yoke.set(j.shT, j.shL)
    this.shoulderL.set(j.shL, j.chestLat, up)
    this.shoulderT.set(j.shT, j.chestLat, up)
    // Head: crown along the neck, face toward the gaze.
    const headUp = norm(sub(j.head, j.neck))
    const side = norm(cross(headUp, j.gaze))
    const fwd = norm(cross(side, headUp))
    this.neck.set(j.neck, madd(j.head, headUp, -0.07))
    this.head.set(j.head, side, headUp)
    this.crown.set(madd(madd(j.head, headUp, 0.045), fwd, -0.005), side, headUp)
    this.brim.set(madd(madd(j.head, headUp, 0.035), fwd, 0.1), side, norm(madd(headUp, fwd, -0.25)))
    // Arms.
    this.upperL.set(j.shL, j.elL)
    this.upperT.set(j.shT, j.elT)
    this.foreL.set(j.elL, j.haL)
    this.foreT.set(j.elT, j.haT)
    const across = norm(cross(j.shaft, j.faceN))
    this.handL.set(j.haL, across, mul(j.shaft, -1))
    this.handT.set(j.haT, across, mul(j.shaft, -1))
    // Legs: the trousers run a little past the ankle into the shoe.
    this.thighL.set(j.hipL, j.knL)
    this.thighT.set(j.hipT, j.knT)
    this.shinL.set(j.knL, madd(j.anL, norm(sub(j.anL, j.knL)), 0.03))
    this.shinT.set(j.knT, madd(j.anT, norm(sub(j.anT, j.knT)), 0.03))
    this.shoe(this.shoeL, j.anL, j.toeL)
    this.shoe(this.shoeT, j.anT, j.toeT)
    // Club: grip and shaft from the butt; the head off the hosel.
    this.grip.set(j.butt, madd(j.butt, j.shaft, 0.27))
    this.shaft.set(madd(j.butt, j.shaft, 0.26), j.hosel)
    const kind: HeadKind = g.kind === "wedge" ? "iron" : g.kind
    for (const [k, h] of Object.entries(this.heads)) h.mesh.visible = k === kind
    const h = HEAD[kind]
    const top = norm(cross(j.toe, j.faceN))
    let topL = top
    let c: Vec
    if (kind === "iron") {
      // The leading edge sits on the ground just behind the ball and the blade lies back
      // from it (less than its real loft, so a box this thick doesn't dig in).
      const loft = (this.wedge ? 34 : 24) * DEG
      const faceL = norm(add(mul(j.faceN, Math.cos(loft)), mul(top, Math.sin(loft))))
      topL = norm(sub(mul(top, Math.cos(loft)), mul(j.faceN, Math.sin(loft))))
      const edge = madd(madd(madd(j.hosel, j.toe, h.toe), j.faceN, 0.011), top, -0.011)
      c = madd(madd(edge, topL, 0.022), faceL, -0.009)
    } else c = madd(madd(madd(j.hosel, j.toe, h.toe), j.faceN, -h.back), top, h.lift)
    this.heads[kind].set(c, j.toe, topL)
  }

  /** A shoe from just behind the ankle to past the toes, pitched with the foot. */
  private shoe(m: Mass, ankle: Vec, toe: Vec) {
    const d = sub(toe, ankle)
    const flat = norm([d[0], 0, d[2]])
    const heel: Vec = [ankle[0] - flat[0] * 0.07, ankle[1] - 0.035, ankle[2] - flat[2] * 0.07]
    const tip = madd(toe, flat, 0.05)
    const along = norm(sub(tip, heel))
    const lateral = norm(cross([0, 1, 0], along))
    m.set(lerp(heel, tip, 0.5), lateral, norm(cross(along, lateral)))
  }
}
