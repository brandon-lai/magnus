// The small things on a hole: flagstick and cloth, the cup, tee markers, the ball and its
// contact shadow, the shot tracer, and the Learn-mode aim line and landing ring.

import * as THREE from "three/webgpu"
import { Fn, float, positionLocal, sin, uniform, uv, vec3, vec4, smoothstep, length } from "three/tsl"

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

/** The shot tracer: a camera-facing ribbon, red with a pale core, drawn over the scene. */
export class Tracer {
  readonly group = new THREE.Group()
  private readonly outer: THREE.Mesh
  private readonly core: THREE.Mesh
  private readonly max = 2400
  private pts: THREE.Vector3[] = []

  constructor() {
    this.outer = this.ribbon(0xf14a43, 10)
    this.core = this.ribbon(0xffc1b9, 11)
    this.group.add(this.outer, this.core)
    this.group.name = "tracer"
  }

  private ribbon(color: number, order: number) {
    const g = new THREE.BufferGeometry()
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.max * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage))
    const idx = new Uint16Array((this.max - 1) * 6)
    for (let i = 0; i < this.max - 1; i++) idx.set([i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3], i * 6)
    g.setIndex(new THREE.BufferAttribute(idx, 1))
    g.setDrawRange(0, 0)
    const m = new THREE.MeshBasicNodeMaterial({ color, depthTest: false, depthWrite: false, fog: false, side: THREE.DoubleSide })
    m.toneMapped = false
    const mesh = new THREE.Mesh(g, m)
    mesh.frustumCulled = false
    mesh.renderOrder = order
    return mesh
  }

  clear() {
    this.pts = []
    this.outer.geometry.setDrawRange(0, 0)
    this.core.geometry.setDrawRange(0, 0)
  }

  push(x: number, y: number, z: number) {
    const last = this.pts[this.pts.length - 1]
    if (last && last.distanceToSquared(new THREE.Vector3(x, y, z)) < 0.04) return
    if (this.pts.length < this.max) this.pts.push(new THREE.Vector3(x, y, z))
  }

  get count() {
    return this.pts.length
  }

  /** Rebuild both ribbons for the camera: `px` wide on screen. */
  update(camera: THREE.PerspectiveCamera, viewportH: number) {
    const n = this.pts.length
    const k = (2 * Math.tan((camera.fov * Math.PI) / 360)) / viewportH
    const tan = new THREE.Vector3()
    const to = new THREE.Vector3()
    const side = new THREE.Vector3()
    for (const [mesh, px] of [
      [this.outer, 3.2],
      [this.core, 1.2],
    ] as const) {
      const a = mesh.geometry.attributes.position as THREE.BufferAttribute
      const arr = a.array as Float32Array
      for (let i = 0; i < n; i++) {
        const p = this.pts[i]
        const q = this.pts[Math.min(n - 1, i + 1)]
        const o = this.pts[Math.max(0, i - 1)]
        tan.subVectors(q, o)
        if (tan.lengthSq() < 1e-12) tan.set(1, 0, 0)
        tan.normalize()
        to.subVectors(camera.position, p)
        const d = to.length()
        side.crossVectors(tan, to).normalize().multiplyScalar(0.5 * px * k * d)
        arr.set([p.x - side.x, p.y - side.y, p.z - side.z, p.x + side.x, p.y + side.y, p.z + side.z], i * 6)
      }
      a.needsUpdate = true
      mesh.geometry.setDrawRange(0, Math.max(0, (n - 1) * 6))
    }
  }
}

/** Learn mode: a line along the aim to the plays-like carry, and a ring where it lands. */
export class AimGuide {
  readonly group = new THREE.Group()
  private readonly line: THREE.Mesh
  private readonly ring: THREE.Mesh

  constructor() {
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false })
    mat.colorNode = vec4(0.97, 0.95, 0.92, 1).rgb
    mat.opacityNode = float(0.7)
    mat.toneMapped = false
    this.line = new THREE.Mesh(new THREE.BufferGeometry(), mat)
    this.ring = new THREE.Mesh(new THREE.BufferGeometry(), mat)
    this.line.frustumCulled = false
    this.ring.frustumCulled = false
    this.group.add(this.line, this.ring)
    this.group.name = "aim-guide"
  }

  set(from: THREE.Vector3, aim: number, carry: number, heightAt: (x: number, z: number) => number) {
    const fx = Math.cos(aim)
    const fz = Math.sin(aim)
    const rx = -fz
    const rz = fx
    const N = 64
    const w = 0.06 + carry * 0.0012
    const pos: number[] = []
    const idx: number[] = []
    for (let i = 0; i <= N; i++) {
      const d = 1.5 + ((carry - 1.5) * i) / N
      const x = from.x + fx * d
      const z = from.z + fz * d
      const y = heightAt(x, z) + 0.06
      pos.push(x - rx * w, y, z - rz * w, x + rx * w, y, z + rz * w)
      if (i < N && i % 2 === 0) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3))
    g.setIndex(idx)
    this.line.geometry.dispose()
    this.line.geometry = g
    const cx = from.x + fx * carry
    const cz = from.z + fz * carry
    const R = Math.max(2, carry * 0.06)
    const rp: number[] = []
    const ri: number[] = []
    const M = 64
    for (let i = 0; i <= M; i++) {
      const a = (i / M) * Math.PI * 2
      for (const r of [R - w * 2, R + w * 2]) {
        const x = cx + Math.cos(a) * r
        const z = cz + Math.sin(a) * r
        rp.push(x, heightAt(x, z) + 0.08, z)
      }
      if (i < M) ri.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3)
    }
    const rg = new THREE.BufferGeometry()
    rg.setAttribute("position", new THREE.Float32BufferAttribute(rp, 3))
    rg.setIndex(ri)
    this.ring.geometry.dispose()
    this.ring.geometry = rg
  }
}
