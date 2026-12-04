// The small things on a hole: flagstick and cloth, the cup, tee markers, the ball and its
// contact shadow, the shot tracer, and Learn mode's aim line, path trail and putt preview.

import * as THREE from "three/webgpu"
import { Fn, float, positionLocal, sin, uniform, uv, vec3, smoothstep, length } from "three/tsl"

const BALL_R = 0.02135

export class Flag {
  readonly group = new THREE.Group()
  private readonly cloth: THREE.Group
  readonly time = uniform(0)
  readonly speed = uniform(0)

  constructor() {
    this.group.name = "flag"
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0125, 0.0125, 2.13, 8).translate(0, 1.065, 0),
      new THREE.MeshStandardNodeMaterial({ color: 0xf2efe8, roughness: 0.4 }),
    )
    pole.castShadow = true
    this.group.add(pole)
    // The cloth: 20 by 14 inches, yellow (red is kept for under par and the tracer).
    const W = 0.51
    const geo = new THREE.PlaneGeometry(W, 0.36, 12, 6).translate(W / 2, -0.18, 0)
    const mat = new THREE.MeshStandardNodeMaterial({ color: 0xe6bf1e, roughness: 0.8, side: THREE.DoubleSide })
    const t = this.time
    const sp = this.speed
    mat.positionNode = Fn(() => {
      const x = positionLocal.x.div(W)
      const k = float(9)
      const w = sp.mul(1.4).add(5)
      const amp = sp.mul(0.006).add(0.025).mul(x)
      const wave = sin(positionLocal.x.mul(k).sub(t.mul(w))).mul(amp)
      const wave2 = sin(positionLocal.x.mul(k.mul(2.1)).sub(t.mul(w.mul(1.7))).add(positionLocal.y.mul(6))).mul(amp.mul(0.35))
      return positionLocal.add(vec3(0, 0, wave.add(wave2)))
    })()
    const cloth = new THREE.Mesh(geo, mat)
    cloth.castShadow = true
    this.cloth = new THREE.Group()
    this.cloth.position.y = 2.12
    this.cloth.add(cloth)
    this.group.add(this.cloth)
  }

  place(x: number, y: number, z: number) {
    this.group.position.set(x, y, z)
  }

  /** Point the cloth downwind; light air lets it hang. */
  update(t: number, wx: number, wz: number) {
    const s = Math.hypot(wx, wz)
    this.time.value = t
    this.speed.value = s
    this.cloth.rotation.set(0, Math.atan2(-wz, wx), 0)
    const lift = Math.min(1, s / 8)
    this.cloth.children[0].rotation.z = -(1 - lift) * 1.25
  }
}

export function cup(): THREE.Mesh {
  const m = new THREE.Mesh(
    new THREE.CircleGeometry(0.054, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicNodeMaterial({ color: 0x050403, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  )
  m.name = "cup"
  return m
}

export function teeMarkers(color: number): THREE.Group {
  const g = new THREE.Group()
  const geo = new THREE.SphereGeometry(0.09, 16, 10)
  const mat = new THREE.MeshStandardNodeMaterial({ color, roughness: 0.3 })
  for (let i = 0; i < 2; i++) {
    const m = new THREE.Mesh(geo, mat)
    m.castShadow = true
    g.add(m)
  }
  g.name = "tee-markers"
  return g
}

export class BallMesh {
  readonly mesh: THREE.Mesh
  readonly shadow: THREE.Mesh

  constructor() {
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_R, 24, 16),
      new THREE.MeshStandardNodeMaterial({ color: 0xf5f3ef, roughness: 0.32 }),
    )
    this.mesh.castShadow = true
    this.mesh.name = "ball"
    const sm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false })
    sm.colorNode = vec3(0, 0, 0)
    sm.opacityNode = Fn(() => smoothstep(0.5, 0.0, length(uv().sub(0.5))).mul(0.55))()
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), sm)
    this.shadow.renderOrder = 2
    this.shadow.name = "ball-shadow"
  }

  /** Place the ball; scale it up with distance so it never drops below ~2.5 px. */
  place(x: number, y: number, z: number, ground: number, camera: THREE.PerspectiveCamera, viewportH: number) {
    this.mesh.position.set(x, y + BALL_R, z)
    const d = camera.position.distanceTo(this.mesh.position)
    const px = (2 * BALL_R * viewportH) / (2 * d * Math.tan((camera.fov * Math.PI) / 360))
    const s = Math.max(1, 2.5 / Math.max(px, 1e-6))
    this.mesh.scale.setScalar(s)
    const h = y - ground
    const show = h < 2
    this.shadow.visible = show
    if (show) {
      this.shadow.position.set(x, ground + 0.004, z)
      const k = BALL_R * 2.6 * s * (1 + h * 0.6)
      this.shadow.scale.set(k, 1, k)
    }
  }
}

