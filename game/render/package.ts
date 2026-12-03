// Hole packages: each hole's ground baked at build time (scripts/bake-holes.ts) into a glTF
// binary with KTX2 (Basis UASTC) maps and meshopt-compressed, quantized meshes, the per-hole
// format the PRD names, gzipped for the wire. The loader rebuilds exactly what the device bake
// would make: every vertex snaps back onto its grid sample, heights come from the level's own
// height grid, and normals come from the same gridNormal() the device bake uses. Anything wrong
// with a package (missing, stale, unreadable) returns null and the hole is baked on the device.

import * as THREE from "three/webgpu"
import type { GLTF, GLTFLoader, GLTFParser } from "three/examples/jsm/loaders/GLTFLoader.js"
import type { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js"
import { HOLES_KEY } from "@/lib/assets"
import type { CourseSpec, HoleInfo } from "../types"
import { gridNormal, planLevels, type LevelPlan } from "./ground"
import { mapSampling, meshFrom, type LevelParts } from "./terrain"

/** The package format this loader reads (scene extras `magnus.format`). */
const FORMAT = 1

export function packageUrl(course: string, hole: number, lite: boolean): string {
  return `/holes/${HOLES_KEY}/${course}/${String(hole).padStart(2, "0")}${lite ? "-lite" : ""}.glb.gz`
}

/** A downloaded package: the glb, and the bytes that crossed the network. */
type Download = { glb: ArrayBuffer; bytes: number }

// Downloads started ahead of need. The loader takes its entry out; at most two are held.
const pending = new Map<string, Promise<Download | null>>()

async function download(url: string): Promise<Download | null> {
  try {
    const r = await fetch(url)
    if (!r.ok) return null
    const body = await r.arrayBuffer()
    return { glb: await gunzip(body), bytes: body.byteLength }
  } catch {
    return null
  }
}

/** Packages are gzipped at bake time, because Vercel's CDN compresses only an allowlist of MIME
 * types and glTF isn't on it. A server that decoded one on the way hands over the glb itself. */
function gunzip(body: ArrayBuffer): Promise<ArrayBuffer> {
  const b = new Uint8Array(body, 0, Math.min(2, body.byteLength))
  if (b[0] !== 0x1f || b[1] !== 0x8b) return Promise.resolve(body)
  return new Response(new Blob([body]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()
}

/** Start downloading a hole's package so it is in memory before the player reaches its tee. */
export function prefetchPackage(course: string, hole: number, lite: boolean) {
  if (!HOLES_KEY) return
  const url = packageUrl(course, hole, lite)
  if (pending.has(url)) return
  pending.set(url, download(url))
  while (pending.size > 2) pending.delete(pending.keys().next().value!)
}

let loader: { renderer: THREE.WebGPURenderer; gltf: Promise<GLTFLoader>; ktx2: KTX2Loader | null } | null = null

function gltfLoader(renderer: THREE.WebGPURenderer): Promise<GLTFLoader> {
  if (loader?.renderer === renderer) return loader.gltf
  disposePackageLoader()
  const entry: NonNullable<typeof loader> = { renderer, gltf: null!, ktx2: null }
  entry.gltf = (async () => {
    const [{ GLTFLoader }, { KTX2Loader }, { MeshoptDecoder }] = await Promise.all([
      import("three/examples/jsm/loaders/GLTFLoader.js"),
      import("three/examples/jsm/loaders/KTX2Loader.js"),
      import("three/examples/jsm/libs/meshopt_decoder.module.js"),
    ])
    await MeshoptDecoder.ready
    // The transcoder picks the GPU's own block format (ASTC or BC7 on desktops and phones).
    entry.ktx2 = new KTX2Loader().setTranscoderPath(`/basis/r${THREE.REVISION}/`).detectSupport(renderer)
    return new GLTFLoader().setKTX2Loader(entry.ktx2).setMeshoptDecoder(MeshoptDecoder)
  })()
  loader = entry
  return entry.gltf
}

/** Stop the transcoder's workers (when the course view closes). */
export function disposePackageLoader() {
  loader?.ktx2?.dispose()
  loader = null
}

export type PackageLoad = { levels: LevelParts[]; bytes: number; fetchMs: number; decodeMs: number }

type LevelExtras = { level: LevelPlan; nx: number; nz: number; mapW: number; mapH: number; y0: number; y1: number }

/** A hole's ground from its package, or null when there is no usable package. */
export async function loadPackage(
  renderer: THREE.WebGPURenderer,
  course: CourseSpec,
  info: HoleInfo,
  lite: boolean,
): Promise<PackageLoad | null> {
  if (!HOLES_KEY) return null
  const url = packageUrl(course.id, info.spec.number, lite)
  const t0 = performance.now()
  const ahead = pending.get(url)
  pending.delete(url)
  const [dl, gltfL] = await Promise.all([ahead ?? download(url), gltfLoader(renderer).catch(() => null)])
  const t1 = performance.now()
  if (!dl || !gltfL) return null
  // Nothing below reaches the GPU until the terrain draws, so on failure dropping the
  // references frees everything.
  try {
    const gltf: GLTF = await gltfL.parseAsync(dl.glb, "")
    const tag = gltf.scene.userData.magnus as { format: number; course: string; hole: number; lite: boolean } | undefined
    if (!tag || tag.format !== FORMAT || tag.course !== course.id || tag.hole !== info.spec.number || tag.lite !== lite)
      throw new Error(`package ${url} is for another hole or format`)
    const plans = planLevels(info, lite)
    const nodes = gltf.scene.children
    if (nodes.length !== plans.length) throw new Error(`package ${url} has ${nodes.length} levels`)
    const levels: LevelParts[] = []
    for (let k = 0; k < nodes.length; k++) {
      const x = nodes[k].userData as LevelExtras
      if (JSON.stringify(x.level) !== JSON.stringify(plans[k])) throw new Error(`package ${url}: level ${k} differs from this build`)
      levels.push(await levelParts(gltf.parser, nodes[k], x))
    }
    return { levels, bytes: dl.bytes, fetchMs: t1 - t0, decodeMs: performance.now() - t1 }
  } catch (e) {
    console.warn("Hole package unusable; baking on the device instead.", e)
    return null
  }
}

async function levelParts(parser: GLTFParser, node: THREE.Object3D, x: LevelExtras): Promise<LevelParts> {
  const plan = x.level
  const { nx, nz } = x
  const n = nx * nz
  const q = components(await accessor(parser, `${plan.name}.heights`), n) as Uint16Array
  const span = x.y1 - x.y0 || 1
  const heights = new Float32Array(n)
  for (let i = 0; i < n; i++) heights[i] = x.y0 + (q[i] / 65535) * span
  const surfaces = new Uint8Array(components(await accessor(parser, `${plan.name}.surfaces`), n))

  const meshes: THREE.Mesh[] = []
  let maps: THREE.Texture[] | null = null
  const st = plan.step
  const { x0, z0 } = plan.rect
  for (const child of node.children) {
    if (!(child instanceof THREE.Mesh)) continue
    const g = child.geometry as THREE.BufferGeometry
    const p = g.getAttribute("position")
    const skirt = String(child.userData.name ?? child.name).includes("skirt")
    const pos = new Float32Array(p.count * 3)
    const nor = new Float32Array(p.count * 3)
    const T = child.position
    const S = child.scale
    for (let i = 0; i < p.count; i++) {
      const gi = Math.min(nx - 1, Math.max(0, Math.round((T.x + p.getX(i) * S.x - x0) / st)))
      const gj = Math.min(nz - 1, Math.max(0, Math.round((T.z + p.getZ(i) * S.z - z0) / st)))
      const h = heights[gj * nx + gi]
      const o = i * 3
      pos[o] = x0 + gi * st
      pos[o + 2] = z0 + gj * st
      if (skirt) {
        // A skirt vertex is either on the level's edge or hanging `skirt` metres below it.
        pos[o + 1] = T.y + p.getY(i) * S.y < h - plan.skirt / 2 ? h - plan.skirt : h
        nor[o + 1] = 1
      } else {
        pos[o + 1] = h
        gridNormal(heights, nx, nz, st, gi, gj, nor, o)
      }
    }
    const idx = g.index!.array as Uint16Array | Uint32Array
    meshes.push(meshFrom({ pos, nor, idx: idx.slice() }))
    if (!maps) {
      const m = child.material as THREE.MeshStandardMaterial
      if (!m.map || !m.emissiveMap || !m.aoMap) throw new Error(`level ${plan.name} is missing a map`)
      maps = [m.map, m.emissiveMap, m.aoMap]
    }
  }
  if (!maps || !meshes.length) throw new Error(`level ${plan.name} is empty`)
  // The same colour handling and sampling as the device bake's maps (terrain.ts dataMap).
  maps[0].colorSpace = THREE.SRGBColorSpace
  maps[1].colorSpace = THREE.SRGBColorSpace
  maps[2].colorSpace = THREE.NoColorSpace
  for (const t of maps) mapSampling(t)
  return { plan, nx, nz, heights, surfaces, meshes, maps, mapW: x.mapW, mapH: x.mapH }
}

type Attr = THREE.BufferAttribute | THREE.InterleavedBufferAttribute

async function accessor(parser: GLTFParser, name: string): Promise<Attr> {
  const i = (parser.json.accessors as { name?: string }[]).findIndex((a) => a.name === name)
  if (i < 0) throw new Error(`no accessor ${name}`)
  return (await parser.getDependency("accessor", i)) as Attr
}

/** The first `n` raw components of an accessor, in element order. */
function components(a: Attr, n: number): Uint16Array | Uint8Array {
  if (a instanceof THREE.InterleavedBufferAttribute) {
    const src = a.data.array as Uint16Array | Uint8Array
    const out = new (src.constructor as Uint16ArrayConstructor | Uint8ArrayConstructor)(n)
    for (let i = 0; i < n; i++) {
      const e = Math.floor(i / a.itemSize)
      out[i] = src[e * a.data.stride + a.offset + (i % a.itemSize)]
    }
    return out
  }
  const src = a.array as Uint16Array | Uint8Array
  if (src.length < n) throw new Error("grid accessor too short")
  return src.subarray(0, n)
}
