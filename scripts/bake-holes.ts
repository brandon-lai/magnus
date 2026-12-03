// Bakes every hole of every course into a package, at build time, in the format the PRD names
// for streaming holes: a glTF binary whose meshes are compressed with meshopt
// (EXT_meshopt_compression over KHR_mesh_quantization) and whose textures are KTX2 (Basis UASTC,
// Zstd supercompressed; KHR_texture_basisu). The same wasm sim the browser and the server run
// computes the heights and surfaces, and the same builders (game/render/ground.ts) cut the meshes
// and paint the maps, so a packaged hole draws exactly what the device would have baked.
//
// Output: public/holes/<key>/<course>/<NN>.glb.gz and <NN>-lite.glb.gz, plus manifest.json. The
// key hashes every input (see lib/holes-key.cjs); the client asks for its own key's directory, so
// a stale package can never meet a newer sim. Each package gunzips to a plain glTF any viewer
// opens: the ground maps sit in standard material slots (base colour, emissive, occlusion).
// Meshes carry positions and triangles only: normals follow from the height grid the package
// also carries, so the client rebuilds them with the device bake's own function (gridNormal)
// rather than download them, and a packaged hole shades exactly like a device-baked one.
//
// Packages are baked into .next/cache/magnus-holes/<key> (which Vercel keeps between builds) and
// copied into public/, so a build whose inputs have not changed skips the bake. The Basis
// transcoder three.js ships is copied to public/basis/r<revision>/ alongside.
//
//   npx tsx scripts/bake-holes.ts            all courses, skipping if the key's packages exist
//   npx tsx scripts/bake-holes.ts --force    rebake
//   npx tsx scripts/bake-holes.ts --only gannet-head:1 --stats

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { gzipSync } from "node:zlib"
import { Document, NodeIO, type Material, type Texture } from "@gltf-transform/core"
import { EXTMeshoptCompression, KHRMeshQuantization, KHRTextureBasisu } from "@gltf-transform/extensions"
import { reorder } from "@gltf-transform/functions"
import { MeshoptEncoder } from "meshoptimizer"
import { COURSES } from "../lib/courses"
import { holesKey } from "../lib/holes-key.cjs"
import { Sim } from "../lib/sim/wasm"
import { gridSize, groundMaps, planLevels, skirtMesh, tileMeshes, type LevelPlan, type MeshData } from "../game/render/ground"
import type { CourseSpec, HoleInfo } from "../game/types"

const ROOT = resolve(import.meta.dirname, "..")
const args = process.argv.slice(2)
const force = args.includes("--force")
const stats = args.includes("--stats")
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : null

type Basis = {
  BasisEncoder: new () => BasisEncoder
  initializeBasis(): void
}
type BasisEncoder = {
  setCreateKTX2File(b: boolean): void
  setUASTC(b: boolean): void
  setKTX2UASTCSupercompression(b: boolean): void
  setKTX2AndBasisSRGBTransferFunc(b: boolean): void
  setPerceptual(b: boolean): void
  setMipGen(b: boolean): void
  setMipSRGB(b: boolean): void
  setPackUASTCFlags(f: number): void
  setRDOUASTC(b: boolean): void
  setCheckForAlpha(b: boolean): void
  setForceAlpha(b: boolean): void
  setTexType(t: number): void
  setSliceSourceImage(i: number, data: Uint8Array, w: number, h: number, type: number): boolean
  encode(out: Uint8Array): number
  delete(): void
}

async function loadBasis(): Promise<Basis> {
  // ktx2-encoder bundles a build of the Basis Universal encoder (Apache-2.0). Its package exports
  // only a high-level wrapper; the module itself lets us set mip filtering per map.
  const url = pathToFileURL(join(ROOT, "node_modules/ktx2-encoder/dist/basis/basis_encoder.js")).href
  const mod = (await import(url)) as { default: () => Promise<Basis> }
  const basis = await mod.default()
  basis.initializeBasis()
  return basis
}

/**
 * One RGBA8 map as KTX2: UASTC 4×4 (near-lossless; the maps hold flat colour fields with hard
 * edges, which ETC1S would smear), Zstd on top, a full mip chain filtered in the map's own space.
 */
