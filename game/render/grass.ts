// Blades of grass near the camera and around the ball: the near tier of the PRD's method for turf
// ("instanced blades near the camera, shells or textures in the mid-range, impostors far away").
// The ground's own textures (terrain.ts) are the mid-range and its far level is the distance;
// this draws the blades, which is what lets rough swallow a ball and a lie read up close.
//
// Nothing is stored per blade. Each instance finds its world cell from its index and a grid
// corner that follows the camera (or the ball), and the cell's hash fixes where in the cell the
// blade grows, how tall it stands, which way it leans and its tint. A blade therefore stays put
// while the grid slides under it, and moving the grid is one uniform. Roots sit on the hole's
// own height grid, split along the same diagonals as the ground's mesh (ground.ts tileMeshes),
// so a blade grows out of the turf you see instead of floating over it. Its height, density and
// colour come from the maps the ground paints with (ground.ts groundMaps): a blade is the ground
// it stands on, stood up.
//
// Wind follows the method of the wind study in gokayfem/glsl-studies (MIT; see CREDITS.md):
// gust fronts that travel downwind across the field, a sin^8 pulse per front under a slow
// envelope, sampled once per blade at its root with per-blade gain, lag and flutter, and a
// cantilever bend that grows toward the tip.

import * as THREE from "three/webgpu"
import {
  Fn,
  If,
  abs,
  cameraPosition,
  cameraViewMatrix,
  clamp,
  cos,
  dot,
  float,
  floor,
  fract,
  hash,
  int,
  instanceIndex,
  ivec2,
  length,
  max,
  min,
  mix,
  normalize,
  positionGeometry,
  pow,
  select,
  sin,
  smoothstep,
  texture,
  textureLoad,
  uint,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from "three/tsl"
import type { CourseSpec } from "../types"
import { noiseTexture } from "./noise"
import { PALETTES } from "./palette"
import type { Level, Terrain } from "./terrain"

const BALL_R = 0.02135
/** Distance between gust fronts, m. A front rides the air, so it crosses the ground at the wind's
 *  speed (glsl-studies WIND.md: "the gust travels in the mean-flow direction"). */
const GUST_WAVE = 11
const TAU = Math.PI * 2

type FieldSpec = {
  name: string
  /** Cell size, m: one blade per cell at most. */
  spacing: number
  /** Cells per side. */
  grid: number
  /** Blade width at the root, m, for short grass and for long (blades in long grass are tufts). */
  width: [number, number]
  /** Grass shorter than this grows no blades in this field, m. */
  minGrass: number
} & (
  | {
      kind: "camera"
      /** How much of the grid lies behind the camera, m. */
      back: number
      /** Where blades start to thin and where the last one goes, m from the camera, for short
       *  grass (first cut) and for long grass (rough and up). */
      short: [number, number]
      tall: [number, number]
      /** Fade in over this band, m from the camera, taking over from a finer field. */
      inner?: [number, number]
    }
  | {
      kind: "ball"
      /** Thin out over this band of distance from the ball, m. */
      radius: [number, number]
      /** And over this band of distance from the camera, m: the patch only matters close up. */
      camera: [number, number]
    }
)

/**
 * Near: every grass longer than a fairway, one blade per 6 cm square. Far: rough and longer only,
 * sparser and broader, out to where a blade is a few pixels across. Ball: for the close look at
 * the lie only (camera within about 2 m), blades a few millimetres wide, 8 mm apart, around a
 * ball in the first cut or longer; the near field hands over to it. At address distance it read
 * as a lighter square round the ball, so it stays out of every other view. Fairways and tees grow
 * none: real turf there is millimetres apart, and a sparse fuzz on it read as a dirty disc, so
 * the ground's grain draws it. Phones get about half the blades.
 */
function fields(lite: boolean): FieldSpec[] {
  const near: FieldSpec = lite
    ? { name: "near", kind: "camera", spacing: 0.08, grid: 180, width: [0.016, 0.026], minGrass: 0.02, back: 2, short: [3.5, 5], tall: [5, 7] }
    : { name: "near", kind: "camera", spacing: 0.06, grid: 280, width: [0.012, 0.02], minGrass: 0.02, back: 2, short: [3.5, 5.5], tall: [6, 8.4] }
  const far: FieldSpec = lite
    ? { name: "far", kind: "camera", spacing: 0.2, grid: 150, width: [0.04, 0.05], minGrass: 0.05, back: 4, short: [0, 0], tall: [12, 15], inner: [5, 7] }
    : { name: "far", kind: "camera", spacing: 0.14, grid: 250, width: [0.03, 0.04], minGrass: 0.05, back: 4, short: [0, 0], tall: [13, 17], inner: [6, 8.4] }
  const ball: FieldSpec = lite
    ? { name: "ball", kind: "ball", spacing: 0.012, grid: 160, width: [0.0035, 0.008], minGrass: 0.02, radius: [0.5, 0.95], camera: [1.6, 2.6] }
    : { name: "ball", kind: "ball", spacing: 0.008, grid: 240, width: [0.0025, 0.006], minGrass: 0.02, radius: [0.5, 0.95], camera: [1.6, 2.6] }
  return [near, far, ball]
}

/** A level's ground for the shader: its height grid as a float texture, and its maps. */
type LevelGPU = {
  x0: number
  z0: number
  x1: number
  z1: number
  /** Mesh cell size, m (the level's step times its stride). */
  cell: number
  stride: number
  cellsX: number
  cellsZ: number
  heights: THREE.DataTexture
  maps: THREE.Texture[]
  mapO: [number, number]
  mapSize: [number, number]
}

function levelGPU(L: Level): LevelGPU {
  const heights = new THREE.DataTexture(L.heights, L.nx, L.nz, THREE.RedFormat, THREE.FloatType)
  heights.minFilter = heights.magFilter = THREE.NearestFilter
  heights.generateMipmaps = false
  heights.needsUpdate = true
  return {
    x0: L.rect.x0,
    z0: L.rect.z0,
    x1: L.rect.x1,
    z1: L.rect.z1,
    cell: L.step * L.stride,
    stride: L.stride,
    cellsX: Math.floor((L.nx - 1) / L.stride),
    cellsZ: Math.floor((L.nz - 1) / L.stride),
    heights,
    maps: L.maps,
    mapO: [L.rect.x0 - L.step / 2, L.rect.z0 - L.step / 2],
    mapSize: [L.mapW * L.step, L.mapH * L.step],
  }
}

type Vars = { h: THREE.Node<"float">; grad: THREE.Node<"vec2">; A: THREE.Node<"vec4">; B: THREE.Node<"vec4">; P: THREE.Node<"vec4"> }
const uniform2 = () => uniform(new THREE.Vector2(0, 0))
type Uniform2 = ReturnType<typeof uniform2>

/** Ground height and slope at `p` as the level's mesh draws it, and the level's maps there. */
function groundAt(L: LevelGPU, p: THREE.Node<"vec2">, out: Vars) {
  const fx = p.x.sub(L.x0).div(L.cell)
  const fz = p.y.sub(L.z0).div(L.cell)
  const ci = clamp(floor(fx), 0, L.cellsX - 1).toVar()
  const cj = clamp(floor(fz), 0, L.cellsZ - 1).toVar()
  const u = clamp(fx.sub(ci), 0, 1).toVar()
  const v = clamp(fz.sub(cj), 0, 1).toVar()
  const gi = ci.mul(L.stride)
  const gj = cj.mul(L.stride)
  const s = L.stride
  const a = textureLoad(L.heights, ivec2(int(gi), int(gj))).x.toVar()
  const b = textureLoad(L.heights, ivec2(int(gi.add(s)), int(gj))).x.toVar()
  const c = textureLoad(L.heights, ivec2(int(gi), int(gj.add(s)))).x.toVar()
  const d = textureLoad(L.heights, ivec2(int(gi.add(s)), int(gj.add(s)))).x.toVar()
  // The mesh splits each cell along its flatter diagonal (ground.ts tileMeshes): a-d, or b-c.
  const hAD = select(u.greaterThanEqual(v), a.add(b.sub(a).mul(u)).add(d.sub(b).mul(v)), a.add(c.sub(a).mul(v)).add(d.sub(c).mul(u)))
  const hBC = select(
    u.add(v).lessThanEqual(1),
    a.add(b.sub(a).mul(u)).add(c.sub(a).mul(v)),
    d.add(c.sub(d).mul(float(1).sub(u))).add(b.sub(d).mul(float(1).sub(v))),
  )
  out.h.assign(select(abs(a.sub(d)).lessThan(abs(b.sub(c))), hAD, hBC))
  // Shading takes the bilinear slope, which runs on smoothly across the diagonals the way the
  // mesh's own vertex normals do.
  out.grad.assign(vec2(b.sub(a).mul(float(1).sub(v)).add(d.sub(c).mul(v)), c.sub(a).mul(float(1).sub(u)).add(d.sub(b).mul(u))).div(L.cell))
  const uv = p.sub(vec2(L.mapO[0], L.mapO[1])).div(vec2(L.mapSize[0], L.mapSize[1]))
  out.A.assign(texture(L.maps[0], uv).level(float(0)))
  out.B.assign(texture(L.maps[1], uv).level(float(0)))
  out.P.assign(texture(L.maps[2], uv).level(float(0)))
}

export class Grass {
  readonly group = new THREE.Group()
  /** Wind at the flag's height (x, z), m/s, gusts included. */
  readonly wind = uniform(new THREE.Vector2(0, 0))
  /** The mean wind's direction: gust fronts line up across it. */
  readonly mean = uniform(new THREE.Vector2(1, 0))
  /** How far the air has travelled, m, wrapped at the gust envelope's repeat. */
  readonly advect = uniform(0)
  /** Resting ball's centre. */
  readonly ball = uniform(new THREE.Vector3(0, -1e4, 0))
  /** Metres per drawn pixel per metre of distance: no blade goes thinner than about a pixel. */
  readonly pixel = uniform(0.001)
  private readonly corners: { spec: FieldSpec; corner: Uniform2 }[] = []
  private readonly textures: THREE.Texture[] = []
  private readonly dir = new THREE.Vector3()
  private readonly fwd = new THREE.Vector2(1, 0)

  constructor(
    private readonly terrain: Terrain,
    private readonly course: Pick<CourseSpec, "style" | "outer">,
    lite: boolean,
  ) {
    this.group.name = "grass"
    const g = terrain.level("green")
    const h = terrain.level("hole")
    if (!g || !h) return
    const green = levelGPU(g)
    const hole = levelGPU(h)
    this.textures.push(green.heights, hole.heights)
    const all = fields(lite)
    const patch = all.find((f) => f.kind === "ball")
    for (const spec of all) {
      const corner = uniform2()
      this.corners.push({ spec, corner })
      this.group.add(this.field(spec, corner, green, hole, spec.name === "near" ? patch : undefined))
    }
  }

  /** One field's mesh. `patch`, given to the near field, is the ball's patch it gives way to. */
  private field(f: FieldSpec, corner: Uniform2, green: LevelGPU, hole: LevelGPU, patch?: FieldSpec): THREE.Mesh {
    const noise = noiseTexture()
    const { wind, mean, advect, ball, pixel } = this
    const axis = this.terrain.axis
    const origin = this.terrain.origin
    const G = f.grid
    const sp = f.spacing
    const vCol = varyingProperty("vec3", "vBladeColor")
    const vNor = varyingProperty("vec3", "vBladeNormal")

    const blade = Fn(() => {
      const out = vec3(0, -1e4, 0).toVar()
      const idx = float(instanceIndex)
      const row = floor(idx.add(0.5).div(G))
      const col = idx.sub(row.mul(G))
      // Offset so a cell's index is positive before it becomes an unsigned seed.
      const off = vec2(col, row).add(corner).add(1048576)
      const seed = uint(off.x).mul(uint(73856093)).bitXor(uint(off.y).mul(uint(19349663))).toVar()
      const rnd = (k: number) => hash(seed.add(uint(k * 7919)))
      const root = vec2(col, row).add(corner).add(vec2(rnd(1), rnd(2))).mul(sp).toVar()
      const cam = cameraPosition
      const dxz = length(root.sub(cam.xz)).toVar()
      const rank = rnd(3).toVar()
      const toBall = root.sub(ball.xz).toVar()
      const rho = length(toBall).toVar()
      // Could this blade show at all? Settled before any texture is read: the horizontal
      // distance never exceeds the true one, so this only ever rejects blades that can't show.
      const maybe =
        f.kind === "camera"
          ? rank.lessThan(float(1).sub(smoothstep(f.tall[0], f.tall[1], dxz)))
          : rho.lessThan(f.radius[1]).and(dxz.lessThan(f.camera[1]))
      // Only on the hole's own ground, thinning out toward its edge rather than stopping on a line.
      const edge = min(min(root.x.sub(hole.x0), float(hole.x1).sub(root.x)), min(root.y.sub(hole.z0), float(hole.z1).sub(root.y))).toVar()
      If(maybe.and(edge.greaterThan(0.75)), () => {
        const look: Vars = { h: float(0).toVar(), grad: vec2(0, 0).toVar(), A: vec4(0).toVar(), B: vec4(0).toVar(), P: vec4(0).toVar() }
        const inGreen = root.x.greaterThan(green.x0).and(root.x.lessThan(green.x1)).and(root.y.greaterThan(green.z0)).and(root.y.lessThan(green.z1))
        If(inGreen, () => groundAt(green, root, look)).Else(() => groundAt(hole, root, look))
        const { h, grad, A, B, P } = look
        const grass = P.z.mul(0.5).toVar()
        const rootP = vec3(root.x, h, root.y)
        const d3 = length(rootP.sub(cam)).toVar()
        const tallness = smoothstep(0.02, 0.1, grass).toVar()
        // How fully the ball's patch covers this spot: only while the ball is down in the grass
        // (not flying over it) and the camera is close.
        const patchReach = (p: FieldSpec) =>
          p.kind === "ball"
            ? float(1)
                .sub(smoothstep(p.radius[0], p.radius[1], rho))
                .mul(float(1).sub(smoothstep(p.camera[0], p.camera[1], d3)))
                .mul(float(1).sub(smoothstep(0.15, 0.5, ball.y.sub(h))))
            : float(0)
        let reach: THREE.Node<"float">
        if (f.kind === "camera") {
          const fin = mix(float(f.short[0]), float(f.tall[0]), tallness)
          const fout = mix(float(f.short[1]), float(f.tall[1]), tallness)
          reach = float(1).sub(smoothstep(fin, fout, d3))
          if (f.inner) reach = reach.mul(smoothstep(f.inner[0], f.inner[1], d3))
          // Cross-fade into the ball's finer patch, so a close look shows only fine blades.
          if (patch) reach = reach.mul(float(1).sub(patchReach(patch)))
        } else {
          reach = patchReach(f)
        }
        const enough = smoothstep(f.minGrass * 0.8, f.minGrass, grass)
        const fringe = smoothstep(0.75, 4, edge)
        // A ball at rest has pressed down the blades under it.
        const resting = abs(ball.y.sub(h).sub(BALL_R)).lessThan(0.05)
        const under = select(resting, smoothstep(BALL_R * 0.7, BALL_R * 1.05, rho), float(1))
        // Blades just inside the density line come in small, so nothing pops as the grid moves.
        const k = clamp(P.w.mul(reach).mul(enough).mul(fringe).sub(rank).div(0.12), 0, 1)
          .mul(smoothstep(0.25, 0.6, d3))
          .mul(under)
          .toVar()
        If(k.greaterThan(0.001), () => {
          const side = positionGeometry.x
          const t = positionGeometry.y
          const H = grass.mul(rnd(4).mul(0.7).add(0.65)).mul(k)
          const width = mix(float(f.width[0]), float(f.width[1]), tallness).mul(rnd(5).mul(0.4).add(0.8))
          const halfW = max(width, d3.mul(pixel).mul(0.9)).mul(0.5).mul(mix(0.5, 1, k))
          // Face the camera, mostly: a blade seen edge-on is a line, and turf seen from a stance
          // is all faces. A share of each blade's own heading keeps them from turning in step.
          const toRoot = normalize(root.sub(cam.xz).add(vec2(1e-4, 0)))
          const across = vec2(toRoot.y.negate(), toRoot.x)
          const ang = rnd(7).mul(TAU)
          const own = vec2(cos(ang), sin(ang))
          const ownS = select(dot(own, across).greaterThanEqual(0), own, own.negate())
          const wAxis = normalize(mix(across, ownS, 0.3)).toVar()
          // At rest a blade leans its own way, further in long grass that flops.
          const lAng = rnd(6).mul(TAU)
          const lean = vec2(cos(lAng), sin(lAng)).mul(mix(0.12, 0.5, smoothstep(0.05, 0.3, grass)).mul(rnd(8).mul(0.6).add(0.4)))
          // Wind: a sin^8 pulse per gust front, fronts riding downwind on the air, a slow
          // envelope over three fronts, a small lag per blade, and flutter once a blade is loaded.
          const ws = length(wind)
          const wdir = wind.div(max(ws, 1e-3))
          const cyc = advect.sub(dot(root, mean)).div(GUST_WAVE).add(rnd(9).sub(0.5).mul(0.035))
          const ph = fract(cyc).mul(TAU)
          const g0 = float(0.5).sub(cos(ph).mul(0.5))
          const g2 = g0.mul(g0)
          const gust = g2.mul(g2).mul(g2.mul(g2))
          const env = cos(cyc.mul(TAU / 3)).mul(0.16).add(0.84)
          const flex = mix(0.45, 1.25, smoothstep(0.02, 0.3, grass))
          const steady = min(ws.mul(0.026), 0.32)
          const puff = min(ws.mul(0.034), 0.42).mul(gust).mul(env).mul(mix(0.82, 1.18, rnd(10)))
          const load = clamp(ws.div(12), 0, 1).mul(gust)
          const flutter = sin(ph.mul(8).add(rnd(11).mul(TAU))).mul(smoothstep(0.18, 0.76, load)).mul(0.08)
          // Beside a resting ball, blades part around it, outweighing their own lean: a wider nest
          // in long grass, which the ball pressed open as it settled.
          const nest = max(grass.mul(0.55), BALL_R * 2.4)
          const push = select(resting, float(1).sub(smoothstep(BALL_R, nest, rho)), float(0))
          const bend = lean
            .mul(float(1).sub(push))
            .add(wdir.mul(steady.add(puff).mul(flex)))
            .add(vec2(wdir.y.negate(), wdir.x).mul(flutter.mul(flex)))
            .add(normalize(toBall.add(vec2(1e-5, 0))).mul(push.mul(0.9)))
            .toVar()
          const b2 = min(dot(bend, bend), 1.5)
          // A cantilever: the tip travels furthest, and a bent blade stands lower.
          const y = H.mul(t).mul(float(1).sub(b2.mul(0.35).mul(t)))
          const taper = float(1).sub(pow(t, 1.4))
          const xz = root.add(bend.mul(H).mul(t.mul(t))).add(wAxis.mul(side.mul(halfW).mul(taper)))
          out.assign(vec3(xz.x, h.sub(0.005).add(y), xz.y))

          // Colour: the ground's own (terrain.ts makeMaterial), taken at the root.
          const n1 = texture(noise, root.mul(1 / 8)).level(float(0))
          const n2 = texture(noise, root.mul(1 / 96)).level(float(0))
          const rp = vec2(root.x.mul(0.8).sub(root.y.mul(0.6)), root.x.mul(0.6).add(root.y.mul(0.8)))
          const n3 = texture(noise, rp.mul(1 / 701)).level(float(0))
          const patch = n2.g.mul(0.45).add(n1.g.mul(0.35)).add(n3.g.mul(0.2))
          const thr = float(0.5).add(float(0.5).sub(A.w).mul(0.55))
          const tB = smoothstep(thr.sub(0.06), thr.add(0.06), patch)
          const grain = float(1).add(n1.r.sub(0.5).mul(0.3))
          const macro = float(1).add(n2.b.sub(0.5).mul(0.08)).add(n3.b.sub(0.5).mul(0.12))
          // A few blades take more of the second colour: straw among the fescue.
          const mine = mix(tB, float(1), rnd(13).mul(rnd(13)).mul(0.5))
          const base = mix(A.xyz, B.xyz, mine).mul(grain).mul(macro)
          // Mowing stripes, as the ground draws them, so they run on through the blades.
          const rel = root.sub(origin)
          const perp = vec2(axis.y.negate(), axis.x)
          const sw = max(P.y.mul(8), 0.5)
          const square = clamp(sin(dot(rel, perp).div(sw).mul(Math.PI)).mul(4), -1, 1)
          const view = normalize(rootP.sub(cam))
          const laid = dot(axis, normalize(view.xz.add(vec2(1e-5, 0)))).mul(square)
          const graze = float(1).sub(abs(view.y)).mul(0.6).add(0.4)
          const stripe = float(1).add(P.x.mul(0.24).mul(laid).mul(graze))
          // Roots sit in the canopy's shade and tips catch the light; long grass goes to seed
          // and straw at the tip.
          const profile = mix(0.62, 1.12, pow(t, 0.8))
          const seedHead = t.mul(t).mul(smoothstep(0.1, 0.3, grass)).mul(0.45)
          const colour = mix(base.mul(stripe), B.xyz.mul(1.08), seedHead).mul(profile).mul(rnd(12).mul(0.26).add(0.87))
          vCol.assign(colour)
          // Lit like the ground under it, rounded a little across the blade and bent with it.
          const nUp = normalize(vec3(grad.x.negate(), 1, grad.y.negate()))
          const nW = normalize(nUp.add(vec3(wAxis.x, 0, wAxis.y).mul(side.mul(0.35))).add(vec3(bend.x, 0, bend.y).mul(t.mul(0.25))))
          vNor.assign(cameraViewMatrix.mul(vec4(nW, 0)).xyz)
        })
      })
      return out
    })

    const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide })
    mat.positionNode = blade()
    mat.colorNode = vCol
    // A custom normal is taken as given on both faces: a blade is lit like the turf it is.
    mat.normalNode = normalize(vNor)
    mat.roughness = 0.8
    mat.metalness = 0
    mat.name = `grass-${f.name}`
    const geo = bladeGeometry()
    geo.instanceCount = G * G
    const mesh = new THREE.Mesh(geo, mat)
    mesh.name = `grass-${f.name}`
    mesh.frustumCulled = false
    mesh.receiveShadow = true
    mesh.castShadow = false
    return mesh
  }

  /** Grass height under a point, m (the palette's, for the surface there). */
  heightAt(x: number, z: number): number {
    const s = this.terrain.surfaceAt(x, z)
    const pal = PALETTES[this.course.style]
    const g = s === "OutOfBounds" ? (pal[this.course.outer] ?? pal.Rough) : pal[s]
    return g.grass
  }

  /**
   * Slide each grid under its focus; call once a frame after the camera has moved. `ball` is
   * null while no ball is in play. Wind is the flag's (2.2 m), and `toward` its mean heading.
   */
  update(camera: THREE.PerspectiveCamera, drawH: number, ball: THREE.Vector3 | null, dt: number, wx: number, wz: number, toward: number) {
    this.wind.value.set(wx, wz)
    this.mean.value.set(Math.cos(toward), Math.sin(toward))
    this.advect.value = (this.advect.value + Math.hypot(wx, wz) * dt) % (3 * GUST_WAVE)
    if (ball) this.ball.value.copy(ball)
    else this.ball.value.set(0, -1e4, 0)
    this.pixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, drawH)
    camera.getWorldDirection(this.dir)
    const k = Math.hypot(this.dir.x, this.dir.z)
    if (k > 1e-3) this.fwd.set(this.dir.x / k, this.dir.z / k)
    const c = camera.position
    const b = this.ball.value
    for (const { spec, corner } of this.corners) {
      let cx = b.x
      let cz = b.z
      if (spec.kind === "camera") {
        // Most of the grid ahead of the camera, less of it as the camera looks down.
        const half = (spec.grid * spec.spacing) / 2
        const shift = Math.max(0, half - spec.back) * Math.min(1, k * 1.2)
        cx = c.x + this.fwd.x * shift
        cz = c.z + this.fwd.y * shift
      }
      corner.value.set(Math.floor(cx / spec.spacing) - spec.grid / 2, Math.floor(cz / spec.spacing) - spec.grid / 2)
    }
  }

  dispose() {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose()
        ;(o.material as THREE.Material).dispose()
      }
    })
    for (const t of this.textures) t.dispose()
    this.group.clear()
  }
}

/** One blade: three segments and a tip, as (side, share of height) pairs; the shader shapes it. */
function bladeGeometry(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry()
  const pos: number[] = []
  for (const t of [0, 0.38, 0.72]) pos.push(-1, t, 0, 1, t, 0)
  pos.push(0, 1, 0)
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3))
  g.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5, 4, 5, 6])
  return g
}
