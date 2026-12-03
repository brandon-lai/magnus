// Sound on the course, synthesised in the browser with WebAudio: no audio files to download
// or license. Nothing is created until the player's first press, tap or key (the autoplay
// rule, and PRD item 30: audio stays optional), and the menu turns it down or off. The choice
// is kept in this browser only.
//
// What plays, and what each sound is made of:
// - The strike, by club family and contact. A hollow titanium head rings: a few inharmonic
//   modes over a short broadband crack. A forged iron is a click over the ball's compression
//   thump, with turf after the ball on a descending blow. A thin iron meets the ball with the
//   leading edge: no thump and a long, high ring (the sting you hear before you see the shot).
//   A fat one is turf first, then a muffled ball. Toe and heel strikes flatten and dull the
//   modes and let them ring longer. A putter is a short tock. Sand is a splash.
// - The swing through the ball, a noise band whose level and pitch follow club speed.
// - The ball landing by surface, the cup, and a gallery's applause sized to the event.
// - Wind, following the gust at head height.
//
// The recipes take any BaseAudioContext, so `render()` can play one into an
// OfflineAudioContext and measure it (verification uses that; see scripts/drive.mjs sound).

import type { ClubId, EventKind, Lie, Surface } from "./types"

export type Level = "off" | "low" | "full"
const KEY = "magnus.sound"
const LEVEL_GAIN: Record<Level, number> = { off: 0, low: 0.3, full: 0.9 }

export type Strike = {
  club: ClubId
  clubMph: number
  ballMph: number
  /** Strike location from the sweet spot, m: + toward the toe, + high on the face. */
  toe: number
  high: number
  thin: boolean
  /** How far behind the ball the club met the ground, m (0 when it didn't). */
  fatM: number
  attackDeg: number
  lie: Lie
}

export type Features = { peak: number; rms: number; centroidHz: number; ringMs: number; lowShare: number }

type Family = "driver" | "wood" | "hybrid" | "iron" | "wedge" | "putter"
const family = (c: ClubId): Family =>
  c === "Driver" ? "driver" : c.startsWith("Wood") ? "wood" : c === "Hybrid" ? "hybrid" : c === "Putter" ? "putter" : c.endsWith("Wedge") ? "wedge" : "iron"
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const SAND: Lie[] = ["BunkerClean", "BunkerBuried", "FriedEgg"]
const GRASS: Lie[] = ["Rough", "RoughDown", "Fluffy", "DeepRough"]

/** Gallery size by event tier (ours: a guess at who turns up, not from the PRD). */
export const GALLERY: Record<string, number> = { local: 0, junior: 25, college: 40, midam: 30, elite: 150, open_q: 120, team: 1500 }

/** One sound's worth of nodes, all ending in `out`. */
class Voice {
  constructor(
    readonly ctx: BaseAudioContext,
    readonly out: AudioNode,
    readonly noise: AudioBuffer,
    readonly rand: () => number,
  ) {}

  /** A noise burst through one filter: a linear attack, then an exponential fall to -60 dB at `decay`. */
  burst(t: number, o: { type: BiquadFilterType; f: number; q?: number; gain: number; attack?: number; decay: number; f1?: number }) {
    const c = this.ctx
    const a = o.attack ?? 0.0008
    const src = c.createBufferSource()
    src.buffer = this.noise
    const fl = c.createBiquadFilter()
    fl.type = o.type
    fl.frequency.setValueAtTime(o.f, t)
    if (o.f1) fl.frequency.exponentialRampToValueAtTime(o.f1, t + a + o.decay)
    fl.Q.value = o.q ?? 0.7
    const g = c.createGain()
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(o.gain, t + a)
    g.gain.setTargetAtTime(0, t + a, o.decay / 6.9)
    src.connect(fl).connect(g).connect(this.out)
    src.start(t, this.rand() * (this.noise.duration - a - o.decay - 0.1))
    src.stop(t + a + o.decay + 0.05)
  }