function ktx2(basis: Basis, rgba: Uint8Array, w: number, h: number, srgb: boolean): Uint8Array {
  const e = new basis.BasisEncoder()
  try {
    e.setCreateKTX2File(true)
    e.setTexType(0)
    e.setUASTC(true)
    e.setKTX2UASTCSupercompression(true)
    e.setKTX2AndBasisSRGBTransferFunc(srgb)
    e.setPerceptual(srgb)
    e.setMipGen(true)
    e.setMipSRGB(srgb)
    e.setPackUASTCFlags(1)
    e.setRDOUASTC(false)
    e.setCheckForAlpha(false)
    e.setForceAlpha(true)
    if (!e.setSliceSourceImage(0, rgba, w, h, 0)) throw new Error(`basis: bad source ${w}×${h}`)
    const out = new Uint8Array(Math.ceil(w * h * 4 * 1.4) + 65536)
    const n = e.encode(out)
    if (!n) throw new Error(`basis: encode failed for ${w}×${h}`)
    return out.slice(0, n)
  } finally {
    e.delete()
  }
}

type Baked = { plan: LevelPlan; nx: number; nz: number; heights: Float32Array; surfaces: Uint8Array; maps: Uint8Array[]; mapW: number; mapH: number }

const up4 = (n: number) => Math.ceil(n / 4) * 4

/** Quantize a mesh to 16 bits per component. x and z span the tile; y spans the whole level, so
 *  neighbouring tiles put a shared edge at exactly the same height. */
function quantized(doc: Document, m: MeshData, y0: number, ySpan: number) {
  const n = m.pos.length / 3
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, m.pos[i * 3]); x1 = Math.max(x1, m.pos[i * 3])
    z0 = Math.min(z0, m.pos[i * 3 + 2]); z1 = Math.max(z1, m.pos[i * 3 + 2])
  }
  const sx = x1 - x0 || 1
  const sz = z1 - z0 || 1
  const sy = ySpan || 1
  const q = new Uint16Array(n * 3)
  const unorm = (v: number) => Math.max(0, Math.min(65535, Math.round(v * 65535)))
  for (let i = 0; i < n; i++) {
    q[i * 3] = unorm((m.pos[i * 3] - x0) / sx)
    q[i * 3 + 1] = unorm((m.pos[i * 3 + 1] - y0) / sy)
    q[i * 3 + 2] = unorm((m.pos[i * 3 + 2] - z0) / sz)
  }
  const position = doc.createAccessor().setType("VEC3").setArray(q).setNormalized(true)
  const indices = doc.createAccessor().setType("SCALAR").setArray(m.idx)
  return { position, indices, translation: [x0, y0, z0] as [number, number, number], scale: [sx, sy, sz] as [number, number, number] }
}

