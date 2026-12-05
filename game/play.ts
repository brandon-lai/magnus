// The round, as a state machine the HUD subscribes to: load → overview → address → swing →
// flight → result → walk to the ball → … → holed. The sim (in its worker) is the authority on
// every number; this file only sequences it, draws it and keeps the budget measurements.

import * as THREE from "three/webgpu"
import { COURSES } from "@/lib/courses"
import { SimClient } from "./sim/client"
import { prefetchPackage } from "./render/package"
import { World, type Backend, type HoleLoad } from "./render/world"
import { SwingInput, type SwingDone } from "./input/swing"
import { CHAMPIONSHIP_DATE, FREE_PLAYER, FREE_TEE_TIME, freePlayConditions } from "./conditions"
import { daylight } from "./sun"
import { Sound, type Level } from "./audio"
import { walkTheLine, type LineRead } from "./read"
import type {
  Analysis, Ball, CaddieRead, Card, ClubId, Conditions, CourseSpec, Delivered, Device, HoleInfo, HoleState, P2, Prepared,
  Player, PuttLine, PuttRead, Sample, Setup, ShotFinish, ShotInput, ShotStep, SwingFault, Trace, Trail, V3, Book,
} from "./types"
import { BAG, MS_TO_MPH } from "./types"

/** About fifteen minutes a hole: the sun moves through a round. */
const HOLE_HOURS = 0.25
/** The ball's radius, m (crates/sim: R). */
const BALL_R = 0.02135

/** Putts, and chips from the fringe, get the green reads. */
export const onGreen = (b: Ball) => b.surface === "Green" || b.surface === "Fringe"

export type GameOpts = {
  seed?: number
  difficulty?: Difficulty
  hole?: number
  player?: Player
  holes?: number[]
  onRoundOver?: (card: Card) => void
  /** Free play by default; career and weekly rounds can't be replayed or re-timed. */
  kind?: "free" | "career" | "weekly"
  course?: CourseSpec
  conditions?: Conditions
  teeTime?: number
  date?: [number, number, number]
  tee?: string
  /** People watching (career events by tier; nobody in free play or the weekly medal). */
  gallery?: number
  /** A caddie on the bag. Free play and the weekly medal always have one; a career hires one. */
  caddie?: boolean
}

export type Phase = "loading" | "overview" | "address" | "flight" | "result" | "holed" | "round-over" | "error" | "no-gpu"
export type Difficulty = "learn" | "amateur" | "tour"
export type CamStyle = "broadcast" | "follow"
/** The views a player takes before a shot: down at the lie, crouched behind a putt, or from
 * the side of its line. */
export type Look = "lie" | "crouch" | "line" | null

export type ShotRecord = { prepared: Prepared; finish: ShotFinish; trace: Trace; latencyMs: number; caddie: CaddieRead | null }
/** `pace_m` (putter only): the level putt the stroke would hole, at a pace that would finish
 * 17 inches past (the putting twin of the club speed a full practice swing shows). */
export type PracticeSwing = { analysis: Analysis; delivered: Delivered | null; trace: Trace; pace_m: number | null }

export type HoleMeta = { number: number; par: number; name: string; length_m: number }

export type Stats = { fps: number; frameMs: number; gpuMs: number | null; ratio: number; physicsMs: number; physicsMax: number; latencyMs: number | null; backend: Backend | null }

export type GameState = {
  phase: Phase
  stage: string
  error: string | null
  course: CourseSpec
  holes: HoleMeta[]
  info: HoleInfo | null
  hole: HoleState | null
  pin: P2 | null
  card: Card | null
  conditions: Conditions
  teeTime: number
  setup: Setup
  aim: number
  caddie: CaddieRead | null
  /** The caddie's read of a putt (computed on the green whether or not the caddie may say it). */
  puttRead: PuttRead | null
  /** Whether the caddie talks: not at Tour, and in a career only once one is hired. */
  caddieSpeaks: boolean
  live: Sample[]
  liveDevice: Device
  swinging: boolean
  lastShot: ShotRecord | null
  shots: ShotRecord[]
  practice: boolean
  practiceSwings: PracticeSwing[]
  fault: string | null
  difficulty: Difficulty
  camStyle: CamStyle
  firstPerson: boolean
  look: Look
  /** What walking the line told the player's feet (while `look` is "line"). */
  lineRead: LineRead | null
  /** The yardage book is open (address only; no stroke can start while it is). */
  book: boolean
  /** This hole's book, once drawn ("failed" if the sim couldn't draw it). */
  yardage: Book | "failed" | null
  sound: Level
  stats: Stats
}

const FAULT: Record<SwingFault, string> = {
  TooShort: "That was too short to read as a swing. Pull back further, then push through.",
  NoBackswing: "No backswing: pull back (down the screen) first, then push through the ball.",
  NoImpact: "The club never came back to the ball. Push through past where you started.",
}

