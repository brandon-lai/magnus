// The scene for one hole: renderer (WebGPU first, WebGL2 fallback), light from the computed
// sky, auto-exposure, a shadow map that follows play, and the broadcast camera rig.

import * as THREE from "three/webgpu"
import type { CourseSpec, HoleInfo, P2, V3 } from "../types"
import type { SimClient } from "../sim/client"
import { buildSky } from "../sky"
import { sunPosition } from "../sun"
import { windAt } from "../wind"
import { ballAt } from "../layout"
import type { Wind } from "../types"
import { groundAlbedo } from "./palette"
import { SkyLight } from "./skydome"
import { disposePackageLoader, loadPackage } from "./package"
import { Terrain } from "./terrain"
import { Grass } from "./grass"
import { Trees } from "./trees"
import { Water } from "./water"
import { AimGuide, BallMesh, Flag, PuttPreview, Tracer, cup, teeMarkers } from "./props"
import { SlopeGrid } from "./slope"
import { Golfer } from "./golfer"

export type Backend = "webgpu" | "webgl2"

/** Where a hole's ground came from and what it cost: a build-time package, or the device bake. */
export type HoleLoad =
  | { source: "package"; bytes: number; fetchMs: number; decodeMs: number }
  | { source: "device"; bakeMs: number; buildMs: number }

export type CamMode =
  | "address" | "first" | "flight" | "follow" | "landing" | "green" | "putt" | "lie" | "crouch" | "line" | "walk" | "overview"

const DEG = Math.PI / 180
const lum = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]

/** Turbidity of the air by course style: sea haze on links, clear desert air. */
const TURBIDITY = { links: 5, heathland: 4, desert: 2 } as const
const HAZE = { links: 1.6, heathland: 1.3, desert: 0.8 } as const

export class World {
  readonly renderer: THREE.WebGPURenderer
  readonly scene = new THREE.Scene()
  readonly camera = new THREE.PerspectiveCamera(48, 1, 0.05, 9000)
  readonly sky = new SkyLight()
  readonly sun = new THREE.DirectionalLight(0xffffff, 1)
  readonly hemi = new THREE.HemisphereLight(0xffffff, 0x333333, 1)
  readonly ball = new BallMesh()
  readonly tracer = new Tracer()
  readonly aim = new AimGuide()
  readonly preview = new PuttPreview()
  readonly slope = new SlopeGrid()
  readonly flag = new Flag()
  readonly cup = cup()
  readonly golfer = new Golfer()
  backend: Backend = "webgpu"
  terrain: Terrain | null = null
  grass: Grass | null = null
  trees: Trees | null = null
  water: Water | null = null
  markers: THREE.Group | null = null
  course: CourseSpec | null = null
  info: HoleInfo | null = null
  wind: Wind | null = null
  /** Wind at head height this frame, m/s (the sound's wind bed follows it). */
  windSpeed = 0
  /** Seconds on the round clock (gusts), set by the game. */
  roundT = 0
  /** The player asked for less motion: the slope grid's dots stand still. */
  reduced = false
  private holeGroup = new THREE.Group()
  private light: [number, number, number] = [1, 1, 1]
  private exposureTarget = 1
  private pixelRatio = 1
  private maxRatio = 1
  private frameMs = 16.7
  private resLocked = false
  /** GPU time per frame from timestamp queries (null where the backend can't time). */
  gpuMs: number | null = null
  private gpuFrames = 0
  private gpuT = 0
  private gpuPending = false
  /** Without GPU timing: a resolution cut on trial, kept only if frames got faster. */
  private trial: { at: number; before: number; ratio: number } | null = null
  private adaptAfter = 0

  // Camera rig state.
  mode: CamMode = "overview"
  private camPos = new THREE.Vector3()
  private camLook = new THREE.Vector3()
  private wantPos = new THREE.Vector3()
  private wantLook = new THREE.Vector3()
  private cut = true
  private walk: { from: THREE.Vector3; fromLook: THREE.Vector3; t: number; dur: number } | null = null
  private fovWant = 48

