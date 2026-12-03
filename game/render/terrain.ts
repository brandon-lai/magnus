// The ground of a hole, built from the same height and surface functions the physics uses,
// so the ball rolls on exactly what you see. Four nested levels, each baked by the sim in the
// worker: the green at 25 cm, the hole at 50 cm, the land around it at 4 m and the far
// country at 32 m. Each inner rectangle sits on its outer level's grid; the outer level drops
// the cells inside it, and a skirt hides the T-junction cracks along the seam.

import * as THREE from "three/webgpu"
import {
  Fn,
  PI,
  abs,
  cameraPosition,
  clamp,
  dot,
  float,
  fwidth,
  length,
  max,
  mix,
  normalize,
  positionWorld,
  sin,
  smoothstep,
  texture,
  uniform,
  vec2,
} from "three/tsl"
import type { CourseSpec, HoleInfo, P2, Surface } from "../types"
import { SURFACES } from "../types"
import type { SimClient } from "../sim/client"
import { PALETTES, type Style } from "./palette"
import { noiseTexture } from "./noise"

type Rect = { x0: number; z0: number; x1: number; z1: number }

export type LevelPlan = {
  name: "green" | "hole" | "mid" | "far"
  step: number
  rect: Rect
  inner: Rect | null
  /** Mesh uses every `stride`-th sample (textures keep full resolution). */
  stride: number
  skirt: number
}

export type Level = LevelPlan & {
  nx: number
  nz: number
  heights: Float32Array
  surfaces: Uint8Array
  group: THREE.Group
  maps: THREE.DataTexture[]
  material: THREE.MeshStandardNodeMaterial
}

const snapOut = (r: Rect, s: number): Rect => ({
  x0: Math.floor(r.x0 / s) * s,
  z0: Math.floor(r.z0 / s) * s,
  x1: Math.ceil(r.x1 / s) * s,
  z1: Math.ceil(r.z1 / s) * s,
})

function bbox(pts: P2[], pad: number): Rect {
  let x0 = Infinity
  let z0 = Infinity
  let x1 = -Infinity
  let z1 = -Infinity
  for (const [x, z] of pts) {
    x0 = Math.min(x0, x)
    z0 = Math.min(z0, z)
    x1 = Math.max(x1, x)
    z1 = Math.max(z1, z)
  }
  return { x0: x0 - pad, z0: z0 - pad, x1: x1 + pad, z1: z1 + pad }
}

/** The four levels for a hole. `lite` halves the hole mesh for small GPUs. */
export function planLevels(info: HoleInfo, lite: boolean): LevelPlan[] {
  const g = info.spec.green
  const ext = Math.max(g.rx, g.rz) + 9
  const far = snapOut(
    { x0: info.green_c[0] - 4096, z0: info.green_c[1] - 4096, x1: info.green_c[0] + 4096, z1: info.green_c[1] + 4096 },
    32,
  )
  const holeR = bbox(info.spec.bounds, 10)
  const midR = snapOut({ x0: holeR.x0 - 320, z0: holeR.z0 - 320, x1: holeR.x1 + 320, z1: holeR.z1 + 320 }, 32)
  const hole = snapOut(holeR, 4)
  const green = snapOut({ x0: g.c[0] - ext, z0: g.c[1] - ext, x1: g.c[0] + ext, z1: g.c[1] + ext }, 0.5)
  return [
    { name: "green", step: 0.25, rect: green, inner: null, stride: 1, skirt: 0.6 },
    { name: "hole", step: 0.5, rect: hole, inner: green, stride: lite ? 2 : 1, skirt: 1.5 },
    { name: "mid", step: 4, rect: midR, inner: hole, stride: 1, skirt: 9 },
    { name: "far", step: 32, rect: far, inner: midR, stride: 1, skirt: 0 },
  ]
}

const TILE = 64

export class Terrain {
  readonly group = new THREE.Group()
  readonly levels: Level[] = []
  /** Hole axis (tee to green), for mowing stripes. */
  readonly axis = uniform(new THREE.Vector2(1, 0))
  readonly origin = uniform(new THREE.Vector2(0, 0))
  private readonly style: Style

  constructor(
    private readonly course: CourseSpec,
    private readonly info: HoleInfo,
  ) {
    this.style = course.style
    this.group.name = "terrain"
    const tee = info.spec.tees[0].c
    const d = [info.green_c[0] - tee[0], info.green_c[1] - tee[1]]
    const l = Math.hypot(d[0], d[1]) || 1
    this.axis.value.set(d[0] / l, d[1] / l)
    this.origin.value.set(tee[0], tee[1])
  }

