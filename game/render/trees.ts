// Trees and shrubs as instanced meshes, one per kind, built from our own geometry. Each sways
// with the mirrored sim wind (taller parts more, by height squared, as a cantilever does).

import * as THREE from "three/webgpu"
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import {
  Fn,
  float,
  fract,
  fwidth,
  instanceIndex,
  instancedBufferAttribute,
  length,
  mix,
  mx_cell_noise_float,
  mx_noise_float,
  normalLocal,
  positionGeometry,
  positionLocal,
  sin,
  smoothstep,
  step,
  uniform,
  vec3,
  vertexColor,
} from "three/tsl"
import type { Tree, TreeKind } from "../types"

function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453
  return s - Math.floor(s)
}

function vnoise(x: number, y: number, z: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const zi = Math.floor(z)
  const f = (t: number) => t * t * (3 - 2 * t)
  const u = f(x - xi)
  const v = f(y - yi)
  const w = f(z - zi)
  let acc = 0
  for (let k = 0; k < 8; k++) {
    const dx = k & 1
    const dy = (k >> 1) & 1
    const dz = (k >> 2) & 1
    const wt = (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w)
    acc += wt * hash3(xi + dx, yi + dy, zi + dz)
  }
  return acc
}

type RGB = [number, number, number]
const hex = (h: string): RGB => {
  const n = parseInt(h.slice(1), 16)
  const c = (v: number) => {
    const s = v / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return [c((n >> 16) & 255), c((n >> 8) & 255), c(n & 255)]
}

/** A lumpy blob of foliage: an icosphere pushed about by noise, coloured per vertex. */
function blob(c: [number, number, number], r: [number, number, number], detail: number, seed: number, col: RGB) {
  const g = new THREE.IcosahedronGeometry(1, detail)
  const p = g.attributes.position as THREE.BufferAttribute
  const colors = new Float32Array(p.count * 3)
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i)
    const y = p.getY(i)
    const z = p.getZ(i)
    const n = vnoise(x * 2.3 + seed, y * 2.3, z * 2.3) * 0.55 + vnoise(x * 6 + seed, y * 6, z * 6) * 0.3
    const k = 0.78 + n * 0.45
    p.setXYZ(i, c[0] + x * r[0] * k, c[1] + y * r[1] * k, c[2] + z * r[2] * k)
    const shade = 0.75 + 0.5 * vnoise(x * 4 - seed, y * 4, z * 4) + 0.18 * y
    colors.set([col[0] * shade, col[1] * shade, col[2] * shade], i * 3)
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3))
  g.deleteAttribute("uv")
  g.computeVertexNormals()
  return g
}

/** Shades a blob smooth: the icosphere repeats each corner per face, and flat faces read as rock. */
function soften(g: THREE.BufferGeometry) {
  g.deleteAttribute("normal")
  const m = mergeVertices(g, 1e-4)
  m.computeVertexNormals()
  return m.toNonIndexed()
}

function trunk(h0: number, h1: number, r0: number, r1: number, col: RGB, lean = 0) {
  const g = new THREE.CylinderGeometry(r1, r0, h1 - h0, 7, 3, true)
  g.translate(0, (h0 + h1) / 2, 0)
  if (lean) g.applyMatrix4(new THREE.Matrix4().makeShear(lean, 0, 0, 0, 0, 0))
  const n = g.attributes.position.count
  const colors = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) colors.set(col, i * 3)
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3))
  g.deleteAttribute("uv")
  // The icosphere blobs are non-indexed, and mergeGeometries refuses a mix of the two.
  return g.toNonIndexed()
}

function merge(kind: TreeKind, parts: THREE.BufferGeometry[]) {
  const g = mergeGeometries(parts)
  if (!g) throw new Error(`The ${kind} tree’s parts didn’t merge into one mesh.`)
  return g
}

const GORSE_LEAF = hex("#3b4a20")
const GORSE_FLOWER = hex("#d8b11f")