/** A ribbon through points that always faces the camera, `px` wide on screen. */
export class Strip {
  readonly mesh: THREE.Mesh
  readonly max: number

  /** `overlay` draws it over everything (the tracer); otherwise the scene can hide it. */
  constructor(max: number, color: number, order: number, opts: { overlay?: boolean; opacity?: number } = {}) {
    this.max = max
    const g = new THREE.BufferGeometry()
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(max * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage))
    const idx = new Uint16Array((max - 1) * 6)
    for (let i = 0; i < max - 1; i++) idx.set([i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3], i * 6)
    g.setIndex(new THREE.BufferAttribute(idx, 1))
    g.setDrawRange(0, 0)
    const overlay = opts.overlay ?? false
    const m = new THREE.MeshBasicNodeMaterial({
      color, depthTest: !overlay, depthWrite: false, fog: false, side: THREE.DoubleSide, transparent: opts.opacity !== undefined,
    })
    if (opts.opacity !== undefined) m.opacity = opts.opacity
    m.toneMapped = false
    this.mesh = new THREE.Mesh(g, m)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = order
  }

  clear() {
    this.mesh.geometry.setDrawRange(0, 0)
  }

  /** Rebuild the ribbon for the camera through the first `max` of `pts`. */
  draw(pts: readonly THREE.Vector3[], camera: THREE.PerspectiveCamera, viewportH: number, px: number) {
    const n = Math.min(pts.length, this.max)
    const k = (2 * Math.tan((camera.fov * Math.PI) / 360)) / viewportH
    const a = this.mesh.geometry.attributes.position as THREE.BufferAttribute
    const arr = a.array as Float32Array
    for (let i = 0; i < n; i++) {
      const p = pts[i]
      const q = pts[Math.min(n - 1, i + 1)]
      const o = pts[Math.max(0, i - 1)]
      TAN.subVectors(q, o)
      if (TAN.lengthSq() < 1e-12) TAN.set(1, 0, 0)
      TAN.normalize()
      TO.subVectors(camera.position, p)
      const d = TO.length()
      SIDE.crossVectors(TAN, TO).normalize().multiplyScalar(0.5 * px * k * d)
      arr.set([p.x - SIDE.x, p.y - SIDE.y, p.z - SIDE.z, p.x + SIDE.x, p.y + SIDE.y, p.z + SIDE.z], i * 6)
    }
    a.needsUpdate = true
    this.mesh.geometry.setDrawRange(0, Math.max(0, (n - 1) * 6))
  }
}

const TAN = new THREE.Vector3()
const TO = new THREE.Vector3()
const SIDE = new THREE.Vector3()

/** The shot tracer: a camera-facing ribbon, red with a pale core, drawn over the scene. */
export class Tracer {
  readonly group = new THREE.Group()
  private readonly outer = new Strip(2400, 0xf14a43, 10, { overlay: true })
  private readonly core = new Strip(2400, 0xffc1b9, 11, { overlay: true })
  private pts: THREE.Vector3[] = []

  constructor() {
    this.group.add(this.outer.mesh, this.core.mesh)
    this.group.name = "tracer"
  }

  clear() {
    this.pts = []
    this.outer.clear()
    this.core.clear()
  }

  push(x: number, y: number, z: number) {
    const last = this.pts[this.pts.length - 1]
    if (last && last.distanceToSquared(new THREE.Vector3(x, y, z)) < 0.04) return
    if (this.pts.length < this.outer.max) this.pts.push(new THREE.Vector3(x, y, z))
  }

  get count() {
    return this.pts.length
  }

  /** Rebuild both ribbons for the camera. */
  update(camera: THREE.PerspectiveCamera, viewportH: number) {
    this.outer.draw(this.pts, camera, viewportH, 3.2)
    this.core.draw(this.pts, camera, viewportH, 1.2)
  }
}

const CHALK = 0xf6f3f0