  async build(sim: SimClient, lite: boolean, onLevel?: (name: string) => void) {
    for (const plan of planLevels(this.info, lite)) {
      const nx = Math.round((plan.rect.x1 - plan.rect.x0) / plan.step) + 1
      const nz = Math.round((plan.rect.z1 - plan.rect.z0) / plan.step) + 1
      const baked = await sim.bake({
        course: this.course.id,
        hole: this.info.spec.number,
        x0: plan.rect.x0,
        z0: plan.rect.z0,
        nx,
        nz,
        step: plan.step,
      })
      const level = this.makeLevel(plan, nx, nz, baked.heights, baked.surfaces)
      this.levels.push(level)
      this.group.add(level.group)
      onLevel?.(plan.name)
    }
  }

  /** Ground height at (x, z), bilinear on the finest level that holds the point. */
  heightAt(x: number, z: number): number {
    for (const L of this.levels) {
      const fx = (x - L.rect.x0) / L.step
      const fz = (z - L.rect.z0) / L.step
      if (fx < 0 || fz < 0 || fx > L.nx - 1 || fz > L.nz - 1) continue
      const i = Math.min(L.nx - 2, Math.floor(fx))
      const j = Math.min(L.nz - 2, Math.floor(fz))
      const u = fx - i
      const v = fz - j
      const h = L.heights
      const a = h[j * L.nx + i]
      const b = h[j * L.nx + i + 1]
      const c = h[(j + 1) * L.nx + i]
      const d = h[(j + 1) * L.nx + i + 1]
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
    }
    return 0
  }

  /** Surface under (x, z) on the finest level (nearest sample). */
  surfaceAt(x: number, z: number): Surface {
    for (const L of this.levels) {
      const i = Math.round((x - L.rect.x0) / L.step)
      const j = Math.round((z - L.rect.z0) / L.step)
      if (i < 0 || j < 0 || i >= L.nx || j >= L.nz) continue
      return SURFACES[L.surfaces[j * L.nx + i]] ?? "Rough"
    }
    return "Rough"
  }

  /** Raw grid access for the green read (slope grid, putt preview). */
  level(name: LevelPlan["name"]): Level | undefined {
    return this.levels.find((l) => l.name === name)
  }

  private makeLevel(plan: LevelPlan, nx: number, nz: number, heights: Float32Array, surfaces: Uint8Array): Level {
    const maps = this.makeMaps(nx, nz, surfaces)
    const material = this.makeMaterial(plan, nx, nz, maps)
    const group = new THREE.Group()
    group.name = `terrain-${plan.name}`
    const s = plan.stride
    const cx = Math.floor((nx - 1) / s)
    const cz = Math.floor((nz - 1) / s)
    for (let tz = 0; tz < cz; tz += TILE)
      for (let tx = 0; tx < cx; tx += TILE) {
        const geo = this.tileGeometry(plan, nx, nz, heights, tx, tz, Math.min(TILE, cx - tx), Math.min(TILE, cz - tz))
        if (!geo) continue
        const mesh = new THREE.Mesh(geo, material)
        mesh.receiveShadow = plan.name !== "far"
        mesh.castShadow = false
        mesh.matrixAutoUpdate = false
        group.add(mesh)
      }
    if (plan.skirt > 0) group.add(new THREE.Mesh(this.skirtGeometry(plan, nx, nz, heights), material))
    return { ...plan, nx, nz, heights, surfaces, group, maps, material }
  }