  constructor(
    readonly canvas: HTMLCanvasElement,
    forceWebGL: boolean,
  ) {
    this.renderer = new THREE.WebGPURenderer({ canvas, antialias: true, forceWebGL, reversedDepthBuffer: true, trackTimestamp: true })
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.shadowMap.enabled = true
    // PCF is the softest filter WebGPURenderer keeps (it maps PCFSoft onto it with a warning).
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.scene.add(this.sky.dome, this.sun, this.sun.target, this.hemi)
    this.scene.add(this.holeGroup)
    this.scene.fogNode = this.sky.fogNode()
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.bias = -0.0004
    this.sun.shadow.normalBias = 0.04
    const sc = this.sun.shadow.camera
    sc.left = -70
    sc.right = 70
    sc.top = 70
    sc.bottom = -70
    sc.near = 1
    sc.far = 900
    this.scene.add(this.ball.mesh, this.ball.shadow, this.tracer.group, this.aim.group, this.preview.group, this.slope.group)
    this.scene.add(this.flag.group, this.cup, this.golfer.group)
    this.aim.group.visible = false
  }

  async init(): Promise<Backend> {
    await this.renderer.init()
    const b = (this.renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend
    this.backend = b ? "webgpu" : "webgl2"
    return this.backend
  }

  /** Build everything for a hole: the ground from the hole's package, or baked on the device
   *  when there is no usable package. Resolves once the ground is ready to draw. */
  async loadHole(sim: SimClient, course: CourseSpec, info: HoleInfo, lite: boolean, onStage?: (s: string) => void): Promise<HoleLoad> {
    this.disposeHole()
    this.course = course
    this.info = info
    const terrain = new Terrain(course, info)
    onStage?.("Unpacking the hole")
    const pkg = await loadPackage(this.renderer, course, info, lite)
    let load: HoleLoad
    if (pkg) {
      const t = performance.now()
      for (const parts of pkg.levels) terrain.addLevel(parts)
      load = { source: "package", bytes: pkg.bytes, fetchMs: pkg.fetchMs, decodeMs: pkg.decodeMs + performance.now() - t }
    } else {
      let k = 0
      onStage?.("Shaping the ground")
      await terrain.build(sim, lite, () => onStage?.(`Shaping the ground, ${++k} of 4`))
      load = { source: "device", ...terrain.timing }
    }
    this.terrain = terrain
    this.holeGroup.add(terrain.group)
    this.grass = new Grass(terrain, course, lite)
    this.holeGroup.add(this.grass.group)
    this.trees = new Trees(info.trees)
    this.holeGroup.add(this.trees.group)
    this.water = new Water(info.spec, this.sky, info.green_c)
    this.holeGroup.add(this.water.group)
    return load
  }

  placeTee(tee: P2, aim: number) {
    if (!this.terrain) return
    if (this.markers) this.holeGroup.remove(this.markers)
    this.markers = teeMarkers(0xf0ede6)
    const rx = -Math.sin(aim)
    const rz = Math.cos(aim)
    this.markers.children.forEach((m, i) => {
      const s = i === 0 ? -1 : 1
      const x = tee[0] + rx * s * 3.2 + Math.cos(aim) * 1.2
      const z = tee[1] + rz * s * 3.2 + Math.sin(aim) * 1.2
      m.position.set(x, this.terrain!.heightAt(x, z) + 0.06, z)
    })
    this.holeGroup.add(this.markers)
  }

  placePin(pin: P2) {
    if (!this.terrain) return
    const y = this.terrain.heightAt(pin[0], pin[1])
    this.flag.place(pin[0], y, pin[1])
    this.cup.position.set(pin[0], y + 0.004, pin[1])
  }

  /** Sun and sky for a course, date and local tee time. */
  setTime(course: CourseSpec, date: [number, number, number], hours: number) {
    const s = sunPosition(course.lat, course.lon, course.utc_offset_h, date, hours)
    const sky = buildSky(s.dir, course.altitude_m, TURBIDITY[course.style], groundAlbedo(course.style))
    this.sky.update(sky, HAZE[course.style])
    const sinEl = Math.max(0.02, s.dir[1])
    this.sun.color.setRGB(sky.sun[0], sky.sun[1], sky.sun[2])
    this.sun.intensity = 1
    this.hemi.color.setRGB(sky.ambient[0], sky.ambient[1], sky.ambient[2])
    const g = groundAlbedo(course.style)
    const E = [0, 1, 2].map((c) => sky.sun[c] * sinEl + sky.ambient[c])
    this.hemi.groundColor.setRGB(E[0] * g, E[1] * g, E[2] * g)
    this.hemi.intensity = 1
    this.light = [E[0], E[1], E[2]]
    // Expose for a mid-grey card lit by the sun and sky: a camera operator's auto-iris.
    this.exposureTarget = (0.58 * Math.PI) / lum(E)
    this.renderer.toneMappingExposure = this.exposureTarget
    return s
  }

  get sunDir(): THREE.Vector3 {
    return this.sky.sunDir.value as THREE.Vector3
  }

  // --- camera rig -------------------------------------------------------------------------

  /** How far a point is from the camera, and how far to its side (-1 left to 1 right), for sound. */
  hear(p: V3) {
    const c = this.camera.position
    const dx = p[0] - c.x
    const dy = p[1] - c.y
    const dz = p[2] - c.z
    const dist = Math.hypot(dx, dy, dz)
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0)
    const pan = dist > 1e-3 ? (right.x * dx + right.y * dy + right.z * dz) / dist : 0
    return { dist, pan }
  }