const DEG = Math.PI / 180
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))

export const SETUP_LIMITS: Record<Exclude<keyof Setup, "club" | "left_handed">, [number, number, number]> = {
  body_deg: [-30, 30, 1],
  face_deg: [-30, 30, 1],
  ball_pos: [-3, 3, 0.5],
  stance_width: [-2, 2, 1],
  stance_open_deg: [-20, 20, 2],
  weight: [-1, 1, 0.25],
  grip_down_in: [0, 3, 0.5],
}

export function standardSetup(club: ClubId, left = false): Setup {
  return { club, body_deg: 0, face_deg: 0, ball_pos: 0, stance_width: 0, stance_open_deg: 0, weight: 0, grip_down_in: 0, left_handed: left }
}

type Listener = () => void

export class Game {
  private s: GameState
  private readonly listeners = new Set<Listener>()
  private sim: SimClient | null = null
  private world: World | null = null
  private input: SwingInput | null = null
  private raf = 0
  private last = 0
  private roundStart = 0
  private lastTRound = -10
  private disposed = false
  private liveDirty = false
  private liveBuf: Sample[] = []
  private reduced = false
  private lite = false
  private flight: {
    t: number
    lastT: number
    pending: boolean
    p: THREE.Vector3
    v: THREE.Vector3
    landed: boolean
    done: boolean
    finishing: boolean
    putt: boolean
    trace: Trace
    prepared: Prepared
    /** Input time of the sample that crossed impact; latency runs from here to the first
     * frame that draws the ball in flight. */
    impactAt: number
    /** Where the launch latency went: browser queueing, the read-after window, the sim, the frame. */
    marks: { seen: number; sent: number; sim: number; work: number }
    shown: boolean
    latencyMs: number
    caddie: CaddieRead | null
  } | null = null
  private physics: number[] = []
  private latencies: number[] = []
  /** sim is the worker round trip; work is the part of it spent computing inside the worker. */
  private latencyParts: { queue: number; window: number; sim: number; work: number; frame: number }[] = []
  private holeLoads: ({ hole: number; ms: number } & HoleLoad)[] = []
  private readonly books = new Map<number, Promise<Book>>()
  private frameTimes: number[] = []
  private statT = 0
  private seed: number
  private firstHole: number
  private resizeObs: ResizeObserver | null = null
  private player: Player
  private holesOpt: number[] | null
  private onRoundOver: ((card: Card) => void) | null
  readonly kind: NonNullable<GameOpts["kind"]>
  private readonly course: CourseSpec
  private readonly date: [number, number, number]
  private readonly tee: string
  /** Outside a career every round has a caddie; in a career, only once you hire one. */
  readonly hasCaddie: boolean
  /** Guides answer in order; a reply for an older setup is dropped. */
  private guideSeq = 0
  private holeIdx = 0
  /** Sound starts on the player's first gesture (game/audio.ts). */
  readonly sound: Sound

