// The slope grid on a green (Learn and Amateur): a chalk mark every yard, a round head that
// leads downhill with a fading tail behind it, sliding down the fall line. The tail's length
// says how steep the ground falls there. It reads the same heights the ball rolls on, so the
// grid never disagrees with the putt. Only the yards around the putt are drawn.
//
// The marks face the camera and keep to a few pixels. Marks drawn flat on the turf (the first
// version: discs and ticks) turn into long dashes and crosses from a putting crouch, which is
// exactly where the grid is read.

import * as THREE from "three/webgpu"
import { attribute } from "three/tsl"
import { SURFACES } from "../types"
import type { Terrain } from "./terrain"

const YARD = 0.9144
/** Central differences over a metre: slopes a putt feels, not the 25 cm grid's facets. */
const H = 0.5
/** Seconds for a mark to run its slide. */
const PERIOD = 1.6
/** Above the turf, before each mark is raised clear of it for the camera (see `update`). */
const LIFT = 0.005
/** Metres of slide per unit of slope: 2% runs 28 cm, inside a yard's square. */
const TICK = 14
/** The head's radius: 1.4 cm on the turf (the ball's is 2.1), held between these on screen, so
 * the ball stays the biggest, brightest thing on the green even back-lit. */
const HEAD_R = 0.014
const PX_MIN = 1.3
const PX_MAX = 3.2
/** Tail length in head radii: 1 + this × slope, up to TAIL_MAX. 2% draws 2.5 radii. */
const TAIL = 75
const TAIL_MAX = 6
/** Under this slope a mark has no direction worth drawing. */
const FLAT = 0.0015
/** Dots shrink away over the last metres of the focus. */
const EDGE = 1.5
const GREEN = SURFACES.indexOf("Green")
const FRINGE = SURFACES.indexOf("Fringe")

export type SlopeDot = { x: number; y: number; z: number; dx: number; dy: number; dz: number; slope: number }

/** Every grid point over the green and fringe, with its fall line (pure, for tests and the book). */
export function slopeDots(terrain: Pick<Terrain, "heightAt" | "level">, axis: [number, number]): SlopeDot[] {
  const L = terrain.level("green")
  if (!L) return []
  const [ax, az] = axis
  const { x0, z0 } = L.rect
  const x1 = x0 + (L.nx - 1) * L.step
  const z1 = z0 + (L.nz - 1) * L.step
  const cx = (x0 + x1) / 2
  const cz = (z0 + z1) / 2
  const half = Math.hypot(x1 - x0, z1 - z0) / 2
  const n = Math.ceil(half / YARD)
  const out: SlopeDot[] = []
  for (let a = -n; a <= n; a++) {
    for (let b = -n; b <= n; b++) {
      // Rows along the hole's axis, so the grid squares up with the line of play.
      const x = cx + ax * a * YARD - az * b * YARD
      const z = cz + az * a * YARD + ax * b * YARD
      if (x < x0 + H || z < z0 + H || x > x1 - H || z > z1 - H) continue
      const i = Math.round((x - x0) / L.step)
      const j = Math.round((z - z0) / L.step)
      const s = L.surfaces[j * L.nx + i]
      if (s !== GREEN && s !== FRINGE) continue
      const gx = (terrain.heightAt(x + H, z) - terrain.heightAt(x - H, z)) / (2 * H)
      const gz = (terrain.heightAt(x, z + H) - terrain.heightAt(x, z - H)) / (2 * H)
      const slope = Math.hypot(gx, gz)
      const len = Math.min(0.35, Math.max(0.08, slope * TICK))
      const fx = slope > 1e-6 ? -gx / slope : 0
      const fz = slope > 1e-6 ? -gz / slope : 0
      const y = terrain.heightAt(x, z) + LIFT
      const ex = x + fx * len
      const ez = z + fz * len
      out.push({ x, y, z, dx: ex - x, dy: terrain.heightAt(ex, ez) + LIFT - y, dz: ez - z, slope })
    }
  }
  return out
}

export class SlopeGrid {
  readonly group = new THREE.Group()
  private heads: THREE.InstancedMesh | null = null
  private tails: THREE.InstancedMesh | null = null
  private data: SlopeDot[] = []
  private built = false
  /** The focus: the dots within `fr` of (fx, fz), nearest first, are the first `shown`. */
  private fx = NaN
  private fz = NaN
  private fr = 0
  private shown = 0
  private dist = new Float32Array(0)

  constructor() {
    this.group.name = "slope-grid"
    this.group.visible = false
  }

  get count() {
    return this.data.length
  }

  /** How many dots the focus draws. */
  get drawn() {
    return this.shown
  }