  /**
   * Address view, as a broadcast frames it: down the line from behind the ball, a little
   * toward the golfer (who stands on the left of the line for a right-hander), with the
   * ball low in the frame so the golfer, the ball and the shot ahead are all in view.
   */
  address(ball: V3, aim: number, target: THREE.Vector3 | null, putt: boolean, first = false) {
    const f = new THREE.Vector3(Math.cos(aim), 0, Math.sin(aim))
    const r = new THREE.Vector3(-f.z, 0, f.x)
    const b = new THREE.Vector3(ball[0], ball[1], ball[2])
    if (first) {
      this.mode = "first"
      this.wantPos.copy(b).addScaledVector(f, -0.35).add(new THREE.Vector3(0, 1.6, 0))
      this.wantLook.copy(b).addScaledVector(f, 40)
      this.wantLook.y = this.ground(this.wantLook.x, this.wantLook.z) + 1
      this.fovWant = 55
      this.keepAboveGround(this.wantPos, 0.4)
      return
    }
    // A phone held upright gets a taller lens from a step further back.
    const portrait = this.camera.aspect < 0.8
    const d = target ? Math.min(40, Math.max(2, target.distanceTo(b))) : 8
    this.mode = putt ? "putt" : "address"
    // On the green the camera stands far enough back to hold the whole golfer and the line.
    const back = putt ? 4 + d * 0.05 + (portrait ? 1.2 : 0) : portrait ? 5.6 : 5
    const up = putt ? 1.35 + d * 0.03 : 1.5
    const side = putt ? (portrait ? 0.3 : 0.2) : 0.25
    this.fovWant = putt ? (portrait ? 50 : 38) : portrait ? 62 : 48
    this.wantPos.copy(b).addScaledVector(f, -back).addScaledVector(r, -side).add(new THREE.Vector3(0, up, 0))
    this.keepAboveGround(this.wantPos, 0.4)
    // Look down the line (at the hole on the green), pitched so the ball sits clear above the
    // swing-trace plate (game/layout.ts) whatever the ground does.
    const toward = putt && target ? target.clone() : b.clone().addScaledVector(f, 200)
    const h = toward.sub(this.wantPos).setY(0)
    if (h.lengthSq() < 1e-6) h.copy(f)
    h.normalize()
    const drop = Math.atan2(this.wantPos.y - b.y, Math.hypot(b.x - this.wantPos.x, b.z - this.wantPos.z))
    const below = 2 * ballAt(this.canvas.clientHeight || window.innerHeight) - 1
    const pitch = drop - Math.atan(below * Math.tan((this.fovWant * DEG) / 2))
    this.wantLook.copy(this.wantPos).addScaledVector(h, Math.cos(pitch) * 100)
    this.wantLook.y -= Math.sin(pitch) * 100
  }