async function packageDoc(course: CourseSpec, info: HoleInfo, baked: Baked[], lite: boolean, basisMaps: Map<string, Uint8Array[]>): Promise<Document> {
  const doc = new Document()
  doc.createExtension(KHRMeshQuantization).setRequired(true)
  doc.createExtension(KHRTextureBasisu).setRequired(true)
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE })
  const buffer = doc.createBuffer()
  const scene = doc.createScene(`${course.id}-${info.spec.number}`)
  scene.setExtras({ magnus: { format: 1, course: course.id, hole: info.spec.number, lite } })
  doc.getRoot().setDefaultScene(scene)
  const grids: (() => void)[] = []
  for (const L of baked) {
    const plan = { ...L.plan, stride: L.plan.name === "hole" && lite ? 2 : L.plan.stride }
    const node = doc.createNode(plan.name)
    scene.addChild(node)
    const ktx = basisMaps.get(plan.name)!
    const tex = ktx.map((bytes, i): Texture => doc.createTexture(`${plan.name}-${"ABP"[i]}`).setMimeType("image/ktx2").setImage(bytes))
    const mat: Material = doc
      .createMaterial(`ground-${plan.name}`)
      .setBaseColorTexture(tex[0])
      .setEmissiveTexture(tex[1])
      .setOcclusionTexture(tex[2])
      .setMetallicFactor(0)
      .setRoughnessFactor(1)
    let y0 = Infinity
    let y1 = -Infinity
    for (const h of L.heights) {
      y0 = Math.min(y0, h)
      y1 = Math.max(y1, h)
    }
    const meshes = tileMeshes(plan, L.nx, L.nz, L.heights)
    const skirt = skirtMesh(plan, L.nx, L.nz, L.heights)
    const parts: [MeshData, boolean][] = meshes.map((m) => [m, false])
    if (skirt) parts.push([skirt, true])
    parts.forEach(([m, isSkirt], k) => {
      const lo = isSkirt ? y0 - plan.skirt : y0
      const q = quantized(doc, m, lo, y1 - lo)
      for (const a of [q.position, q.indices]) a.setBuffer(buffer)
      const prim = doc.createPrimitive().setAttribute("POSITION", q.position).setIndices(q.indices).setMaterial(mat)
      const mesh = doc.createMesh(`${plan.name}-${isSkirt ? "skirt" : k}`).addPrimitive(prim)
      node.addChild(doc.createNode(mesh.getName()).setMesh(mesh).setTranslation(q.translation).setScale(q.scale))
    })
    // The grids the game reads directly: heights for placing things on the ground and reading
    // greens, surfaces for the lie. Not drawn, so they ride as named accessors, packed so each
    // element is 4 bytes (meshopt's attribute codec needs that): heights as 16-bit fractions of
    // the level's height range (under 2 mm on the widest level, 0.05 mm on a green), surfaces as
    // four ids per element.
    const hq = new Uint16Array(L.heights.length + (L.heights.length & 1))
    const span = y1 - y0 || 1
    for (let i = 0; i < L.heights.length; i++) hq[i] = Math.round(((L.heights[i] - y0) / span) * 65535)
    const surf = new Uint8Array(up4(L.surfaces.length))
    surf.set(L.surfaces)
    // Added after reorder(), whose prune step would drop accessors no mesh references.
    grids.push(() => {
      doc.createAccessor(`${plan.name}.heights`).setType("VEC2").setArray(hq).setNormalized(true).setBuffer(buffer)
      doc.createAccessor(`${plan.name}.surfaces`).setType("VEC4").setArray(surf).setBuffer(buffer)
    })
    node.setExtras({ level: plan, nx: L.nx, nz: L.nz, mapW: L.mapW, mapH: L.mapH, y0, y1 })
  }
  // Vertex and triangle order tuned for meshopt's codecs: about 40% smaller than grid order.
  await doc.transform(reorder({ encoder: MeshoptEncoder, target: "size" }))
  for (const add of grids) add()
  return doc
}

