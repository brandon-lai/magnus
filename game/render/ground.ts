// The ground of a hole as plain data: where each level sits, the tile meshes cut from its
// height grid, and the three surface maps the ground material reads. No three.js here, so the
// same functions run in the browser (when a hole is baked on the device) and in
// scripts/bake-holes.ts (when it is baked into a package at build time). Both paths therefore
// draw the same ground.

import type { CourseSpec, HoleInfo, P2 } from "../types"
import { SURFACES } from "../types"
import { PALETTES } from "./palette"

export type Rect = { x0: number; z0: number; x1: number; z1: number }
export type LevelName = "green" | "hole" | "mid" | "far"

export type LevelPlan = {
  name: LevelName
  step: number
  rect: Rect
  inner: Rect | null
  /** Mesh uses every `stride`-th sample (textures keep full resolution). */
  stride: number
  skirt: number
}

/** Positions and normals as xyz triples, triangles as vertex indices. */
export type MeshData = { pos: Float32Array; nor: Float32Array; idx: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer> }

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

/**
 * The four nested levels for a hole: the green at 25 cm, the hole at 50 cm, the land around it
 * at 4 m and the far country at 32 m. Each inner rectangle sits on its outer level's grid; the
 * outer level drops the cells inside it, and a skirt hides the cracks along the seam. `lite`
 * halves the hole mesh for small GPUs.
 */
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

/** Samples along each side of a level's grid. */
export function gridSize(plan: LevelPlan): { nx: number; nz: number } {
  return {
    nx: Math.round((plan.rect.x1 - plan.rect.x0) / plan.step) + 1,
    nz: Math.round((plan.rect.z1 - plan.rect.z0) / plan.step) + 1,
  }
}

/** Cells per tile side. 65 × 65 vertices keep every tile on 16-bit indices. */
export const TILE = 64

/** The ground's normal at grid sample (gi, gj), by central differences, written to out[q..q+2].
 *  Packages carry no normals: the client rebuilds them with this, so both paths shade alike. */
export function gridNormal(H: Float32Array, nx: number, nz: number, st: number, gi: number, gj: number, out: Float32Array, q: number) {
  const l = H[gj * nx + Math.max(0, gi - 1)]
  const r = H[gj * nx + Math.min(nx - 1, gi + 1)]
  const u = H[Math.max(0, gj - 1) * nx + gi]
  const b = H[Math.min(nz - 1, gj + 1) * nx + gi]
  const dx = (r - l) / (st * (Math.min(nx - 1, gi + 1) - Math.max(0, gi - 1)))
  const dz = (b - u) / (st * (Math.min(nz - 1, gj + 1) - Math.max(0, gj - 1)))
  const inv = 1 / Math.hypot(dx, 1, dz)
  out[q] = -dx * inv
  out[q + 1] = inv
  out[q + 2] = -dz * inv
}

/** The level's tiles, skipping any whose every cell lies inside the finer level. */
export function tileMeshes(plan: LevelPlan, nx: number, nz: number, H: Float32Array): MeshData[] {
  const s = plan.stride
  const cx = Math.floor((nx - 1) / s)
  const cz = Math.floor((nz - 1) / s)
  const out: MeshData[] = []
  for (let tz = 0; tz < cz; tz += TILE)
    for (let tx = 0; tx < cx; tx += TILE) {
      const t = tileMesh(plan, nx, nz, H, tx, tz, Math.min(TILE, cx - tx), Math.min(TILE, cz - tz))
      if (t) out.push(t)
    }
  return out
}

function tileMesh(
  plan: LevelPlan,
  nx: number,
  nz: number,
  H: Float32Array,
  tx: number,
  tz: number,
  w: number,
  d: number,
): MeshData | null {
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
      gridNormal(H, nx, nz, st, gi, gj, nor, q)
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
  return { pos, nor, idx: vx * vz > 65535 ? new Uint32Array(idx) : new Uint16Array(idx) }
}

/** A curtain hanging from the level's edge, hiding cracks against the coarser level. */
export function skirtMesh(plan: LevelPlan, nx: number, nz: number, H: Float32Array): MeshData | null {
  if (plan.skirt <= 0) return null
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
  return { pos, nor, idx: n * 2 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx) }
}

/**
 * Per-sample surface data as three RGBA8 maps, `w` × `h` texels, sample (i, j) at texel (i, j).
 * A: base albedo (sRGB) and the share of the patch colour. B: patch albedo (sRGB) and
 * roughness. P: stripe strength, mowing width / 8 m, grass height / 0.5 m (linear), and the
 * share of the ground that grows blades (grass.ts). A map wider
 * than the grid repeats its last column and row, so block-compressed copies can be padded to a
 * multiple of four texels without moving any sample.
 */
export function groundMaps(
  course: Pick<CourseSpec, "style" | "outer">,
  nx: number,
  nz: number,
  surfaces: Uint8Array,
  w = nx,
  h = nz,
): [Uint8Array, Uint8Array, Uint8Array] {
  const pal = PALETTES[course.style]
  const outer = pal[course.outer] ?? pal.Rough
  const rgb = (hex: string) => {
    const n = parseInt(hex.slice(1), 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  const rows = SURFACES.map((s) => {
    const g = s === "OutOfBounds" ? outer : pal[s]
    return {
      a: [...rgb(g.a), Math.round(g.mix * 255)],
      b: [...rgb(g.b), Math.round(g.roughness * 255)],
      p: [
        Math.round(g.stripe * 255),
        Math.round((g.width / 8) * 255),
        Math.round(Math.min(1, g.grass / 0.5) * 255),
        Math.round((g.blades ?? 1) * 255),
      ],
    }
  })
  const A = new Uint8Array(w * h * 4)
  const B = new Uint8Array(w * h * 4)
  const P = new Uint8Array(w * h * 4)
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const r = rows[surfaces[Math.min(j, nz - 1) * nx + Math.min(i, nx - 1)]] ?? rows[3]
      const k = (j * w + i) * 4
      A.set(r.a, k)
      B.set(r.b, k)
      P.set(r.p, k)
    }
  return [A, B, P]
}