  /** Damped sine modes (modal synthesis): each [Hz, gain, seconds to -60 dB]. */
  modes(t: number, list: [number, number, number][]) {
    const c = this.ctx
    for (const [f, gain, d] of list) {
      if (gain <= 0) continue
      const o = c.createOscillator()
      o.frequency.value = f
      const g = c.createGain()
      g.gain.setValueAtTime(0, t)
      g.gain.linearRampToValueAtTime(gain, t + 0.0004)
      g.gain.setTargetAtTime(0, t + 0.0004, d / 6.9)
      o.connect(g).connect(this.out)
      o.start(t)
      o.stop(t + d + 0.05)
    }
  }

  /** A sine falling from f0 to f1: the low thump of a ball compressing, or of a body landing. */
  thump(t: number, f0: number, f1: number, gain: number, decay: number) {
    if (gain <= 0) return
    const c = this.ctx
    const o = c.createOscillator()
    o.frequency.setValueAtTime(f0, t)
    o.frequency.exponentialRampToValueAtTime(f1, t + decay)
    const g = c.createGain()
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(gain, t + 0.002)
    g.gain.setTargetAtTime(0, t + 0.002, decay / 5)
    o.connect(g).connect(this.out)
    o.start(t)
    o.stop(t + decay * 1.5 + 0.05)
  }

  /** Turf: a mid band of noise over a low one. */
  turf(t: number, gain: number, decay: number, f = 600) {
    this.burst(t, { type: "bandpass", f, q: 0.6, gain, attack: 0.003, decay })
    this.burst(t, { type: "lowpass", f: 320, q: 0.5, gain: gain * 0.7, attack: 0.002, decay: decay * 0.7 })
  }
}

