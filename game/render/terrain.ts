// The ground of a hole, built from the same height and surface functions the physics uses,
// so the ball rolls on exactly what you see. Four nested levels (see planLevels in ground.ts).
// A level comes either from the hole's package, baked at build time (game/render/package.ts),
// or from the sim baking it here on the device; both run the same builders in ground.ts.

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
import type { CourseSpec, HoleInfo, Surface } from "../types"
import { SURFACES } from "../types"
import type { SimClient } from "../sim/client"
import { gridSize, groundMaps, planLevels, skirtMesh, tileMeshes, type LevelPlan, type MeshData } from "./ground"
import { noiseTexture } from "./noise"

export type { LevelPlan } from "./ground"

export type Level = LevelPlan & {
  nx: number
  nz: number
  heights: Float32Array
  surfaces: Uint8Array
  group: THREE.Group
  maps: THREE.Texture[]
  /** Map size in texels (see LevelParts). */
  mapW: number
  mapH: number
  material: THREE.MeshStandardNodeMaterial
}

/** A level ready to draw: its grids, its meshes (tiles, then the skirt) and its three maps. */
export type LevelParts = {
  plan: LevelPlan
  nx: number
  nz: number
  heights: Float32Array
  surfaces: Uint8Array
  meshes: THREE.Mesh[]
  maps: THREE.Texture[]
  /** Map size in texels: the grid, or the grid padded to a multiple of four. */
  mapW: number
  mapH: number
}

export class Terrain {
  readonly group = new THREE.Group()
  readonly levels: Level[] = []
  /** Hole axis (tee to green), for mowing stripes. */
  readonly axis = uniform(new THREE.Vector2(1, 0))
  readonly origin = uniform(new THREE.Vector2(0, 0))

  constructor(
    private readonly course: CourseSpec,
    private readonly info: HoleInfo,
  ) {
    this.group.name = "terrain"
    const tee = info.spec.tees[0].c
    const d = [info.green_c[0] - tee[0], info.green_c[1] - tee[1]]
    const l = Math.hypot(d[0], d[1]) || 1
    this.axis.value.set(d[0] / l, d[1] / l)
    this.origin.value.set(tee[0], tee[1])
  }

  /** Milliseconds spent baking in the worker and building meshes on the main thread. */
  readonly timing = { bakeMs: 0, buildMs: 0 }

  /** Bake every level on the device: the fallback when a hole has no package. */
  async build(sim: SimClient, lite: boolean, onLevel?: (name: string) => void) {
    for (const plan of planLevels(this.info, lite)) {
      const t0 = performance.now()
      const { nx, nz } = gridSize(plan)
      const baked = await sim.bake({
        course: this.course.id,
        hole: this.info.spec.number,
        x0: plan.rect.x0,
        z0: plan.rect.z0,
        nx,
        nz,
        step: plan.step,
      })
      const t1 = performance.now()
      const meshes = tileMeshes(plan, nx, nz, baked.heights).map(meshFrom)
      const skirt = skirtMesh(plan, nx, nz, baked.heights)
      if (skirt) meshes.push(meshFrom(skirt))
      const maps = groundMaps(this.course, nx, nz, baked.surfaces).map((data, i) => dataMap(data, nx, nz, i < 2))
      this.addLevel({ plan, nx, nz, heights: baked.heights, surfaces: baked.surfaces, meshes, maps, mapW: nx, mapH: nz })
      this.timing.bakeMs += t1 - t0
      this.timing.buildMs += performance.now() - t1
      onLevel?.(plan.name)
    }
  }

  /** Add one level. Levels go finest first: lookups take the first level that holds a point. */
  addLevel(parts: LevelParts) {
    const { plan, meshes } = parts
    const material = this.makeMaterial(plan, parts.mapW, parts.mapH, parts.maps)
    const group = new THREE.Group()
    group.name = `terrain-${plan.name}`
    for (const mesh of meshes) {
      mesh.material = material
      mesh.receiveShadow = plan.name !== "far"
      mesh.castShadow = false
      mesh.updateMatrix()
      mesh.matrixAutoUpdate = false
      group.add(mesh)
    }
    const level: Level = {
      ...plan,
      nx: parts.nx,
      nz: parts.nz,
      heights: parts.heights,
      surfaces: parts.surfaces,
      group,
      maps: parts.maps,
      mapW: parts.mapW,
      mapH: parts.mapH,
      material,
    }
    this.levels.push(level)
    this.group.add(group)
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

  private makeMaterial(plan: LevelPlan, mapW: number, mapH: number, maps: THREE.Texture[]) {
    const m = new THREE.MeshStandardNodeMaterial()
    const [mapA, mapB, mapP] = maps
    const st = plan.step
    const o = vec2(plan.rect.x0 - st / 2, plan.rect.z0 - st / 2)
    // Texel (i, j) sits on sample (i, j); a padded map just runs past the far edge.
    const size = vec2(mapW * st, mapH * st)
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

export function meshFrom(m: MeshData): THREE.Mesh {
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.BufferAttribute(m.pos, 3))
  g.setAttribute("normal", new THREE.BufferAttribute(m.nor, 3))
  g.setIndex(new THREE.BufferAttribute(m.idx, 1))
  g.computeBoundingSphere()
  g.computeBoundingBox()
  return new THREE.Mesh(g)
}

function dataMap(data: Uint8Array, w: number, h: number, srgb: boolean): THREE.DataTexture {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType)
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
  t.generateMipmaps = true
  mapSampling(t)
  t.needsUpdate = true
  return t
}

/** How every ground map is sampled, whichever path made it. */
export function mapSampling(t: THREE.Texture) {
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.anisotropy = 8
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping
}