async function main() {
  const t0 = performance.now()
  const key = holesKey(ROOT)
  const cacheRoot = join(ROOT, ".next/cache/magnus-holes")
  const publicRoot = join(ROOT, "public/holes")
  const out = join(cacheRoot, key)
  const manifestPath = join(out, "manifest.json")
  // Only the current key's packages are ever requested; drop the rest.
  for (const root of [cacheRoot, publicRoot]) if (existsSync(root)) for (const d of readdirSync(root)) if (d !== key) rmSync(join(root, d), { recursive: true, force: true })
  // Under the three.js revision (THREE.REVISION, the minor of its version), so the transcoder's
  // URL changes whenever its code does.
  const REVISION = JSON.parse(readFileSync(join(ROOT, "node_modules/three/package.json"), "utf8")).version.split(".")[1]
  rmSync(join(ROOT, "public/basis"), { recursive: true, force: true })
  cpSync(join(ROOT, "node_modules/three/examples/jsm/libs/basis"), join(ROOT, `public/basis/r${REVISION}`), {
    recursive: true,
    filter: (f) => !f.endsWith(".md"),
  })
  const publish = () => cpSync(out, join(publicRoot, key), { recursive: true })
  if (!force && !only && existsSync(manifestPath)) {
    publish()
    console.log(`holes: packages for ${key} restored from the build cache`)
    return
  }
  await MeshoptEncoder.ready
  const basis = await loadBasis()
  const io = new NodeIO()
    .registerExtensions([KHRMeshQuantization, KHRTextureBasisu, EXTMeshoptCompression])
    .registerDependencies({ "meshopt.encoder": MeshoptEncoder })
  const sim = await Sim.load(readFileSync(join(ROOT, "public/sim/magnus_sim.wasm")))
  const manifest: { key: string; format: number; courses: Record<string, Record<number, { full: number; lite: number }>> } = {
    key,
    format: 1,
    courses: {},
  }
  let total = 0
  for (const course of COURSES) {
    sim.call({ cmd: "load_course", course: course as unknown as Record<string, unknown> })
    const entry: Record<number, { full: number; lite: number }> = {}
    for (const spec of course.holes) {
      if (only && only !== `${course.id}:${spec.number}` && only !== course.id) continue
      const th = performance.now()
      const info = sim.call<HoleInfo>({ cmd: "hole_info", course: course.id, hole: spec.number })
      const baked: Baked[] = []
      const basisMaps = new Map<string, Uint8Array[]>()
      let encMs = 0
      for (const plan of planLevels(info, false)) {
        const { nx, nz } = gridSize(plan)
        const b = sim.bake({ course: course.id, hole: spec.number, x0: plan.rect.x0, z0: plan.rect.z0, nx, nz, step: plan.step })
        const mapW = up4(nx)
        const mapH = up4(nz)
        const maps = groundMaps(course, nx, nz, b.surfaces, mapW, mapH)
        const te = performance.now()
        basisMaps.set(plan.name, maps.map((m, i) => ktx2(basis, m, mapW, mapH, i < 2)))
        encMs += performance.now() - te
        baked.push({ plan, nx, nz, heights: b.heights, surfaces: b.surfaces, maps, mapW, mapH })
      }
      const dir = join(out, course.id)
      mkdirSync(dir, { recursive: true })
      const sizes = { full: 0, lite: 0 }
      for (const lite of [false, true]) {
        const doc = await packageDoc(course, info, baked, lite, basisMaps)
        const glb = await io.writeBinary(doc)
        // Gzipped here because Vercel's CDN compresses only an allowlist of MIME types, and glTF
        // isn't on it. Meshopt's output is built to be gzipped after (40% smaller over all
        // holes); the KTX2 maps are already Zstd-compressed and pass through.
        const gz = gzipSync(glb, { level: 9 })
        const name = `${String(spec.number).padStart(2, "0")}${lite ? "-lite" : ""}.glb.gz`
        writeFileSync(join(dir, name), gz)
        sizes[lite ? "lite" : "full"] = gz.byteLength
        total += gz.byteLength
        if (stats && !lite) report(doc, glb, gz, basisMaps)
      }
      entry[spec.number] = sizes
      console.log(
        `holes: ${course.id} ${spec.number}  ${(sizes.full / 1e6).toFixed(2)} MB, lite ${(sizes.lite / 1e6).toFixed(2)} MB` +
          `  (${Math.round(performance.now() - th)} ms, KTX2 ${Math.round(encMs)} ms)`,
      )
    }
    if (Object.keys(entry).length) manifest.courses[course.id] = entry
  }
  if (!only) writeFileSync(manifestPath, JSON.stringify(manifest))
  publish()
  console.log(`holes: ${key}  ${(total / 1e6).toFixed(1)} MB in ${((performance.now() - t0) / 1000).toFixed(1)} s`)
}

function report(doc: Document, glb: Uint8Array, gz: Uint8Array, maps: Map<string, Uint8Array[]>) {
  // Raw (uncompressed) bytes per accessor kind, against the glb's total.
  const raw: Record<string, number> = {}
  for (const a of doc.getRoot().listAccessors()) {
    const usage = a.getName().includes(".") ? a.getName().split(".")[1] : a.getType() === "SCALAR" ? "indices" : "positions"
    raw[usage] = (raw[usage] ?? 0) + a.getByteLength()
  }
  const ktx = [...maps.values()].flat().reduce((s, b) => s + b.byteLength, 0)
  console.log("  raw accessors", Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, `${(v / 1e6).toFixed(2)} MB`])))
  console.log(`  ktx2 maps ${(ktx / 1e6).toFixed(2)} MB, glb ${(glb.byteLength / 1e6).toFixed(2)} MB, gzipped ${(gz.byteLength / 1e6).toFixed(2)} MB`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