  /** Close on the ball to read the lie. */
  lie(ball: V3, aim: number) {
    this.mode = "lie"
    const f = new THREE.Vector3(Math.cos(aim), 0, Math.sin(aim))
    const r = new THREE.Vector3(-f.z, 0, f.x)
    const b = new THREE.Vector3(ball[0], ball[1], ball[2])
    // From behind and 30° right. The longer the grass, the more steeply the camera looks down
    // into it, the way a player standing over the ball sees how deep it sits: 24° over a tight
    // lie, about 48° in rough, 70° in fescue. Any lower and the blades between hide the ball.
    const gh = this.grass?.heightAt(ball[0], ball[2]) ?? 0
    const elev = (24 + 46 * Math.sqrt(Math.min(1, gh / 0.3))) * DEG
    const dist = 0.75 + gh * 0.6
    const back = f.clone().multiplyScalar(-0.866).addScaledVector(r, 0.5)
    this.wantPos
      .copy(b)
      .addScaledVector(back, dist * Math.cos(elev))
      .add(new THREE.Vector3(0, dist * Math.sin(elev), 0))
    this.keepAboveGround(this.wantPos, 0.12)
    this.wantLook.copy(b).add(new THREE.Vector3(0, 0.02, 0))
    this.fovWant = 40
  }

  /**
   * The crouch read: eyes a couple of feet off the turf, a pace behind the ball on the line to
   * the hole, with the ball low in the frame and the hole above it. From down here the ground
   * between them shows its tilt the way it does to a golfer squatting behind a putt.
   */
  crouch(ball: V3, hole: THREE.Vector3) {
    this.mode = "crouch"
    const b = new THREE.Vector3(ball[0], ball[1], ball[2])
    const f = hole.clone().sub(b).setY(0)
    const d = f.length()
    if (d < 1e-3) f.set(1, 0, 0)
    f.normalize()
    const eye = b.clone().addScaledVector(f, -1.5)
    eye.y = this.ground(eye.x, eye.z) + 0.6
    this.keepAboveGround(eye, 0.3)
    const below = (p: THREE.Vector3) => Math.atan2(eye.y - p.y, Math.hypot(p.x - eye.x, p.z - eye.z))
    const toBall = below(b)
    const toHole = below(hole)
    // A longer lens on a longer putt, opened up if the ball and the hole need more room.
    const portrait = this.camera.aspect < 0.8
    const lens = Math.min(45, Math.max(24, 46 - d * 0.8)) + (portrait ? 12 : 0)
    this.fovWant = Math.max(lens, ((toBall - toHole) * 1.4) / DEG)
    const pitch = (toBall + toHole) / 2
    this.wantPos.copy(eye)
    this.wantLook.copy(eye).addScaledVector(f, Math.cos(pitch) * 100)
    this.wantLook.y -= Math.sin(pitch) * 100
  }