function kindGeometry(kind: TreeKind): THREE.BufferGeometry {
  switch (kind) {
    case "Bush": {
      // Gorse: a dense dark mound, shaded smooth. Its flowers are specks drawn per pixel (Trees).
      return merge(kind, [
        soften(blob([0, 0.42, 0], [0.95, 0.55, 0.9], 3, 1.3, GORSE_LEAF)),
        soften(blob([0.35, 0.36, 0.25], [0.6, 0.42, 0.55], 2, 4.1, GORSE_LEAF)),
        soften(blob([-0.4, 0.32, -0.2], [0.55, 0.36, 0.6], 2, 7.7, GORSE_LEAF)),
      ])
    }
    case "Pine": {
      // A Scots pine: a long bare trunk, grey-brown low and orange high, under a flat, broken
      // crown of clumps. The crown is wide and thin; round blobs read as lollipops.
      const nd = hex("#2b3d24")
      return merge(kind, [
        trunk(0, 0.55, 0.075, 0.055, hex("#6a4a35")),
        trunk(0.55, 0.9, 0.055, 0.035, hex("#a0603a")),
        blob([0, 0.88, 0], [0.72, 0.085, 0.66], 2, 2.2, nd),
        blob([0.4, 0.8, 0.22], [0.44, 0.07, 0.4], 2, 5.2, nd),
        blob([-0.38, 0.76, -0.16], [0.4, 0.07, 0.46], 2, 8.4, nd),
        blob([0.12, 0.72, -0.44], [0.34, 0.06, 0.3], 1, 4.6, nd),
        blob([-0.1, 0.95, 0.1], [0.38, 0.05, 0.34], 1, 3.9, nd),
      ])
    }
    case "Birch": {
      return merge(kind, [
        trunk(0, 0.7, 0.06, 0.03, hex("#d9d4c6")),
        blob([0, 0.66, 0], [0.62, 0.34, 0.6], 2, 1.7, hex("#61803a")),
        blob([0.15, 0.86, 0.1], [0.4, 0.18, 0.38], 2, 6.1, hex("#6d8d40")),
      ])
    }
    case "Oak": {
      const lf = hex("#3a5427")
      return merge(kind, [
        trunk(0, 0.5, 0.1, 0.07, hex("#4b3c2c")),
        blob([0, 0.66, 0], [0.85, 0.34, 0.85], 3, 3.3, lf),
        blob([0.4, 0.58, 0.3], [0.55, 0.28, 0.55], 2, 9.3, lf),
        blob([-0.42, 0.6, -0.2], [0.55, 0.3, 0.6], 2, 5.5, lf),
        blob([0.05, 0.86, -0.1], [0.5, 0.18, 0.5], 2, 1.1, lf),
      ])
    }
    case "Cactus": {
      // A saguaro: a ribbed column and two arms. The sim gives every cactus r = 0.6 m and a
      // 0.22 m trunk, so local x and z units are 0.6 m; the column's 0.37 is the sim's trunk.
      const sk = hex("#56703f")
      const arm = (side: number, y0: number, up: number) => {
        // The elbow: a short horizontal limb, about as thick as the upright at a 6 m height,
        // out to the upright about 0.7 m from the column's axis.
        const a = trunk(0, 1, 1, 1, sk)
        a.rotateZ((-side * Math.PI) / 2)
        a.scale(0.9, 0.03, 0.26)
        a.translate(side * 0.3, y0, 0)
        const b = trunk(y0 - 0.02, y0 + up, 0.27, 0.24, sk)
        b.translate(side * 1.15, 0, 0)
        const cap = blob([side * 1.15, y0 + up, 0], [0.24, 0.03, 0.24], 1, 4.4 + side, sk)
        return [a, b, cap]
      }
      return merge(kind, [
        trunk(0, 1, 0.37, 0.33, sk),
        blob([0, 1, 0], [0.33, 0.035, 0.33], 1, 2.9, sk),
        ...arm(1, 0.45, 0.3),
        ...arm(-1, 0.58, 0.22),
      ])
    }
    case "Desert": {
      // A palo verde: green bark, a low airy crown.
      return merge(kind, [
        trunk(0, 0.45, 0.07, 0.05, hex("#7d8a4a"), 0.15),
        blob([0.05, 0.62, 0], [0.9, 0.24, 0.85], 2, 2.7, hex("#8a9752")),
        blob([-0.25, 0.72, 0.2], [0.55, 0.16, 0.5], 1, 6.6, hex("#97a35e")),
      ])
    }
  }
}