  /** Lay the grid out for a hole's green (once per hole). */
  build(terrain: Terrain) {
    this.clear()
    this.built = true
    const axis = terrain.axis.value
    this.data = slopeDots(terrain, [axis.x, axis.y])
    const n = this.data.length
    if (!n) return
    const chalk = (opacity: number) => {
      const m = new THREE.MeshBasicNodeMaterial({ color: 0xf6f3f0, fog: false, depthWrite: false, transparent: true, opacity, side: THREE.DoubleSide })
      m.toneMapped = false
      return m
    }
    // In the camera's plane: the head a unit circle, the tail a triangle back along -x.
    this.heads = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 16), chalk(0.72), n)
    const tg = new THREE.BufferGeometry()
    tg.setAttribute("position", new THREE.Float32BufferAttribute([0, 0.75, 0, 0, -0.75, 0, -1, 0, 0], 3))
    tg.setAttribute("fade", new THREE.Float32BufferAttribute([1, 1, 0], 1))
    const tm = chalk(1)
    tm.opacityNode = attribute("fade", "float").mul(0.45)
    this.tails = new THREE.InstancedMesh(tg, tm, n)
    for (const [mesh, order] of [[this.tails, 3], [this.heads, 4]] as const) {
      mesh.frustumCulled = false
      mesh.renderOrder = order
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      mesh.count = 0
    }
    this.group.add(this.tails, this.heads)
    this.dist = new Float32Array(n)
    this.focus(this.data[0].x, this.data[0].z, Infinity)
  }

  /** Draw only the dots within `r` metres of (x, z): the ball, for the putt it is about. */
  focus(x: number, z: number, r: number) {
    if (!this.heads || !this.tails || (x === this.fx && z === this.fz && r === this.fr)) return
    this.fx = x
    this.fz = z
    this.fr = r
    const d2 = (d: SlopeDot) => (d.x - x) ** 2 + (d.z - z) ** 2
    this.data.sort((a, b) => d2(a) - d2(b))
    let k = 0
    this.data.forEach((d, i) => {
      this.dist[i] = Math.sqrt(d2(d))
      if (this.dist[i] <= r) k = i + 1
    })
    this.shown = k
    this.heads.count = k
    this.tails.count = k
  }

  get ready() {
    return this.built
  }

  /**
   * Place every mark for this frame's camera: slid along its fall line (resting at the downhill
   * end under reduced motion), facing the camera, sized in pixels, its tail turned to where the
   * fall line runs on screen, and raised just clear of the turf so the ground never cuts it.
   */
  update(t: number, reduced: boolean, camera: THREE.PerspectiveCamera, viewportH: number) {
    const heads = this.heads
    const tails = this.tails
    if (!this.group.visible || !heads || !tails) return
    const phase = reduced ? 1 : (t / PERIOD) % 1
    // Grow in at the uphill end and shrink out at the downhill end, so the wrap never jumps.
    const env = reduced ? 1 : 0.35 + 0.65 * Math.sin(Math.PI * phase)
    camera.updateMatrixWorld()
    R.setFromMatrixColumn(camera.matrixWorld, 0)
    U.setFromMatrixColumn(camera.matrixWorld, 1)
    B.setFromMatrixColumn(camera.matrixWorld, 2)
    const perPx = (2 * Math.tan((camera.fov * Math.PI) / 360)) / viewportH
    const halfW = (viewportH * camera.aspect) / 2
    const halfH = viewportH / 2
    const headDown = Math.hypot(R.y, U.y)
    for (let k = 0; k < this.shown; k++) {
      const d = this.data[k]
      P.set(d.x + d.dx * phase, d.y + d.dy * phase, d.z + d.dz * phase)
      const w = P.distanceTo(camera.position) * perPx
      const e = env * Math.min(1, Math.max(0, (this.fr - this.dist[k]) / EDGE))
      const rPx = Math.min(PX_MAX, Math.max(PX_MIN, HEAD_R / w)) * e
      let cos = 1
      let sin = 0
      let tailPx = 0
      if (d.slope > FLAT) {
        const L = Math.hypot(d.dx, d.dy, d.dz)
        const step = 0.1 / L
        A.copy(P).project(camera)
        C.set(P.x + d.dx * step, P.y + d.dy * step, P.z + d.dz * step).project(camera)
        const sx = (C.x - A.x) * halfW
        const sy = (C.y - A.y) * halfH
        const px = Math.hypot(sx, sy)
        if (px > 1e-6) {
          cos = sx / px
          sin = sy / px
          // Foreshortened: a fall line running away from the eye draws shorter.
          const fore = Math.min(1, Math.max(0.35, (px * w) / 0.1))
          tailPx = Math.min(TAIL_MAX, 1 + TAIL * d.slope) * rPx * fore
        }
      }
      X.copy(R).multiplyScalar(cos).addScaledVector(U, sin)
      Y.copy(U).multiplyScalar(cos).addScaledVector(R, -sin)
      const r = rPx * w
      const tail = tailPx * w
      // The tail's tip sits at -X × tail; when X climbs the screen the tip drops toward the turf.
      P.y += Math.max(r * headDown, Math.max(0, X.y) * tail)
      M.makeBasis(SX.copy(X).multiplyScalar(r), SY.copy(Y).multiplyScalar(r), B).setPosition(P)
      heads.setMatrixAt(k, M)
      M.makeBasis(SX.copy(X).multiplyScalar(Math.max(tail, 1e-6)), SY.copy(Y).multiplyScalar(r), B).setPosition(P)
      tails.setMatrixAt(k, M)
    }
    heads.instanceMatrix.needsUpdate = true
    tails.instanceMatrix.needsUpdate = true
  }

  clear() {
    this.group.clear()
    for (const m of [this.heads, this.tails]) {
      m?.geometry.dispose()
      ;(m?.material as THREE.Material | undefined)?.dispose()
      m?.dispose()
    }
    this.heads = null
    this.tails = null
    this.data = []
    this.built = false
    this.fx = NaN
    this.fz = NaN
    this.fr = 0
    this.shown = 0
  }
}

const R = new THREE.Vector3()
const U = new THREE.Vector3()
const B = new THREE.Vector3()
const P = new THREE.Vector3()
const A = new THREE.Vector3()
const C = new THREE.Vector3()
const X = new THREE.Vector3()
const Y = new THREE.Vector3()
const SX = new THREE.Vector3()
const SY = new THREE.Vector3()
const M = new THREE.Matrix4()