  /**
   * Walking the line: from the low side of the putt, level with its middle, far enough off to
   * hold the ball and the hole in one frame, at the height of a golfer's eyes bent over.
   */
  walkLine(ball: V3, hole: THREE.Vector3) {
    this.mode = "line"
    const b = new THREE.Vector3(ball[0], ball[1], ball[2])
    const f = hole.clone().sub(b).setY(0)
    const d = f.length()
    if (d < 1e-3) f.set(1, 0, 0)
    f.normalize()
    const r = new THREE.Vector3(-f.z, 0, f.x)
    const mid = b.clone().lerp(hole, 0.5)
    const low = this.ground(mid.x + r.x * 1.5, mid.z + r.z * 1.5) <= this.ground(mid.x - r.x * 1.5, mid.z - r.z * 1.5) ? 1 : -1
    const portrait = this.camera.aspect < 0.8
    this.fovWant = portrait ? 60 : 40
    const halfH = Math.atan(Math.tan((this.fovWant * DEG) / 2) * this.camera.aspect)
    const off = d / 2 / Math.tan(halfH * 0.75) + 1.5
    this.wantPos.copy(mid).addScaledVector(r, low * off)
    this.wantPos.y = this.ground(this.wantPos.x, this.wantPos.z) + 0.9 + off * 0.03
    this.keepAboveGround(this.wantPos, 0.5)
    // Look a little under the line, so it runs a tenth of the frame above the middle: clear of
    // the shot plate at the bottom left, with the read's words above it.
    this.wantLook.copy(mid)
    this.wantLook.y = this.ground(mid.x, mid.z) + 0.1 - off * 0.2 * Math.tan((this.fovWant * DEG) / 2)
  }

  overview(info: HoleInfo, tee: P2) {
    this.mode = "overview"
    const g = new THREE.Vector3(info.green_c[0], 0, info.green_c[1])
    const t = new THREE.Vector3(tee[0], 0, tee[1])
    const mid = t.clone().lerp(g, 0.5)
    const d = g.clone().sub(t)
    const len = d.length()
    d.normalize()
    this.wantPos.copy(t).addScaledVector(d, -len * 0.25).add(new THREE.Vector3(0, len * 0.38, 0))
    this.wantLook.copy(mid).addScaledVector(d, len * 0.12)
    this.wantLook.y = this.ground(this.wantLook.x, this.wantLook.z)
    this.fovWant = 45
  }

  /** Snap (cut) to the wanted view on the next frame. */
  cutNow() {
    this.cut = true
  }

  /** A walk: glide from where the camera is to the wanted view over `dur` seconds. */
  walkTo(dur = 2.4) {
    this.walk = { from: this.camPos.clone(), fromLook: this.camLook.clone(), t: 0, dur }
  }

  get walking() {
    return !!this.walk
  }

  skipWalk() {
    if (this.walk) this.walk.t = this.walk.dur
  }

  /** In flight: the camera stays put and tracks, then cuts to look back from the landing. */
  track(p: THREE.Vector3, v: THREE.Vector3, pin: THREE.Vector3 | null, follow: boolean) {
    if (follow) {
      this.mode = "follow"
      const h = new THREE.Vector3(v.x, 0, v.z)
      if (h.lengthSq() < 1e-4) h.set(1, 0, 0)
      h.normalize()
      this.wantPos.copy(p).addScaledVector(h, -9).add(new THREE.Vector3(0, 2.6, 0))
      this.keepAboveGround(this.wantPos, 1.2)
      this.wantLook.copy(p)
      this.cut = false
      return
    }
    if (this.mode === "address" || this.mode === "first" || this.mode === "flight") {
      this.mode = "flight"
      this.wantLook.lerp(p, 0.25)
      if (v.y < -2 && p.y - this.ground(p.x, p.z) < 40) {
        // Descending: predict the landing and cut to a reverse angle.
        const g = 9.81
        const h = Math.max(0, p.y - this.ground(p.x, p.z))
        const tf = (v.y + Math.sqrt(v.y * v.y + 2 * g * h)) / g
        const land = p.clone().addScaledVector(new THREE.Vector3(v.x, 0, v.z), tf * 0.8)
        land.y = this.ground(land.x, land.z)
        const dir = new THREE.Vector3(v.x, 0, v.z).normalize()
        const side = new THREE.Vector3(-dir.z, 0, dir.x)
        if (pin && pin.distanceTo(land) < 45) {
          this.mode = "green"
          const back = pin.clone().sub(land).setY(0)
          if (back.lengthSq() < 1) back.copy(dir)
          back.normalize()
          this.wantPos.copy(pin).addScaledVector(back, 24).addScaledVector(side, 6).setY(pin.y + 3.2)
        } else {
          this.mode = "landing"
          this.wantPos.copy(land).addScaledVector(dir, 38).addScaledVector(side, 10)
          this.wantPos.y = this.ground(this.wantPos.x, this.wantPos.z) + 5.5
        }
        this.keepAboveGround(this.wantPos, 1.5)
        this.wantLook.copy(p)
        this.cut = true
        this.fovWant = 30
      }
      return
    }
    // After the cut: follow the ball with the lens.
    this.wantLook.copy(p)
    if (p.distanceTo(this.camPos) < 6) this.fovWant = 50
  }