export class Trees {
  readonly group = new THREE.Group()
  /** Wind at 10 m including the current gust (x, z), m/s. */
  readonly wind = uniform(new THREE.Vector2(0, 0))
  readonly time = uniform(0)

  constructor(trees: Tree[]) {
    this.group.name = "trees"
    const kinds = new Map<TreeKind, Tree[]>()
    for (const t of trees) kinds.set(t.kind, [...(kinds.get(t.kind) ?? []), t])
    const m4 = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const up = new THREE.Vector3(0, 1, 0)
    for (const [kind, list] of kinds) {
      const geo = kindGeometry(kind)
      const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.92 })
      const wind = this.wind
      const time = this.time
      // An InstancedInterleavedBuffer, not a bare array: WebGPU steps an interleaved buffer per
      // instance only when it is one, and otherwise reads the heights per vertex.
      const heights = new THREE.InstancedInterleavedBuffer(new Float32Array(list.map((t) => t.h)), 1, 1)
      const treeH = instancedBufferAttribute<"float">(heights, "float")
      // Top deflection per metre of height per m/s of wind: gorse shivers, pines lean a little,
      // a saguaro barely moves. A 20 m pine in 10 m/s tops out near 0.6 m.
      const k = kind === "Bush" ? 0.008 : kind === "Cactus" ? 0.0006 : 0.003
      const sway = Fn(() => {
        const h = fract(sin(float(instanceIndex).mul(12.9898)).mul(43758.5453))
        // three applies the instance matrix before positionNode, so positionLocal is already in
        // metres in the course frame. The raw attribute gives the share of the way up the tree.
        const y = positionGeometry.y
        const flutter = sin(time.mul(float(1.1).add(h.mul(0.6))).add(h.mul(6.283))).mul(0.35).add(1)
        const amp = treeH.mul(k).mul(y).mul(y).mul(flutter)
        return positionLocal.add(vec3(wind.x, 0, wind.y).mul(amp))
      })
      mat.positionNode = sway()
      const tint = Fn(() => {
        const h = fract(sin(float(instanceIndex).mul(78.233)).mul(12543.13))
        const base = vertexColor().rgb.mul(h.mul(0.3).add(0.85))
        if (kind !== "Bush") return base
        // Gorse in flower: yellow specks a few centimetres across, in clumps, thicker on top.
        // Painted per vertex they smeared across whole faces and the mounds read as camouflage.
        const p = positionGeometry.mul(16).add(h.mul(37))
        const clump = mx_noise_float(positionGeometry.mul(2.3).add(h.mul(11))).mul(0.5).add(0.5)
        const share = clump.mul(0.32).add(normalLocal.y.mul(0.08)).clamp(0.02, 0.38)
        const speck = step(mx_cell_noise_float(p), share)
        // Specks smaller than a pixel would shimmer, so far bushes take the specks' share instead.
        const flowers = mix(speck, share, smoothstep(0.5, 1.5, length(fwidth(p))))
        const ratio = vec3(...GORSE_FLOWER.map((f, i) => f / GORSE_LEAF[i]))
        return base.mul(mix(vec3(1), ratio, flowers))
      })
      mat.colorNode = tint()
      const mesh = new THREE.InstancedMesh(geo, mat, list.length)
      list.forEach((t, i) => {
        // The sway is added after the instance matrix, so a yawed tree still bends downwind.
        q.setFromAxisAngle(up, hash3(t.x, t.z, i) * Math.PI * 2)
        m4.compose(new THREE.Vector3(t.x, t.y - 0.05, t.z), q, new THREE.Vector3(t.r, t.h, t.r))
        mesh.setMatrixAt(i, m4)
      })
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.computeBoundingSphere()
      mesh.name = `trees-${kind}`
      this.group.add(mesh)
    }
  }

  update(t: number, wx: number, wz: number) {
    this.time.value = t
    this.wind.value.set(wx, wz)
  }
}