  constructor(opts: GameOpts = {}) {
    const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31)
    // The weekly seed is the server's 53-bit value and has to reach the sim whole, or the
    // round won't verify; free play and career seeds are 32-bit.
    this.seed = opts.kind === "weekly" && Number.isSafeInteger(seed) && seed >= 0 ? seed : seed >>> 0
    this.firstHole = opts.hole ?? 1
    this.player = opts.player ?? FREE_PLAYER
    this.holesOpt = opts.holes ?? null
    this.onRoundOver = opts.onRoundOver ?? null
    this.kind = opts.kind ?? "free"
    this.course = opts.course ?? COURSES[0]
    this.date = opts.date ?? CHAMPIONSHIP_DATE[this.course.style]
    this.tee = opts.tee ?? "back"
    this.hasCaddie = this.kind !== "career" || !!opts.caddie
    const conditions = opts.conditions ?? freePlayConditions(this.course, this.seed)
    this.sound = new Sound()
    this.sound.gallery = opts.gallery ?? 0
    // The weekly medal compares players, so everyone gets the same help: Amateur.
    const difficulty: Difficulty = opts.kind === "weekly" ? "amateur" : (opts.difficulty ?? "amateur")
    this.s = {
      phase: "loading",
      stage: "Starting",
      error: null,
      course: this.course,
      holes: [],
      info: null,
      hole: null,
      pin: null,
      card: null,
      conditions,
      teeTime: opts.teeTime ?? FREE_TEE_TIME[this.course.style],
      setup: standardSetup("Driver"),
      aim: 0,
      caddie: null,
      puttRead: null,
      caddieSpeaks: difficulty !== "tour" && this.hasCaddie,
      live: [],
      liveDevice: "Mouse",
      swinging: false,
      lastShot: null,
      shots: [],
      practice: false,
      practiceSwings: [],
      fault: null,
      difficulty,
      camStyle: "broadcast",
      firstPerson: false,
      look: null,
      lineRead: null,
      book: false,
      yardage: null,
      sound: this.sound.level,
      stats: { fps: 0, frameMs: 0, gpuMs: null, ratio: 1, physicsMs: 0, physicsMax: 0, latencyMs: null, backend: null },
    }
  }

  // --- store ------------------------------------------------------------------------------

  get = () => this.s
  subscribe = (l: Listener) => {
    this.listeners.add(l)
    return () => {
      this.listeners.delete(l)
    }
  }
  private set(p: Partial<GameState>) {
    // The book is read at address: anything that moves the game on closes it.
    if (p.phase && p.phase !== "address" && this.s.book) {
      p = { ...p, book: false }
      if (this.input) this.input.held = false
    }
    this.s = { ...this.s, ...p }
    for (const l of this.listeners) l()
  }

  // --- boot -------------------------------------------------------------------------------

  static gpuSupport(): "webgpu" | "webgl2" | "none" {
    if (typeof navigator !== "undefined" && "gpu" in navigator && navigator.gpu) return "webgpu"
    return Game.hasWebGL2() ? "webgl2" : "none"
  }

  private static hasWebGL2() {
    try {
      return !!document.createElement("canvas").getContext("webgl2")
    } catch {
      return false
    }
  }

  /** What this browser can really draw with. Chrome exposes navigator.gpu even when it has no
   *  adapter to give (hardware acceleration off, a blocklisted GPU), so WebGPU counts only once an
   *  adapter is granted, with the same feature level three.js asks for. */
  static async probeGpu(): Promise<"webgpu" | "webgl2" | "none"> {
    if (Game.gpuSupport() === "webgpu") {
      try {
        if (await navigator.gpu.requestAdapter({ featureLevel: "compatibility" })) return "webgpu"
      } catch {
        /* no adapter: try WebGL2 */
      }
    }
    return Game.hasWebGL2() ? "webgl2" : "none"
  }

  async start(canvas: HTMLCanvasElement, pad: HTMLElement, opts: { forceWebGL: boolean; lite: boolean; reduced: boolean }) {
    this.reduced = opts.reduced
    this.lite = opts.lite
    const support = await Game.probeGpu()
    if (this.disposed) return
    if (support === "none") {
      this.set({ phase: "no-gpu" })
      return
    }
    // The first hole downloads alongside the physics and renderer start-up.
    prefetchPackage(this.course.id, this.roundHoles()[0], this.lite)
    try {
      this.set({ stage: "Starting the physics" })
      const sim = new SimClient()
      this.sim = sim
      await sim.init()
      const lc = await sim.call<{ holes: HoleMeta[] }>({ cmd: "load_course", course: this.course })
      if (this.disposed) return
      this.set({ holes: lc.holes })
      this.set({ stage: "Starting the renderer" })
      const world = new World(canvas, opts.forceWebGL || support === "webgl2")
      world.reduced = this.reduced
      this.world = world
      const backend = await world.init()
      this.set({ stats: { ...this.s.stats, backend } })
      this.fit(canvas)
      this.resizeObs = new ResizeObserver(() => this.fit(canvas))
      this.resizeObs.observe(canvas)
      this.input = new SwingInput(pad, (d) => void this.onSwing(d), (s, dev) => this.onLive(s, dev), (dev) => this.onSwingStart(dev))
      const holes = this.roundHoles()
      const r = await sim.call<{ state: HoleState; pin: P2; index: number }>({
        cmd: "round_start", course: this.course.id, holes, tee: this.tee, conditions: this.s.conditions, player: this.player, seed: this.seed,
      })
      this.roundStart = performance.now()
      this.last = performance.now()
      this.raf = requestAnimationFrame(this.tick)
      await this.loadHole(r.state, r.pin)
    } catch (e) {
      console.error(e)
      const msg = e instanceof Error ? e.message : String(e)
      this.set({ phase: "error", error: msg })
    }
  }

  private fit(canvas: HTMLCanvasElement) {
    const w = canvas.clientWidth || window.innerWidth
    const h = canvas.clientHeight || window.innerHeight
    this.world?.resize(w, h, window.devicePixelRatio || 1)
  }

  private async loadHole(state: HoleState, pin: P2) {
    const sim = this.sim!
    const world = this.world!
    this.flight = null
    this.set({ phase: "loading", stage: "Reading the hole", hole: state, pin, lastShot: null, look: null, lineRead: null, puttRead: null, yardage: null })
    const t0 = performance.now()
    const info = await sim.call<HoleInfo>({ cmd: "hole_info", course: this.course.id, hole: state.number })
    const load = await world.loadHole(sim, this.course, info, this.lite, (stage) => this.set({ stage }))
    this.holeLoads.push({ hole: state.number, ms: performance.now() - t0, ...load })
    const holes = this.roundHoles()
    this.holeIdx = Math.max(0, holes.indexOf(state.number))
    // The next hole downloads while this one is played, so it is in memory before its tee.
    const next = holes[holes.indexOf(state.number) + 1]
    if (next !== undefined) prefetchPackage(this.course.id, next, this.lite)
    this.setSun()
    world.wind = this.s.conditions.wind
    const tee = state.ball.p
    const aim = this.defaultAim(info, state.ball, pin)
    world.placeTee(tee, aim)
    world.placePin(pin)
    world.tracer.clear()
    this.placeBall(tee)
    world.overview(info, tee)
    world.cutNow()
    this.set({ phase: "overview", info, hole: state, pin, aim, stage: "" })
    this.placeGolfer(standardSetup(state.par >= 4 ? "Driver" : "Iron7", this.player.left_handed))
    // Drawn now, while the overview shows the hole, so the book opens at once with its pages in place.
    this.readBook(state.number)
  }

  setTeeTime(hours: number) {
    if (this.kind !== "free") return
    this.set({ teeTime: hours })
    this.setSun()
  }

  /** The sun for this hole: the tee time plus the holes played, kept inside daylight. */
  private setSun() {
    const c = this.course
    const [first, last] = daylight(c.lat, c.lon, c.utc_offset_h, this.date)
    const h = Math.min(last, Math.max(first, this.s.teeTime + HOLE_HOURS * this.holeIdx))
    this.world?.setTime(c, this.date, h)
  }

  // --- address ----------------------------------------------------------------------------

  private defaultAim(info: HoleInfo, ball: Ball, pin: P2) {
    const a = info.spec.aim
    const onTee = ball.lie === "Tee"
    const t: P2 = onTee && a ? a : pin
    return Math.atan2(t[1] - ball.p[1], t[0] - ball.p[0])
  }

  private v3(p: P2, lift = 0): V3 {
    const y = this.world?.terrain?.heightAt(p[0], p[1]) ?? 0
    return [p[0], y + lift, p[1]]
  }

  private placeBall(p: P2) {
    const w = this.world
    if (!w) return
    const [x, y, z] = this.v3(p)
    w.ball.place(x, y, z, y, w.camera, w.canvas.clientHeight || 1)
  }

  private pinV() {
    const pin = this.s.pin
    if (!pin) return null
    const [x, y, z] = this.v3(pin)
    return new THREE.Vector3(x, y, z)
  }

  /** Stand the golfer over the ball with a setup (the current one by default). */
  private placeGolfer(setup: Setup = this.s.setup) {
    const w = this.world
    const hs = this.s.hole
    const t = w?.terrain
    if (!w || !hs || !t) return
    const [x, y, z] = this.v3(hs.ball.p)
    w.golfer.address(new THREE.Vector3(x, y, z), this.s.aim, setup, (a, b) => t.heightAt(a, b))
  }

  /** Walk (or cut) to the ball and set up over it. */
  async toAddress(walk: boolean) {
    const sim = this.sim
    const world = this.world
    const hs = this.s.hole
    const info = this.s.info
    const pin = this.s.pin
    if (!sim || !world || !hs || !info || !pin) return
    // The tracer belongs to the shot just watched; over the next address it reads as a stray line.
    world.tracer.clear()
    const putt = hs.ball.surface === "Green"
    const aim = this.defaultAim(info, hs.ball, pin)
    const at = { course: this.course.id, hole: hs.number, conditions: this.s.conditions, player: this.player, ball: hs.ball.p, lie: hs.ball.lie }
    let caddie: CaddieRead | null = null
    let puttRead: PuttRead | null = null
    try {
      caddie = await sim.call<CaddieRead>({ cmd: "caddie", ...at, target: pin, bag: BAG })
    } catch (e) {
      console.warn("caddie", e)
    }
    if (onGreen(hs.ball)) {
      try {
        puttRead = await sim.call<PuttRead>({ cmd: "putt_read", ...at, pin })
      } catch (e) {
        console.warn("putt read", e)
      }
    }
    const prev = this.s.setup.club
    let club: ClubId
    if (putt) club = "Putter"
    else if (this.s.caddieSpeaks && caddie) club = caddie.suggest
    else if (hs.ball.lie === "Tee" && hs.par >= 4) club = "Driver"
    else club = prev === "Putter" || prev === "Driver" ? "Iron7" : prev
    const setup = standardSetup(club, this.player.left_handed)
    this.set({ phase: "address", setup, aim, caddie, puttRead, fault: null, look: null, lineRead: null, live: [], swinging: false })
    this.placeGolfer()
    this.frame(walk)
    this.input!.enabled = true
  }

  /** Point the camera and guides at the current address. */
  private frame(walk: boolean) {
    const world = this.world
    const hs = this.s.hole
    if (!world || !hs) return
    const ball = this.v3(hs.ball.p)
    const putt = this.s.setup.club === "Putter"
    const pin = this.pinV()
    const look = this.s.look
    if (look === "lie") world.lie(ball, this.s.aim)
    else if (look === "crouch" && pin) world.crouch(ball, pin)
    else if (look === "line" && pin) world.walkLine(ball, pin)
    else world.address(ball, this.s.aim, pin, putt, this.s.firstPerson)
    if (walk && !this.reduced) world.walkTo(2.4)
    else if (walk) world.cutNow()
    this.updateGuide()
  }

  /**
   * The help drawn on the course: Learn's aim line and path trail (full shots) or putt
   * preview (putts), and the slope grid on the green at Learn and Amateur. The sim draws the
   * trail and the preview, so they move with every setup change; a reply that comes back
   * after a newer change is dropped.
   */
  private updateGuide() {
    const world = this.world
    const sim = this.sim
    const hs = this.s.hole
    const t = world?.terrain
    if (!world || !sim || !hs || !t) return
    const seq = ++this.guideSeq
    const heightAt = (a: number, b: number) => t.heightAt(a, b)
    const phase = this.s.phase
    const address = phase === "address"
    const learn = this.s.difficulty === "learn"
    const putter = this.s.setup.club === "Putter"
    const grid = this.s.difficulty !== "tour" && onGreen(hs.ball) && (address || phase === "flight" || phase === "result")
    if (grid && !world.slope.ready) world.slope.build(t)
    if (grid && this.s.pin) {
      const [bx, bz] = hs.ball.p
      // The putt and a little more: the hole's side of the green and the ground around the ball.
      world.slope.focus(bx, bz, Math.max(6, Math.hypot(this.s.pin[0] - bx, this.s.pin[1] - bz) + 3))
    }
    world.slope.group.visible = grid
    const trail = learn && address && !putter
    world.aim.group.visible = trail
    world.aim.clearTrail()
    const read = this.s.puttRead
    const preview = learn && address && putter && !!read && !!this.s.pin
    world.preview.group.visible = preview
    world.preview.clear()
    const at = { course: this.course.id, hole: hs.number, conditions: this.s.conditions, player: this.player, ball: hs.ball.p, lie: hs.ball.lie }
    if (trail) {
      const [x, y, z] = this.v3(hs.ball.p)
      const from = new THREE.Vector3(x, y, z)
      const stock = this.s.caddie?.clubs.find((c) => c.club === this.s.setup.club)
      world.aim.set(from, this.s.aim, stock ? (stock.today_m ?? stock.still_m) : 150, heightAt)
      sim
        .call<Trail>({ cmd: "trail", ...at, setup: this.s.setup, aim: this.s.aim })
        .then((r) => {
          if (seq === this.guideSeq && world.aim.group.visible) world.aim.trail(r.points, r.land, from, heightAt)
        })
        .catch((e) => console.warn("trail", e))
    }
    if (preview && read) {
      sim
        .call<PuttLine>({ cmd: "putt_line", ...at, pin: this.s.pin, aim: this.s.aim, club_speed: read.club_speed, setup: this.s.setup })
        .then((r) => {
          if (seq === this.guideSeq && world.preview.group.visible) world.preview.set(r.points)
        })
        .catch((e) => console.warn("putt line", e))
    }
  }

  setClub(club: ClubId) {
    if (this.s.phase !== "address") return
    const wasPutter = this.s.setup.club === "Putter"
    this.set({ setup: { ...this.s.setup, club } })
    this.placeGolfer()
    if (wasPutter !== (club === "Putter")) this.frame(false)
    else this.updateGuide()
  }

  cycleClub(dir: 1 | -1) {
    const i = BAG.indexOf(this.s.setup.club)
    const n = BAG[clamp(i + dir, 0, BAG.length - 1)]
    this.setClub(n)
  }

  nudgeAim(deg: number) {
    if (this.s.phase !== "address") return
    this.set({ aim: this.s.aim + deg * DEG })
    this.placeGolfer()
    this.frame(false)
  }

  setSetup(key: keyof typeof SETUP_LIMITS, value: number) {
    if (this.s.phase !== "address") return
    const [lo, hi] = SETUP_LIMITS[key]
    this.set({ setup: { ...this.s.setup, [key]: clamp(Math.round(value * 100) / 100, lo, hi) } })
    this.placeGolfer()
    this.updateGuide()
  }

  resetSetup() {
    if (this.s.phase !== "address") return
    this.set({ setup: standardSetup(this.s.setup.club, this.s.setup.left_handed) })
    this.placeGolfer()
    this.updateGuide()
  }

  setPractice(on: boolean) {
    this.set({ practice: on, fault: null })
  }

  setDifficulty(d: Difficulty) {
    if (this.kind === "weekly") return
    this.set({ difficulty: d, caddieSpeaks: d !== "tour" && this.hasCaddie })
    this.updateGuide()
  }

  setSound(l: Level) {
    this.sound.setLevel(l)
    this.set({ sound: l })
  }

  setCamStyle(c: CamStyle) {
    this.set({ camStyle: c })
  }

  setFirstPerson(on: boolean) {
    this.set({ firstPerson: on, look: null, lineRead: null })
    if (this.s.phase === "address") this.frame(false)
  }

  /** Take a look (or step back to address with null, or the same look again). Crouching and
   * walking the line are for a ball on the green or its fringe. */
  setLook(look: Look) {
    const hs = this.s.hole
    const pin = this.s.pin
    const world = this.world
    if (this.s.phase !== "address" || !hs || !pin || !world?.terrain) return
    if (look === this.s.look) look = null
    if ((look === "crouch" || look === "line") && !onGreen(hs.ball)) return
    const t = world.terrain
    const lineRead = look === "line" ? walkTheLine((a, b) => t.heightAt(a, b), hs.ball.p, pin) : null
    this.set({ look, lineRead })
    this.frame(false)
    if (this.reduced) world.cutNow()
  }

  /** Open or close the yardage book. It opens at address, and holds the swing while open. */
  setBook(open: boolean) {
    const hs = this.s.hole
    const sim = this.sim
    if (open && (this.s.phase !== "address" || this.s.swinging || this.input?.active || !hs || !sim)) return
    if (this.input) this.input.held = open
    this.set({ book: open })
    if (!open || !hs) return
    if (this.s.yardage === "failed") this.set({ yardage: null })
    if (this.s.yardage === null) this.readBook(hs.number)
  }

  /** The book's geometry for a hole, computed once in the worker and kept. */
  private readBook(n: number) {
    const sim = this.sim
    if (!sim) return
    let p = this.books.get(n)
    if (!p) {
      p = sim.call<Book>({ cmd: "book", course: this.course.id, hole: n })
      this.books.set(n, p)
    }
    p.then(
      (b) => {
        if (this.s.hole?.number === n) this.set({ yardage: b })
      },
      (e) => {
        console.warn("book", e)
        this.books.delete(n)
        if (this.s.hole?.number === n) this.set({ yardage: "failed" })
      },
    )
  }

  // --- the swing --------------------------------------------------------------------------

  private onSwingStart(device: Device) {
    this.liveBuf = []
    this.world?.golfer.start()
    this.set({ swinging: true, liveDevice: device, fault: null })
  }

  private onLive(s: Sample[], device: Device) {
    this.liveBuf = s
    this.liveDirty = true
    this.world?.golfer.live(s)
    if (device !== this.s.liveDevice) this.set({ liveDevice: device })
  }

  private async onSwing(d: SwingDone) {
    const sim = this.sim
    const hs = this.s.hole
    if (!sim || !hs || this.s.phase !== "address") return
    this.set({ live: d.trace.samples, swinging: false })
    if (this.s.practice) {
      try {
        const r = await sim.call<{ analysis: Analysis; delivered?: Delivered | null; pace_m?: number | null }>({
          cmd: "practice", setup: this.s.setup, trace: d.trace, player: this.player, lie: hs.ball.lie, conditions: this.s.conditions,
        })
        const ps: PracticeSwing = { analysis: r.analysis, delivered: r.delivered ?? null, trace: d.trace, pace_m: r.pace_m ?? null }
        if (r.delivered) this.world?.golfer.deliver(r.delivered.delivery.path_deg, r.delivered.delivery.face_deg, this.s.setup)
        if (r.delivered && this.s.setup.club !== "Putter") this.sound.whoosh(r.delivered.delivery.speed * MS_TO_MPH)
        this.world?.golfer.practiced()
        this.set({ practiceSwings: [ps, ...this.s.practiceSwings].slice(0, 5), fault: r.analysis.fault ? FAULT[r.analysis.fault] : null })
      } catch (e) {
        this.world?.golfer.cancel()
        this.set({ fault: e instanceof Error ? e.message : String(e) })
      }
      return
    }
    const tRound = Math.round(Math.max(this.lastTRound + 2.5, (performance.now() - this.roundStart) / 1000) * 1000) / 1000
    const input: ShotInput = { setup: this.s.setup, trace: d.trace, aim: this.s.aim, t_round: tRound, pressure: 0 }
    this.input!.enabled = false
    let r: { prepared: Prepared; fault?: SwingFault | null }
    try {
      r = await sim.call<{ prepared: Prepared; fault?: SwingFault | null }>({ cmd: "shot_begin", input })
    } catch (e) {
      this.world?.golfer.cancel()
      this.set({ fault: e instanceof Error ? e.message : String(e) })
      this.input!.enabled = true
      return
    }
    if ("fault" in r) {
      this.world?.golfer.cancel()
      this.set({ fault: r.fault ? FAULT[r.fault] : "That swing didn’t reach the ball. Try again." })
      this.input!.enabled = true
      return
    }
    const latencyMs = performance.now() - d.impactAt
    const dv = r.prepared.delivered?.delivery
    if (dv) this.world?.golfer.deliver(dv.path_deg, dv.face_deg, this.s.setup)
    else this.world?.golfer.strike()
    const parts = r.prepared.delivered?.parts
    if (dv && parts && r.prepared.launch) {
      this.sound.strike({
        club: dv.club, clubMph: dv.speed * MS_TO_MPH, ballMph: r.prepared.launch.ball_speed * MS_TO_MPH, toe: dv.strike_toe, high: dv.strike_high,
        thin: parts.thin, fatM: parts.fat_m, attackDeg: dv.attack_deg, lie: hs.ball.lie,
      })
    }
    const marks = { seen: d.impactSeenAt, sent: d.sentAt, sim: performance.now(), work: sim.lastMs }
    this.lastTRound = tRound
    this.world!.roundT = tRound
    const [x, y, z] = r.prepared.start
    const putt = this.s.setup.club === "Putter"
    this.flight = {
      t: 0, lastT: 0, pending: false, p: new THREE.Vector3(x, y, z), v: new THREE.Vector3(), landed: putt, done: false, finishing: false,
      putt, trace: d.trace, prepared: r.prepared, impactAt: d.impactAt, marks, shown: false, latencyMs, caddie: this.s.caddie,
    }
    this.world!.tracer.clear()
    if (this.s.look) {
      this.set({ look: null, lineRead: null })
      this.frame(false)
      this.world!.cutNow()
    }
    this.set({ phase: "flight" })
    this.updateGuide()
  }

  private stepFlight(dt: number) {
    const f = this.flight
    const sim = this.sim
    if (!f || !sim || f.done) return
    if (!f.pending) {
      f.pending = true
      const t = f.t
      sim
        .call<ShotStep>({ cmd: "shot_step", t })
        .then((r) => {
          if (this.flight !== f) return
          this.physics.push(sim.lastMs)
          const np = new THREE.Vector3(r.p[0], r.p[1], r.p[2])
          f.v.subVectors(np, f.p).divideScalar(Math.max(1e-3, r.t - f.lastT))
          f.lastT = r.t
          f.p.copy(np)
          for (const e of r.events) {
            if (e.kind !== "Launch" && e.kind !== "Tree") f.landed = true
            const at = this.world?.hear(e.p)
            if (at) this.sound.event(e.kind, e.surface, e.speed, at.dist, at.pan)
          }
          if (!f.landed) this.world!.tracer.push(np.x, np.y, np.z)
          if (r.done) {
            f.done = true
            void this.finishShot()
          }
        })
        .catch((e) => this.set({ phase: "error", error: e instanceof Error ? e.message : String(e) }))
        .finally(() => {
          f.pending = false
        })
    }
    f.t += dt
  }

  private async finishShot() {
    const f = this.flight
    const sim = this.sim
    if (!f || !sim || f.finishing) return
    f.finishing = true
    const finish = await sim.call<ShotFinish>({ cmd: "shot_finish" })
    const rec: ShotRecord = { prepared: f.prepared, finish, trace: f.trace, latencyMs: f.latencyMs, caddie: f.caddie }
    const rest = finish.result.rest
    f.p.set(rest[0], rest[1], rest[2])
    // The gallery (if there is one) applauds a holed shot, and an approach that finishes close.
    const pin = this.s.pin
    if (pin) {
      const start = f.prepared.start
      if (finish.result.end === "Holed") this.sound.applaud(f.putt ? 0.5 + 0.5 * clamp(Math.hypot(pin[0] - start[0], pin[1] - start[2]) / 10, 0, 1) : 1)
      else if (!f.putt && finish.result.surface === "Green") {
        const d = Math.hypot(pin[0] - rest[0], pin[1] - rest[2])
        if (d < 4) this.sound.applaud(0.35 + 0.35 * (1 - d / 4))
      }
    }
    // The finished flight stays, holding the ball where it stopped until the walk.
    this.set({ phase: "result", lastShot: rec, shots: [...this.s.shots, rec], hole: finish.hole, card: finish.card })
    this.updateGuide()
  }

  /** The button after a shot: walk to the ball, or finish the hole. */
  async next() {
    const s = this.s
    if (s.phase === "overview") {
      await this.toAddress(true)
      return
    }
    if (s.phase === "result" && s.lastShot) {
      const f = s.lastShot.finish
      if (f.hole.holed || f.hole.picked_up) {
        this.set({ phase: f.round_over ? "round-over" : "holed" })
        if (f.round_over && this.s.card) this.onRoundOver?.(this.s.card)
        return
      }
      this.flight = null
      await this.toAddress(true)
      return
    }
    if (s.phase === "holed" && s.lastShot?.finish.next) {
      const n = s.lastShot.finish.next
      await this.loadHole(n.state, n.pin)
    }
  }

  /** Play the hole again from the tee (free play only). */
  async replay() {
    const sim = this.sim
    if (!sim || this.kind !== "free") return
    this.seed = (this.seed + 1) >>> 0
    const conditions = freePlayConditions(this.course, this.seed)
    this.set({ conditions, shots: [], card: null, practiceSwings: [] })
    if (this.world) this.world.wind = conditions.wind
    const holes = this.roundHoles()
    await sim.call({ cmd: "round_end" })
    const r = await sim.call<{ state: HoleState; pin: P2 }>({
      cmd: "round_start", course: this.course.id, holes, tee: this.tee, conditions, player: this.player, seed: this.seed,
    })
    this.roundStart = performance.now()
    this.lastTRound = -10
    await this.loadHole(r.state, r.pin)
  }

  /** Free play runs from the chosen hole to the last. */
  private roundHoles() {
    if (this.holesOpt) return this.holesOpt
    const all = this.course.holes.map((h) => h.number)
    const from = all.indexOf(this.firstHole)
    return from > 0 ? all.slice(from) : all
  }

  async roundTrace() {
    return this.sim?.call<{ trace: unknown; card: Card; fingerprint: string }>({ cmd: "round_trace" })
  }

  // --- frame loop -------------------------------------------------------------------------

  private tick = (now: number) => {
    if (this.disposed) return
    this.raf = requestAnimationFrame(this.tick)
    const world = this.world
    if (!world) return
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000))
    this.last = now
    this.frameTimes.push(dt * 1000)
    if (this.flight && !this.flight.done) this.stepFlight(dt)
    const f = this.flight
    const ballP = f ? f.p : null
    if (f && !f.done) {
      world.track(f.p, f.v, this.pinV(), this.s.camStyle === "follow" && !f.putt)
    }
    if (ballP) {
      // The sim tracks the ball's centre; the mesh is placed by the bottom of the ball.
      const g = world.terrain?.heightAt(ballP.x, ballP.z) ?? ballP.y
      world.ball.place(ballP.x, ballP.y - BALL_R, ballP.z, g, world.camera, world.canvas.clientHeight || 1)
    } else if (this.s.hole) {
      const [x, y, z] = this.v3(this.s.hole.ball.p)
      world.ball.place(x, y, z, y, world.camera, world.canvas.clientHeight || 1)
    }
    world.frame(dt, now / 1000, true)
    this.sound.setWind(world.windSpeed)
    if (f && !f.shown) {
      f.shown = true
      const shownAt = performance.now()
      f.latencyMs = shownAt - f.impactAt
      this.latencies.push(f.latencyMs)
      const r1 = (x: number) => Math.round(x * 10) / 10
      this.latencyParts.push({
        queue: r1(f.marks.seen - f.impactAt), window: r1(f.marks.sent - f.marks.seen), sim: r1(f.marks.sim - f.marks.sent), work: r1(f.marks.work), frame: r1(shownAt - f.marks.sim),
      })
      this.set({ stats: { ...this.s.stats, latencyMs: Math.round(f.latencyMs * 10) / 10 } })
    }
    if (this.liveDirty) {
      this.liveDirty = false
      this.set({ live: this.liveBuf.slice() })
    }
    this.statT += dt
    if (this.statT > 0.5) {
      this.statT = 0
      const ft = this.frameTimes.splice(0)
      const mean = ft.reduce((a, b) => a + b, 0) / Math.max(1, ft.length)
      const ph = this.physics.slice(-120)
      this.set({
        stats: {
          ...this.s.stats,
          fps: Math.round(1000 / Math.max(1, mean)),
          frameMs: Math.round(mean * 10) / 10,
          gpuMs: world.gpuMs == null ? null : Math.round(world.gpuMs * 100) / 100,
          ratio: Math.round(world.resolutionScale * 100) / 100,
          physicsMs: ph.length ? Math.round((ph.reduce((a, b) => a + b, 0) / ph.length) * 1000) / 1000 : 0,
          physicsMax: ph.length ? Math.round(Math.max(...ph) * 1000) / 1000 : 0,
        },
      })
    }
  }

  /** Budget measurements for the probe (window.__magnus). */
  measurements() {
    return {
      physics: this.physics.slice(),
      latencies: this.latencies.slice(),
      latencyParts: this.latencyParts.slice(),
      backend: this.world?.backend ?? null,
      ratio: this.world?.resolutionScale ?? null,
      gpuMs: this.world?.gpuMs ?? null,
      holeLoads: this.holeLoads.slice(),
    }
  }

  dispose() {
    this.disposed = true
    cancelAnimationFrame(this.raf)
    this.resizeObs?.disconnect()
    this.input?.dispose()
    this.world?.dispose()
    this.sim?.dispose()
    this.sound.dispose()
  }
}