/** The strike. `level` is the overall gain; the club, contact and lie decide the rest. */
function strikeRecipe(v: Voice, t: number, s: Strike, level: number) {
  const fam = family(s.club)
  // 1 at the sweet spot, 0 by a clear mishit (3 cm toward toe or heel, 2 cm up or down).
  const q = clamp(1 - Math.hypot(s.toe / 0.03, s.high / 0.02), 0, 1)
  const sand = SAND.includes(s.lie)
  const grass = GRASS.includes(s.lie)

  if (fam === "putter") {
    const g = level * clamp(s.ballMph / 9, 0.12, 1.3) * 0.6
    const det = 1 - 0.1 * (1 - q)
    v.burst(t, { type: "bandpass", f: 5200, q: 1.4, gain: g * 0.45, decay: 0.006 })
    v.modes(t, [
      [1180 * det, g * 0.55, 0.03 + 0.025 * q],
      [2640 * det, g * 0.2, 0.018],
      [430, g * 0.25, 0.03],
    ])
    return
  }

  const I = Math.pow(clamp(s.ballMph / 170, 0.05, 1.15), 0.75)
  const g = level * I * 0.75

  if (sand) {
    // An explosion: the club never touches the ball, the sand carries it.
    const deep = s.lie === "BunkerBuried" ? 1 : s.lie === "FriedEgg" ? 0.6 : 0
    const gs = level * clamp(s.clubMph / 70, 0.25, 1.2) * 0.65
    if (s.fatM > 0 || deep > 0) {
      v.burst(t, { type: "lowpass", f: 2600 - 1100 * deep, q: 0.5, gain: gs, attack: 0.004, decay: 0.26 + 0.12 * deep })
      v.burst(t, { type: "bandpass", f: 950, q: 0.8, gain: gs * 0.5, attack: 0.003, decay: 0.13 })
      v.thump(t, 140, 70, gs * (0.3 + 0.4 * deep), 0.08)
      return
    }
    // Picked clean (or bladed): the ball's own sound, then a brush of sand.
    v.burst(t + 0.01, { type: "lowpass", f: 2200, q: 0.5, gain: gs * 0.35, attack: 0.004, decay: 0.12 })
  }

  if (grass) {
    // Grass between the face and the ball: blades tearing (a dull, falling rip, not a hiss), and
    // a strike under it with its crisp top taken off.
    const deep = s.lie === "DeepRough" ? 1.4 : 1
    v.burst(t, { type: "lowpass", f: 2400, f1: 800, q: 0.5, gain: g * 0.45 * deep, attack: 0.006, decay: 0.13 })
  }
  // The click and the ring lose most under grass; the ball's compression less so.
  const muffle = grass ? (s.lie === "DeepRough" ? 0.25 : 0.4) : 1
  const body = grass ? 0.8 : 1

  if (fam === "driver" || fam === "wood" || fam === "hybrid") {
    // Smaller hollow heads ring higher.
    const k = fam === "driver" ? 1 : fam === "wood" ? 1.18 : 1.34
    const det = 1 - 0.07 * (1 - q)
    const ring = 1 + 1.6 * (1 - q)
    v.burst(t, { type: "highpass", f: 2200, q: 0.5, gain: g * (0.5 + 0.5 * q) * muffle, decay: 0.028 })
    v.modes(t, [
      [1720 * k * det, g * (0.18 + 0.16 * (1 - q)), 0.07 * ring],
      [2930 * k * det, g * 0.15, 0.05 * ring],
      [4370 * k * det, g * 0.11 * (0.4 + 0.6 * q), 0.035 * ring],
      [5680 * k, g * 0.07 * q, 0.025],
    ])
    v.thump(t, 260, 120, g * 0.35 * body, 0.03)
    // Low on the face: a duller thud under it.
    if (s.high < -0.006) v.thump(t, 180, 80, g * 0.5 * clamp(-s.high / 0.02, 0, 1), 0.06)
    if (fam !== "driver" && s.lie !== "Tee" && s.attackDeg < -0.5 && !s.thin && !sand) v.turf(t + 0.006, g * 0.25, 0.06, 700)
    return
  }

  // Irons and wedges: solid steel.
  const wedge = fam === "wedge"
  if (s.thin) {
    // The leading edge into the ball's equator: no compression, a long high sting.
    v.burst(t, { type: "highpass", f: 3000, q: 0.7, gain: g * 0.6, decay: 0.012 })
    v.modes(t, [
      [1930, g * 0.24, 0.34],
      [3170, g * 0.2, 0.26],
      [4710, g * 0.14, 0.17],
      [6420, g * 0.08, 0.1],
    ])
    return
  }
  const fat = clamp(s.fatM / 0.03, 0, 1)
  // Fat: the sole digs in first (a low, heavy thud), and the ball comes a moment later with the
  // ground's dirt between them, its click gone.
  const tb = t + 0.022 * fat
  if (fat > 0) {
    v.thump(t, 130, 55, g * (0.45 + 0.4 * fat), 0.08)
    v.turf(t, g * (0.3 + 0.35 * fat), 0.09 + 0.06 * fat, 320)
  }
  const mg = g * (1 - 0.5 * fat)
  const click = mg * muffle * (1 - 0.8 * fat)
  // A clean strike is mostly the click: forged steel on a urethane cover, short and bright.
  v.burst(tb, {
    type: "bandpass",
    f: 3300 * (0.72 + 0.28 * q) * (wedge ? 1.1 : 1),
    q: 0.9,
    gain: click * 1.25 * (0.45 + 0.55 * q),
    decay: 0.012 + 0.012 * (1 - q),
  })
  // Contact lasts about half a millisecond, so the strike itself is broadband; this low thump
  // is only weight under it (the air and the ground), kept small.
  v.thump(tb, 260, 130, mg * body * 0.22, 0.03)
  // Off the sweet spot the head's own modes are struck away from their nodes and ring on.
  const ofs = 1 - 0.1 * (1 - q)
  v.modes(tb, [
    [2450 * ofs, click * (0.05 + 0.18 * (1 - q)), 0.025 + 0.15 * (1 - q)],
    [3900 * ofs, click * (0.04 + 0.09 * (1 - q)), 0.02 + 0.08 * (1 - q)],
  ])
  // A descending blow takes its divot after the ball.
  if (fat === 0 && s.attackDeg < -1 && !sand && s.lie !== "Tee") v.turf(tb + 0.008, mg * clamp(-s.attackDeg / 6, 0.2, 1) * 0.4, 0.07, 650)
  // Far out on the heel: the hosel's clink.
  if (s.toe < -0.026) v.modes(t, [[3650, g * 0.2, 0.06], [5900, g * 0.12, 0.04]])
}