  private ground(x: number, z: number) {
    return this.terrain ? this.terrain.heightAt(x, z) : 0
  }

  private keepAboveGround(p: THREE.Vector3, clear: number) {
    const g = this.ground(p.x, p.z)
    if (p.y < g + clear) p.y = g + clear
  }

  // --- frame ------------------------------------------------------------------------------

  resize(w: number, h: number, dpr: number) {
    this.maxRatio = Math.min(dpr, 2)
    if (!this.resLocked || this.pixelRatio > this.maxRatio) this.pixelRatio = this.maxRatio
    this.renderer.setPixelRatio(this.pixelRatio)
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / Math.max(1, h)
    this.camera.updateProjectionMatrix()
  }

  /** Read back GPU time a few times a second; three sums every timed pass since the last read. */
  private timeGpu(dt: number) {
    if (!(this.renderer.backend as unknown as { trackTimestamp?: boolean }).trackTimestamp) return
    this.gpuFrames++
    this.gpuT += dt
    if (this.gpuPending || this.gpuT < 0.25) return
    const n = this.gpuFrames
    this.gpuFrames = 0
    this.gpuT = 0
    this.gpuPending = true
    this.renderer
      .resolveTimestampsAsync("render")
      .then((ms) => {
        if (typeof ms === "number" && ms > 0 && n > 0) this.gpuMs = this.gpuMs == null ? ms / n : this.gpuMs * 0.5 + (ms / n) * 0.5
      })
      .catch(() => {})
      .finally(() => {
        this.gpuPending = false
      })
  }

  /**
   * Dynamic resolution: hold 60 fps by trading pixels, within [0.6, device] ratio. It
   * steers by GPU time where the backend can measure it. The frame interval alone can't
   * tell a slow GPU from a capped frame rate (a browser's energy saver or a 30 Hz screen
   * holds frames at 33 ms whatever the load), so without GPU timing a cut is a trial:
   * kept only if frames got faster, otherwise undone and not retried for a while.
   */
  private adapt(dt: number, now: number) {
    this.frameMs = this.frameMs * 0.95 + dt * 1000 * 0.05
    if (now < this.adaptAfter) return
    const min = Math.max(0.6, this.maxRatio * 0.5)
    const gpu = this.gpuMs
    let r = this.pixelRatio
    if (gpu != null) {
      if (gpu > 12 && r > min) r = Math.max(min, r * 0.9)
      else if (gpu < 7 && r < this.maxRatio) r = Math.min(this.maxRatio, r * 1.05)
    } else if (this.trial) {
      if (now - this.trial.at < 1.5) return
      if (this.frameMs > this.trial.before * 0.93) {
        r = this.trial.ratio
        this.adaptAfter = now + 30
      }
      this.trial = null
    } else if (this.frameMs > 19 && r > min) {
      this.trial = { at: now, before: this.frameMs, ratio: r }
      r = Math.max(min, r * 0.9)
    } else if (this.frameMs < 14 && r < this.maxRatio) r = Math.min(this.maxRatio, r * 1.05)
    if (Math.abs(r - this.pixelRatio) > 0.01) {
      this.pixelRatio = r
      this.resLocked = true
      this.renderer.setPixelRatio(r)
      if (gpu != null) this.adaptAfter = now + 0.5
    }
  }

  get resolutionScale() {
    return this.pixelRatio
  }

