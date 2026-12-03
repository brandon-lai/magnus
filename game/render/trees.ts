// Trees and shrubs as instanced meshes, one per kind, built from our own geometry. Each sways
// with the mirrored sim wind (taller parts more, by height squared, as a cantilever does).

import * as THREE from "three/webgpu"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import { Fn, float, fract, instanceIndex, positionLocal, sin, uniform, vec3, vertexColor } from "three/tsl"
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
function blob(c: [number, number, number], r: [number, number, number], detail: number, seed: number, col: RGB, alt?: { col: RGB; share: number }) {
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
    let cc = col
    if (alt && hash3(i, seed, 7) < alt.share) cc = alt.col
    colors.set([cc[0] * shade, cc[1] * shade, cc[2] * shade], i * 3)
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3))
  g.deleteAttribute("uv")
  g.computeVertexNormals()
  return g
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
  return g
}

function kindGeometry(kind: TreeKind): THREE.BufferGeometry {
  switch (kind) {
    case "Bush": {
      // Gorse: a dense dark mound with yellow flowers through it.
      const leaf = hex("#3b4a20")
      const flower = { col: hex("#d8b11f"), share: 0.16 }
      return mergeGeometries([
        blob([0, 0.42, 0], [0.95, 0.55, 0.9], 3, 1.3, leaf, flower),
        blob([0.35, 0.36, 0.25], [0.6, 0.42, 0.55], 2, 4.1, leaf, flower),
        blob([-0.4, 0.32, -0.2], [0.55, 0.36, 0.6], 2, 7.7, leaf, flower),
      ])!
    }
    case "Pine": {
      const bark = hex("#7e5236")
      const nd = hex("#2b3d24")
      return mergeGeometries([
        trunk(0, 0.82, 0.07, 0.04, bark),
        blob([0, 0.86, 0], [0.75, 0.16, 0.7], 2, 2.2, nd),
        blob([0.28, 0.74, 0.18], [0.5, 0.13, 0.48], 2, 5.2, nd),
        blob([-0.3, 0.7, -0.12], [0.48, 0.12, 0.52], 2, 8.4, nd),
        blob([0.05, 0.96, -0.05], [0.4, 0.08, 0.38], 1, 3.9, nd),
      ])!
    }
    case "Birch": {
      return mergeGeometries([
        trunk(0, 0.7, 0.06, 0.03, hex("#d9d4c6")),
        blob([0, 0.66, 0], [0.62, 0.34, 0.6], 2, 1.7, hex("#61803a")),
        blob([0.15, 0.86, 0.1], [0.4, 0.18, 0.38], 2, 6.1, hex("#6d8d40")),
      ])!
    }
    case "Oak": {
      const lf = hex("#3a5427")
      return mergeGeometries([
        trunk(0, 0.5, 0.1, 0.07, hex("#4b3c2c")),
        blob([0, 0.66, 0], [0.85, 0.34, 0.85], 3, 3.3, lf),
        blob([0.4, 0.58, 0.3], [0.55, 0.28, 0.55], 2, 9.3, lf),
        blob([-0.42, 0.6, -0.2], [0.55, 0.3, 0.6], 2, 5.5, lf),
        blob([0.05, 0.86, -0.1], [0.5, 0.18, 0.5], 2, 1.1, lf),
      ])!
    }
    case "Cactus": {
      // A saguaro: a ribbed column and two arms.
      const sk = hex("#56703f")
      const arm = (side: number, y0: number, up: number) => {
        const a = trunk(0, 0.18, 0.07, 0.07, sk)
        a.rotateZ((side * Math.PI) / 2)
        a.translate(side * 0.09, y0, 0)
        const b = trunk(y0, y0 + up, 0.065, 0.06, sk)
        b.translate(side * 0.18, 0, 0)
        return [a, b]
      }
      return mergeGeometries([trunk(0, 1, 0.1, 0.09, sk), ...arm(1, 0.45, 0.3), ...arm(-1, 0.58, 0.22)])!
    }
    case "Desert": {
      // A palo verde: green bark, a low airy crown.
      return mergeGeometries([
        trunk(0, 0.45, 0.07, 0.05, hex("#7d8a4a"), 0.15),
        blob([0.05, 0.62, 0], [0.9, 0.24, 0.85], 2, 2.7, hex("#8a9752")),
        blob([-0.25, 0.72, 0.2], [0.55, 0.16, 0.5], 1, 6.6, hex("#97a35e")),
      ])!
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
    for (const [kind, list] of kinds) {
      const geo = kindGeometry(kind)
      const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.92 })
      const wind = this.wind
      const time = this.time
      const sway = Fn(() => {
        const h = fract(sin(float(instanceIndex).mul(12.9898)).mul(43758.5453))
        const y = positionLocal.y
        const speed = wind.length()
        const k = kind === "Bush" ? 0.0012 : kind === "Cactus" ? 0.0002 : 0.0024
        const flutter = sin(time.mul(float(1.1).add(h.mul(0.6))).add(h.mul(6.283))).mul(0.35).add(1)
        const amp = speed.mul(k).mul(y).mul(y).mul(flutter)
        return positionLocal.add(vec3(wind.x, 0, wind.y).mul(amp))
      })
      mat.positionNode = sway()
      const tint = Fn(() => {
        const h = fract(sin(float(instanceIndex).mul(78.233)).mul(12543.13))
        return vertexColor().rgb.mul(h.mul(0.3).add(0.85))
      })
      mat.colorNode = tint()
      const mesh = new THREE.InstancedMesh(geo, mat, list.length)
      list.forEach((t, i) => {
        // No yaw: the sway is applied in the instance's own frame and must stay downwind.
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