/** The ball arriving: landing, bouncing, the cup, a tree, water. */
function eventRecipe(v: Voice, t: number, kind: EventKind, surface: Surface, speed: number, level: number) {
  const g = level * clamp(speed / 25, 0.06, 1)
  switch (kind) {
    case "Land":
    case "Bounce": {
      const b = kind === "Bounce" ? 0.6 : 1
      if (surface === "Water") return eventRecipe(v, t, "Water", surface, speed, level)
      if (surface === "Bunker") {
        v.burst(t, { type: "lowpass", f: 1400, q: 0.5, gain: g * 0.5 * b, attack: 0.003, decay: 0.1 })
        v.thump(t, 120, 60, g * 0.35 * b, 0.05)
      } else if (surface === "Rough" || surface === "DeepRough") {
        v.burst(t, { type: "bandpass", f: 2200, q: 0.6, gain: g * 0.35 * b, attack: 0.004, decay: 0.16 })
        v.thump(t, 110, 60, g * 0.3 * b, 0.05)
      } else if (surface === "PineStraw") {
        for (let i = 0; i < 5; i++) v.burst(t + i * 0.011 + v.rand() * 0.006, { type: "highpass", f: 2800, gain: g * 0.3 * b, decay: 0.008 })
      } else if (surface === "Green" || surface === "Fringe") {
        v.burst(t, { type: "lowpass", f: 800, q: 0.5, gain: g * 0.45 * b, attack: 0.002, decay: 0.05 })
        v.thump(t, 150, 80, g * 0.45 * b, 0.04)
      } else {
        v.burst(t, { type: "lowpass", f: 620, q: 0.5, gain: g * 0.55 * b, attack: 0.002, decay: 0.06 })
        v.thump(t, 115, 60, g * 0.55 * b, 0.05)
      }
      return
    }
    case "Tree":
      v.modes(t, [[430, g * 0.45, 0.07], [1020, g * 0.28, 0.045], [1710, g * 0.18, 0.03]])
      v.burst(t, { type: "highpass", f: 3500, q: 0.5, gain: g * 0.25, attack: 0.01, decay: 0.45 })
      return
    case "Water":
      v.burst(t, { type: "bandpass", f: 1100, q: 0.5, gain: g * 0.6, attack: 0.003, decay: 0.38 })
      {
        const c = v.ctx
        const o = c.createOscillator()
        o.frequency.setValueAtTime(520, t + 0.01)
        o.frequency.exponentialRampToValueAtTime(1500, t + 0.05)
        const gg = c.createGain()
        gg.gain.setValueAtTime(0, t + 0.01)
        gg.gain.linearRampToValueAtTime(g * 0.3, t + 0.013)
        gg.gain.setTargetAtTime(0, t + 0.013, 0.012)
        o.connect(gg).connect(v.out)
        o.start(t + 0.01)
        o.stop(t + 0.12)
      }
      return
    case "Lip":
      v.burst(t, { type: "bandpass", f: 4000, q: 1.5, gain: level * 0.35, decay: 0.006 })
      v.modes(t, [[1480, level * 0.25, 0.05], [2710, level * 0.16, 0.035]])
      return
    case "Holed":
      // Into the cup: a short rattle against the liner, then the bottom.
      for (const [dt, k] of [[0, 1], [0.048, 0.7], [0.085, 0.45]] as const) {
        v.burst(t + dt, { type: "bandpass", f: 3200, q: 2, gain: level * 0.4 * k, decay: 0.012 })
        v.modes(t + dt, [[820, level * 0.14 * k, 0.04]])
      }
      v.thump(t + 0.11, 230, 150, level * 0.35, 0.08)
      return
    default:
      return
  }
}