  private tileGeometry(
    plan: LevelPlan,
    nx: number,
    nz: number,
    H: Float32Array,
    tx: number,
    tz: number,
    w: number,
    d: number,
  ): THREE.BufferGeometry | null {
    const s = plan.stride
    const st = plan.step
    const vx = w + 1
    const vz = d + 1
    const pos = new Float32Array(vx * vz * 3)
    const nor = new Float32Array(vx * vz * 3)
    for (let j = 0; j < vz; j++)
      for (let i = 0; i < vx; i++) {
        const gi = (tx + i) * s
        const gj = (tz + j) * s
        const q = (j * vx + i) * 3
        pos[q] = plan.rect.x0 + gi * st
        pos[q + 1] = H[gj * nx + gi]
        pos[q + 2] = plan.rect.z0 + gj * st
        const l = H[gj * nx + Math.max(0, gi - 1)]
        const r = H[gj * nx + Math.min(nx - 1, gi + 1)]
        const u = H[Math.max(0, gj - 1) * nx + gi]
        const b = H[Math.min(nz - 1, gj + 1) * nx + gi]
        const dx = (r - l) / (st * (Math.min(nx - 1, gi + 1) - Math.max(0, gi - 1)))
        const dz = (b - u) / (st * (Math.min(nz - 1, gj + 1) - Math.max(0, gj - 1)))
        const inv = 1 / Math.hypot(dx, 1, dz)
        nor[q] = -dx * inv
        nor[q + 1] = inv
        nor[q + 2] = -dz * inv
      }
    const idx: number[] = []
    const inner = plan.inner
    const cs = st * s
    for (let j = 0; j < d; j++)
      for (let i = 0; i < w; i++) {
        const x = plan.rect.x0 + (tx + i) * cs
        const z = plan.rect.z0 + (tz + j) * cs
        if (inner && x >= inner.x0 - 1e-6 && x + cs <= inner.x1 + 1e-6 && z >= inner.z0 - 1e-6 && z + cs <= inner.z1 + 1e-6)
          continue
        const a = j * vx + i
        const b = a + 1
        const c = a + vx
        const e = c + 1
        // Split each cell along its flatter diagonal.
        if (Math.abs(pos[a * 3 + 1] - pos[e * 3 + 1]) < Math.abs(pos[b * 3 + 1] - pos[c * 3 + 1])) idx.push(a, c, e, a, e, b)
        else idx.push(a, c, b, b, c, e)
      }
    if (!idx.length) return null
    const g = new THREE.BufferGeometry()
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3))
    g.setAttribute("normal", new THREE.BufferAttribute(nor, 3))
    g.setIndex(vx * vz > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1))
    g.computeBoundingSphere()
    g.computeBoundingBox()
    return g
  }

  /** A curtain hanging from the level's edge, hiding cracks against the coarser level. */
  private skirtGeometry(plan: LevelPlan, nx: number, nz: number, H: Float32Array): THREE.BufferGeometry {
    const ring: [number, number][] = []
    const s = plan.stride
    const cx = Math.floor((nx - 1) / s) * s
    const cz = Math.floor((nz - 1) / s) * s
    for (let i = 0; i < cx; i += s) ring.push([i, 0])
    for (let j = 0; j < cz; j += s) ring.push([cx, j])
    for (let i = cx; i > 0; i -= s) ring.push([i, cz])
    for (let j = cz; j > 0; j -= s) ring.push([0, j])
    const n = ring.length
    const pos = new Float32Array(n * 2 * 3)
    const nor = new Float32Array(n * 2 * 3)
    ring.forEach(([i, j], k) => {
      const x = plan.rect.x0 + i * plan.step
      const z = plan.rect.z0 + j * plan.step
      const h = H[j * nx + i]
      pos.set([x, h, z, x, h - plan.skirt, z], k * 6)
      nor.set([0, 1, 0, 0, 1, 0], k * 6)
    })
    const idx: number[] = []
    for (let k = 0; k < n; k++) {
      const a = k * 2
      const b = ((k + 1) % n) * 2
      idx.push(a, a + 1, b, b, a + 1, b + 1)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3))
    g.setAttribute("normal", new THREE.BufferAttribute(nor, 3))
    g.setIndex(idx)
    g.computeBoundingSphere()
    return g
  }

  /** Per-sample surface data as three textures (base colour, patch colour, mowing). */
  private makeMaps(nx: number, nz: number, surfaces: Uint8Array): THREE.DataTexture[] {
    const pal = PALETTES[this.style]
    const outer = pal[this.course.outer] ?? pal.Rough
    const rgb = (hex: string) => {
      const n = parseInt(hex.slice(1), 16)
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    }
    const rows = SURFACES.map((s) => {
      const g = s === "OutOfBounds" ? outer : pal[s]
      return {
        a: [...rgb(g.a), Math.round(g.mix * 255)],
        b: [...rgb(g.b), Math.round(g.roughness * 255)],
        p: [Math.round(g.stripe * 255), Math.round((g.width / 8) * 255), Math.round(Math.min(1, g.grass / 0.5) * 255), 255],
      }
    })
    const A = new Uint8Array(nx * nz * 4)
    const B = new Uint8Array(nx * nz * 4)
    const P = new Uint8Array(nx * nz * 4)
    for (let k = 0; k < nx * nz; k++) {
      const r = rows[surfaces[k]] ?? rows[3]
      A.set(r.a, k * 4)
      B.set(r.b, k * 4)
      P.set(r.p, k * 4)
    }
    return [A, B, P].map((data, i) => {
      const t = new THREE.DataTexture(data, nx, nz, THREE.RGBAFormat, THREE.UnsignedByteType)
      t.colorSpace = i < 2 ? THREE.SRGBColorSpace : THREE.NoColorSpace
      t.magFilter = THREE.LinearFilter
      t.minFilter = THREE.LinearMipmapLinearFilter
      t.generateMipmaps = true
      t.anisotropy = 8
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping
      t.needsUpdate = true
      return t
    })
  }

  private makeMaterial(plan: LevelPlan, nx: number, nz: number, maps: THREE.DataTexture[]) {
    const m = new THREE.MeshStandardNodeMaterial()
    const [mapA, mapB, mapP] = maps
    const st = plan.step
    const o = vec2(plan.rect.x0 - st / 2, plan.rect.z0 - st / 2)
    const size = vec2(nx * st, nz * st)
    const noise = noiseTexture()
    const axis = this.axis
    const origin = this.origin
    const color = Fn(() => {
      const wp = positionWorld.xz
      const luv = wp.sub(o).div(size)
      const A = texture(mapA, luv)
      const B = texture(mapB, luv)
      const P = texture(mapP, luv)
      const n1 = texture(noise, wp.mul(1 / 8))
      const n2 = texture(noise, wp.mul(1 / 96))
      // A third fetch, rotated and on an incommensurate scale, so the 96 m tile never repeats
      // visibly across a hole.
      const rp = vec2(wp.x.mul(0.8).sub(wp.y.mul(0.6)), wp.x.mul(0.6).add(wp.y.mul(0.8)))
      const n3 = texture(noise, rp.mul(1 / 701))
      // Patches of the second colour (straw in fescue, bare turf), a share set by `mix`.
      const patch = n2.g.mul(0.45).add(n1.g.mul(0.35)).add(n3.g.mul(0.2))
      const thr = float(0.5).add(float(0.5).sub(A.a).mul(0.55))
      // Far off, patches smaller than a pixel average out to their share of the ground.
      const far = smoothstep(150, 700, length(positionWorld.sub(cameraPosition)))
      const tB = mix(smoothstep(thr.sub(0.06), thr.add(0.06), patch), A.a, far)
      const grassy = smoothstep(0.0, 0.04, P.b)
      const grain = float(1).add(n1.r.sub(0.5).mul(mix(float(0.12), float(0.3), grassy)))
      const macro = float(1).add(n2.b.sub(0.5).mul(0.08)).add(n3.b.sub(0.5).mul(0.12))
      const base = mix(A.rgb, B.rgb, tB).mul(grain).mul(macro)
      // Mowing stripes: alternate passes lay the blades toward and away from the tee, and
      // turf laid away from you shows its lit sides. Strength grows at grazing angles.
      const rel = wp.sub(origin)
      const perp = vec2(axis.y.negate(), axis.x)
      const w = max(P.g.mul(8), 0.5)
      const sCoord = dot(rel, perp).div(w)
      const aa = max(fwidth(sCoord).mul(PI), 1e-4)
      const square = clamp(sin(sCoord.mul(PI)).div(aa.mul(1.5)), -1, 1)
      const fade = smoothstep(1.2, 0.35, fwidth(sCoord))
      const view = normalize(positionWorld.sub(cameraPosition))
      const lean = dot(axis, normalize(view.xz.add(vec2(1e-5, 0)))).mul(square)
      const graze = float(1).sub(abs(view.y)).mul(0.6).add(0.4)
      const stripe = float(1).add(P.r.mul(0.24).mul(lean).mul(graze).mul(fade))
      return base.mul(stripe)
    })
    m.colorNode = color()
    m.roughnessNode = texture(mapB, positionWorld.xz.sub(o).div(size)).a
    m.metalnessNode = float(0)
    m.name = `ground-${plan.name}`
    return m
  }

  dispose() {
    for (const L of this.levels) {
      L.group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose()
      })
      L.material.dispose()
      for (const t of L.maps) t.dispose()
    }
    this.levels.length = 0
    this.group.clear()
  }
}