/**
 * Learn mode's aim line and path trail. The aim line runs straight along the aim on the
 * ground; the trail is the stock swing with the current setup (the sim's `trail`), an arc
 * through today's air that lands in a ring and runs out on the ground, so the setup's effect
 * (an open face, the ball back) shows against the line before the swing.
 *
 * All three are chalk ribbons a fixed number of pixels wide. A band with a width in metres
 * reads as a white plank at the ball and vanishes at the green; on screen a chalk line is
 * the same stroke at every distance, like the lines a broadcast draws over the fairway.
 */
export class AimGuide {
  readonly group = new THREE.Group()
  private readonly line = new Strip(161, CHALK, 8, { opacity: 0.55 })
  private readonly ring = new Strip(65, CHALK, 9, { opacity: 0.85 })
  private readonly arc = new Strip(1200, CHALK, 9, { opacity: 0.85 })
  private linePts: THREE.Vector3[] = []
  private ringPts: THREE.Vector3[] = []
  private pts: THREE.Vector3[] = []

  constructor() {
    this.group.add(this.line.mesh, this.ring.mesh, this.arc.mesh)
    this.group.name = "aim-guide"
  }

  /** The aim line: straight along `aim` on the ground, from just past the ball for `len` metres. */
  set(from: THREE.Vector3, aim: number, len: number, heightAt: (x: number, z: number) => number) {
    const fx = Math.cos(aim)
    const fz = Math.sin(aim)
    const N = this.line.max - 1
    this.linePts = []
    for (let i = 0; i <= N; i++) {
      const d = 1.5 + ((len - 1.5) * i) / N
      const x = from.x + fx * d
      const z = from.z + fz * d
      // Clear of the turf between samples (about 2 m apart at 300 m), and of depth precision far off.
      this.linePts.push(new THREE.Vector3(x, heightAt(x, z) + 0.03 + d * 0.0015, z))
    }
  }

  /** The trail (points in [x, y, z]) and a ring where it first lands. */
  trail(points: readonly [number, number, number][], land: number, from: THREE.Vector3, heightAt: (x: number, z: number) => number) {
    this.pts = points.map((p) => new THREE.Vector3(p[0], p[1] + 0.03, p[2]))
    const lp = points[Math.min(land, points.length - 1)]
    this.ringPts = []
    if (!lp) return
    const carry = Math.hypot(lp[0] - from.x, lp[2] - from.z)
    const R = Math.max(2, carry * 0.06)
    const M = this.ring.max - 1
    for (let i = 0; i <= M; i++) {
      const a = (i / M) * Math.PI * 2
      const x = lp[0] + Math.cos(a) * R
      const z = lp[2] + Math.sin(a) * R
      this.ringPts.push(new THREE.Vector3(x, heightAt(x, z) + 0.03 + carry * 0.0015, z))
    }
  }

  clearTrail() {
    this.pts = []
    this.ringPts = []
    this.arc.clear()
    this.ring.clear()
  }

  update(camera: THREE.PerspectiveCamera, viewportH: number) {
    if (!this.group.visible) return
    for (const [strip, pts, px] of [[this.line, this.linePts, 1.5], [this.ring, this.ringPts, 2], [this.arc, this.pts, 2.2]] as const) {
      if (pts.length > 1) strip.draw(pts, camera, viewportH, px)
      else strip.clear()
    }
  }
}

/** Learn mode's putt preview: the sim's roll for a stroke at the read's pace along the aim. */
export class PuttPreview {
  readonly group = new THREE.Group()
  private readonly strip = new Strip(600, CHALK, 9, { opacity: 0.9 })
  private pts: THREE.Vector3[] = []

  constructor() {
    this.group.add(this.strip.mesh)
    this.group.name = "putt-preview"
    this.group.visible = false
  }

  set(points: readonly [number, number, number][]) {
    // The ball's centre sits a radius above the turf; the line rides just under it.
    this.pts = points.map((p) => new THREE.Vector3(p[0], p[1] - BALL_R + 0.006, p[2]))
  }

  clear() {
    this.pts = []
    this.strip.clear()
  }

  update(camera: THREE.PerspectiveCamera, viewportH: number) {
    if (!this.group.visible) return
    if (this.pts.length > 1) this.strip.draw(this.pts, camera, viewportH, 2.4)
    else this.strip.clear()
  }
}