/** The swing through the ball: a noise band, louder and higher with club speed. */
function whooshRecipe(v: Voice, t: number, clubMph: number, level: number) {
  const s = clamp(clubMph / 110, 0.05, 1.3)
  v.burst(t, { type: "bandpass", f: 450 + 900 * s, f1: 220 + 300 * s, q: 1.3, gain: level * 0.3 * s * s, attack: 0.02, decay: 0.28 })
}

/** Applause from `clappers` people for `dur` seconds, rendered into a stereo buffer. */
function applauseBuffer(ctx: BaseAudioContext, clappers: number, dur: number, rand: () => number) {
  const sr = ctx.sampleRate
  const len = Math.ceil(dur * sr)
  const buf = ctx.createBuffer(2, len, sr)
  const L = buf.getChannelData(0)
  const R = buf.getChannelData(1)
  const ring = Math.floor(0.02 * sr)
  const hit = Math.floor(0.0025 * sr)
  for (let k = 0; k < clappers; k++) {
    const pan = rand()
    const gl = Math.cos((pan * Math.PI) / 2)
    const gr = Math.sin((pan * Math.PI) / 2)
    const rate = 3.6 + rand() * 2.2
    const f = 900 + rand() * 1500
    const amp = (0.4 + rand() * 0.6) * (0.3 + 0.7 * rand())
    const r = Math.exp((-2 * Math.PI * (f / 6)) / sr)
    const c1 = 2 * r * Math.cos((2 * Math.PI * f) / sr)
    const c2 = -r * r
    const stop = dur * (0.5 + rand() * 0.45)
    let tc = 0.12 + rand() * 0.45
    while (tc < stop) {
      const a = amp * (1 - (0.6 * tc) / stop)
      const n0 = Math.floor(tc * sr)
      const n = Math.min(len - n0, ring)
      let y1 = 0
      let y2 = 0
      for (let i = 0; i < n; i++) {
        const x = i < hit ? (rand() * 2 - 1) * a : 0
        const y = x + c1 * y1 + c2 * y2
        y2 = y1
        y1 = y
        L[n0 + i] += y * gl
        R[n0 + i] += y * gr
      }
      tc += (1 / rate) * (0.85 + rand() * 0.3)
    }
  }
  let peak = 1e-9
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]))
  const k = 0.9 / peak
  for (let i = 0; i < len; i++) {
    L[i] *= k
    R[i] *= k
  }
  return buf
}

function noiseBuffer(ctx: BaseAudioContext, rand: () => number) {
  const b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 2), ctx.sampleRate)
  const d = b.getChannelData(0)
  for (let i = 0; i < d.length; i++) d[i] = rand() * 2 - 1
  return b
}