  frame(dt: number, now: number, adapt: boolean) {
    this.timeGpu(dt)
    if (adapt) this.adapt(dt, now)
    // Camera.
    if (this.walk) {
      this.walk.t += dt
      const k = Math.min(1, this.walk.t / this.walk.dur)
      const e = k * k * (3 - 2 * k)
      this.camPos.lerpVectors(this.walk.from, this.wantPos, e)
      // Arc up a little mid-walk so the glide clears the ground.
      this.camPos.y += Math.sin(Math.PI * k) * Math.min(12, this.walk.from.distanceTo(this.wantPos) * 0.05)
      this.camLook.lerpVectors(this.walk.fromLook, this.wantLook, e)
      if (k >= 1) this.walk = null
    } else if (this.cut) {
      this.camPos.copy(this.wantPos)
      this.camLook.copy(this.wantLook)
      this.cut = false
    } else {
      const a = 1 - Math.exp(-dt * 6)
      this.camPos.lerp(this.wantPos, a)
      this.camLook.lerp(this.wantLook, this.mode === "flight" || this.mode === "landing" || this.mode === "green" ? 1 - Math.exp(-dt * 14) : a)
    }
    this.camera.position.copy(this.camPos)
    this.camera.lookAt(this.camLook)
    const f = this.camera.fov + (this.fovWant - this.camera.fov) * (1 - Math.exp(-dt * 4))
    if (Math.abs(f - this.camera.fov) > 0.01) {
      this.camera.fov = f
      this.camera.updateProjectionMatrix()
    }
    // The golfer, wherever the camera isn't standing in his place (or he isn't off reading).
    this.golfer.visible = this.mode !== "first" && this.mode !== "lie" && this.mode !== "crouch" && this.mode !== "line"
    this.golfer.update(dt)
    // Shadows follow what the camera is looking at, keeping the golfer inside the map while
    // the camera is behind him.
    const focus = this.camLook.clone().lerp(this.camPos, 0.35)
    if (this.golfer.visible && (this.mode === "address" || this.mode === "putt" || this.mode === "flight")) {
      const g = this.golfer.group.position
      const dx = focus.x - g.x
      const dz = focus.z - g.z
      const dd = Math.hypot(dx, dz)
      if (dd > 40) {
        focus.x = g.x + (dx / dd) * 40
        focus.z = g.z + (dz / dd) * 40
        focus.y = g.y
      }
    }
    const sd = this.sunDir
    this.sun.target.position.copy(focus)
    this.sun.position.copy(focus).addScaledVector(sd, 400)
    this.sun.target.updateMatrixWorld()
    // Wind you can see.
    const w = this.wind
    const t = now
    const [wx, wz] = w ? windAt(w, this.roundT, 10) : [0, 0]
    this.trees?.update(t, wx, wz)
    this.water?.update(t, wx, wz, this.light)
    const [fx, fz] = w ? windAt(w, this.roundT, 2.2) : [0, 0]
    this.flag.update(t, fx, fz)
    this.windSpeed = Math.hypot(fx, fz)
    this.grass?.update(this.camera, this.canvas.height, this.ball.mesh.visible ? this.ball.mesh.position : null, dt, fx, fz, w?.toward ?? 0)
    this.sky.dome.position.copy(this.camera.position)
    this.sky.dome.scale.setScalar(8000)
    const vh = this.canvas.clientHeight || 1
    this.tracer.update(this.camera, vh)
    this.aim.update(this.camera, vh)
    this.preview.update(this.camera, vh)
    this.slope.update(now, this.reduced, this.camera, vh)
    this.renderer.render(this.scene, this.camera)
  }

  private disposeHole() {
    this.slope.clear()
    this.slope.group.visible = false
    this.preview.clear()
    this.preview.group.visible = false
    this.aim.clearTrail()
    this.terrain?.dispose()
    this.grass?.dispose()
    this.holeGroup.clear()
    this.terrain = null
    this.grass = null
    this.trees = null
    this.water = null
    this.markers = null
  }

  dispose() {
    this.disposeHole()
    disposePackageLoader()
    this.renderer.setAnimationLoop(null)
    this.renderer.dispose()
  }
}