function mulberry(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type SoundLog = { at: number; kind: string; detail: string; gain: number }

export class Sound {
  private ctx: AudioContext | null = null
  private bus: GainNode | null = null
  private noise: AudioBuffer | null = null
  private wind: { gain: GainNode; filter: BiquadFilterNode } | null = null
  private readonly rand = mulberry(0x5eed)
  private readonly onGesture = () => this.unlock()
  level: Level = "full"
  /** People watching this round (0 in free play and the weekly medal). */
  gallery = 0
  /** The last few sounds, for verification (window.__magnus.game.sound.log). */
  readonly log: SoundLog[] = []

  constructor() {
    try {
      const v = localStorage.getItem(KEY)
      if (v === "off" || v === "low" || v === "full") this.level = v
    } catch {}
    for (const e of ["pointerdown", "pointerup", "keydown", "touchend"]) window.addEventListener(e, this.onGesture, { capture: true })
  }

  get running() {
    return this.ctx?.state === "running"
  }

  setLevel(l: Level) {
    this.level = l
    try {
      localStorage.setItem(KEY, l)
    } catch {}
    if (this.bus && this.ctx) this.bus.gain.setTargetAtTime(LEVEL_GAIN[l], this.ctx.currentTime, 0.05)
    if (l === "off") void this.ctx?.suspend()
    else this.unlock()
  }

  /** Called from the first gesture (and from the menu): make or resume the context. */
  unlock() {
    if (this.level === "off") return
    if (!this.ctx) {
      try {
        const ctx = new AudioContext({ latencyHint: "interactive" })
        const comp = ctx.createDynamicsCompressor()
        comp.threshold.value = -10
        comp.ratio.value = 4
        const bus = ctx.createGain()
        bus.gain.value = LEVEL_GAIN[this.level]
        bus.connect(comp).connect(ctx.destination)
        this.ctx = ctx
        this.bus = bus
        this.noise = noiseBuffer(ctx, this.rand)
        this.startWind()
      } catch {
        return
      }
    }
    if (this.ctx.state === "suspended") void this.ctx.resume()
  }

  private voice(pan: number) {
    const c = this.ctx
    if (!c || !this.bus || !this.noise || c.state !== "running" || this.level === "off") return null
    const p = c.createStereoPanner()
    p.pan.value = clamp(pan, -1, 1)
    p.connect(this.bus)
    return new Voice(c, p, this.noise, this.rand)
  }

  private note(kind: string, detail: string, gain: number) {
    this.log.push({ at: performance.now(), kind, detail, gain })
    if (this.log.length > 40) this.log.shift()
  }

  strike(s: Strike) {
    const v = this.voice(-0.1)
    this.note("strike", describe(s), v ? 1 : 0)
    if (!v) return
    const t = v.ctx.currentTime + 0.002
    whooshRecipe(v, t, s.clubMph, 0.6)
    strikeRecipe(v, t, s, 1)
  }

  whoosh(clubMph: number) {
    const v = this.voice(-0.1)
    this.note("whoosh", `${Math.round(clubMph)} mph`, v ? 1 : 0)
    if (!v) return
    whooshRecipe(v, v.ctx.currentTime + 0.002, clubMph, 1)
  }

  /** The ball doing something `dist` metres from the camera, `pan` to its side (-1 to 1). */
  event(kind: EventKind, surface: Surface, speed: number, dist: number, pan: number) {
    if (kind === "Launch" || kind === "Roll" || kind === "Rest" || kind === "SpinBack" || kind === "OutOfBounds") return
    const near = clamp(14 / Math.max(14, dist), 0.1, 1)
    const v = this.voice(pan * 0.7)
    this.note("ball", `${kind} ${surface} ${speed.toFixed(1)} m/s at ${Math.round(dist)} m`, v ? near : 0)
    if (!v) return
    eventRecipe(v, v.ctx.currentTime + 0.002, kind, surface, speed, near)
  }

  /** The gallery reacts (0 to 1); silent when nobody is watching. */
  applaud(strength: number) {
    if (this.gallery <= 0) return
    const people = Math.round(Math.min(160, this.gallery) * (0.3 + 0.7 * clamp(strength, 0, 1)))
    const v = this.voice(0)
    this.note("applause", `${people} of ${this.gallery}`, v ? strength : 0)
    if (!v || people < 1) return
    const c = v.ctx
    const dur = 1.4 + 2.2 * clamp(strength, 0, 1)
    const src = c.createBufferSource()
    src.buffer = applauseBuffer(c, people, dur, this.rand)
    const g = c.createGain()
    // A bigger gallery is louder, but by its log, and from further away.
    g.gain.value = clamp(0.12 + 0.08 * Math.log10(this.gallery), 0.1, 0.42)
    src.connect(g).connect(v.out)
    src.start(c.currentTime + 0.25)
  }

  private startWind() {
    const c = this.ctx
    if (!c || !this.bus || !this.noise) return
    const src = c.createBufferSource()
    src.buffer = this.noise
    src.loop = true
    const filter = c.createBiquadFilter()
    filter.type = "lowpass"
    filter.frequency.value = 300
    filter.Q.value = 0.4
    const gain = c.createGain()
    gain.gain.value = 0
    src.connect(filter).connect(gain).connect(this.bus)
    src.start()
    this.wind = { gain, filter }
  }

  /** Wind at head height, m/s (called every frame; the bed follows it smoothly). */
  setWind(speed: number) {
    const w = this.wind
    const c = this.ctx
    if (!w || !c || c.state !== "running") return
    const s = clamp(speed, 0, 20)
    w.gain.gain.setTargetAtTime(0.02 * Math.pow(s / 10, 1.4), c.currentTime, 0.8)
    w.filter.frequency.setTargetAtTime(220 + 30 * s, c.currentTime, 0.8)
  }

  /** Render one strike offline and measure it (for verification; needs no gesture). */
  async render(s: Strike, wav = false): Promise<Features & { wav?: string }> {
    const sr = 48000
    const ctx = new OfflineAudioContext(1, Math.floor(sr * 0.7), sr)
    const rand = mulberry(7)
    const v = new Voice(ctx, ctx.destination, noiseBuffer(ctx, rand), rand)
    strikeRecipe(v, 0.01, s, 1)
    const buf = await ctx.startRendering()
    const d = buf.getChannelData(0)
    return { ...features(d, sr), ...(wav ? { wav: toWav(d, sr) } : {}) }
  }

  dispose() {
    for (const e of ["pointerdown", "pointerup", "keydown", "touchend"]) window.removeEventListener(e, this.onGesture, { capture: true })
    void this.ctx?.close()
    this.ctx = null
  }
}

export function describe(s: Strike) {
  const where = Math.abs(s.toe) > 0.012 ? (s.toe > 0 ? "toe" : "heel") : Math.abs(s.high) > 0.01 ? (s.high > 0 ? "high" : "low") : "centre"
  const contact = s.thin ? "thin" : s.fatM > 0.004 ? "fat" : "clean"
  return `${s.club} ${contact} ${where} ${Math.round(s.ballMph)} mph from ${s.lie}`
}

/** Peak, RMS, spectral centroid (first 85 ms), ring time to -40 dB, share of energy under 400 Hz. */
function features(d: Float32Array, sr: number): Features {
  let peak = 0
  let sum = 0
  for (const x of d) {
    peak = Math.max(peak, Math.abs(x))
    sum += x * x
  }
  const rms = Math.sqrt(sum / d.length)
  // Ring: the last 5 ms window still within 40 dB of the peak.
  const win = Math.floor(0.005 * sr)
  let last = 0
  for (let i = 0; i + win <= d.length; i += win) {
    let m = 0
    for (let j = i; j < i + win; j++) m = Math.max(m, Math.abs(d[j]))
    if (m > peak * 0.01) last = i + win
  }
  const N = 4096
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  const start = Math.floor(0.008 * sr)
  for (let i = 0; i < N; i++) re[i] = (d[start + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)))
  fft(re, im)
  let num = 0
  let den = 0
  let low = 0
  for (let k = 1; k < N / 2; k++) {
    const p = re[k] * re[k] + im[k] * im[k]
    const f = (k * sr) / N
    num += f * p
    den += p
    if (f < 400) low += p
  }
  return { peak, rms, centroidHz: den > 0 ? num / den : 0, ringMs: (last / sr) * 1000, lowShare: den > 0 ? low / den : 0 }
}

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len
    for (let i = 0; i < n; i += len) {
      for (let j = 0; j < len / 2; j++) {
        const wr = Math.cos(a * j)
        const wi = Math.sin(a * j)
        const xr = re[i + j + len / 2] * wr - im[i + j + len / 2] * wi
        const xi = re[i + j + len / 2] * wi + im[i + j + len / 2] * wr
        re[i + j + len / 2] = re[i + j] - xr
        im[i + j + len / 2] = im[i + j] - xi
        re[i + j] += xr
        im[i + j] += xi
      }
    }
  }
}

function toWav(d: Float32Array, sr: number) {
  const b = new ArrayBuffer(44 + d.length * 2)
  const v = new DataView(b)
  const s = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  s(0, "RIFF")
  v.setUint32(4, 36 + d.length * 2, true)
  s(8, "WAVE")
  s(12, "fmt ")
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, sr, true)
  v.setUint32(28, sr * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  s(36, "data")
  v.setUint32(40, d.length * 2, true)
  for (let i = 0; i < d.length; i++) v.setInt16(44 + i * 2, clamp(d[i], -1, 1) * 32767, true)
  let bin = ""
  const u = new Uint8Array(b)
  for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(bin)
}
