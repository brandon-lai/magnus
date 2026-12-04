// Swing capture. The hands are the input: pull back (down the screen, or the stick) to take
// the club back, push through to swing. Samples go to the sim exactly as captured, in pad
// units ([t ms, x, y, lt, rt], y down = club back, 1.0 = a full backswing); the sim reads
// speed, path and tempo from them. There is no meter. Keyboard is a hold-and-release timing
// input for players who cannot drag; the sim knows it and it never counts in ranked play.

import type { Device, Sample, Trace } from "../types"

/** Sent this long after the club passes impact (the sim reads the strike from that window). */
export const READ_AFTER_MS: Record<Device, number> = { Mouse: 15, Touch: 15, Gamepad: 30, Keyboard: 15 }

export function padUnit(w: number, h: number) {
  return Math.min(300, Math.max(160, 0.3 * Math.min(w, h)))
}

export type SwingDone = {
  trace: Trace
  /** performance.now() time of the sample that crossed impact (for the latency budget). */
  impactAt: number
  /** performance.now() when the handler saw that sample (impactAt to here is browser queueing). */
  impactSeenAt: number
  /** When the trace was handed to the sim. */
  sentAt: number
}

type Live = (s: Sample[], device: Device) => void

class Tracker {
  samples: Sample[] = []
  t0 = 0
  top = 0
  topped = false
  impactAt = -1
  impactSeenAt = -1
  impactT = -1
  /** Where the stroke crossed the start line, interpolated as the sim reads it (tracker ms). */
  crossT = -1
  constructor(readonly device: Device) {}
  push(t: number, x: number, y: number, lt = 0, rt = 0): "more" | "send" {
    if (!this.samples.length) this.t0 = t
    const tt = t - this.t0
    const last = this.samples[this.samples.length - 1]
    if (last && tt <= last[0]) return "more"
    this.samples.push([tt, x, y, lt, rt])
    if (y > this.top) this.top = y
    if (!this.topped && this.top > 0.12 && y < this.top - 0.06) this.topped = true
    if (this.topped && this.impactT < 0 && y <= 0) {
      this.impactT = tt
      this.impactAt = t
      this.impactSeenAt = performance.now()
      const a = this.samples[this.samples.length - 2]
      const f = a && a[2] - y > 0 ? a[2] / (a[2] - y) : 1
      this.crossT = a ? a[0] + (tt - a[0]) * f : tt
    }
    if (this.impactT >= 0 && tt >= this.impactT + READ_AFTER_MS[this.device]) return "send"
    if (tt > 6000) return "send"
    return "more"
  }
}

export class SwingInput {
  enabled = false
  /** Set while something covers the course (the yardage book): no stroke may start. */
  held = false
  private tr: Tracker | null = null
  private origin = { x: 0, y: 0 }
  private unit = 200
  private pointerId = -1
  private timer = 0
  private raf = 0
  private padIdx = -1
  private keyDown = 0
  private keyTimer = 0

  constructor(
    private readonly el: HTMLElement,
    private readonly onDone: (d: SwingDone) => void,
    private readonly onLive: Live,
    private readonly onStart: (device: Device) => void,
  ) {
    el.addEventListener("pointerdown", this.down)
    el.addEventListener("pointermove", this.move)
    el.addEventListener("pointerup", this.up)
    el.addEventListener("pointercancel", this.cancel)
    window.addEventListener("keydown", this.kdown)
    window.addEventListener("keyup", this.kup)
    this.raf = requestAnimationFrame(this.poll)
  }

  dispose() {
    this.el.removeEventListener("pointerdown", this.down)
    this.el.removeEventListener("pointermove", this.move)
    this.el.removeEventListener("pointerup", this.up)
    this.el.removeEventListener("pointercancel", this.cancel)
    window.removeEventListener("keydown", this.kdown)
    window.removeEventListener("keyup", this.kup)
    cancelAnimationFrame(this.raf)
    clearTimeout(this.timer)
    clearInterval(this.keyTimer)
  }

  get active() {
    return !!this.tr
  }

  private finish() {
    const tr = this.tr
    if (!tr) return
    this.tr = null
    clearTimeout(this.timer)
    this.pointerId = -1
    this.onDone({ trace: { device: tr.device, samples: tr.samples }, impactAt: tr.impactAt, impactSeenAt: tr.impactSeenAt, sentAt: performance.now() })
  }

  private feed(tr: Tracker, t: number, x: number, y: number, lt = 0, rt = 0) {
    const r = tr.push(t, x, y, lt, rt)
    this.onLive(tr.samples, tr.device)
    if (r === "send") this.finish()
    else if (tr.impactT >= 0 && !this.timer) {
      if (tr.device === "Gamepad") {
        // A pad can be read at any moment, so read it once more just after the window the
        // sim reads closes (30 ms past the crossing) instead of waiting up to a frame for the
        // next poll. The sim ignores samples past that window, so the reading is unchanged.
        const due = tr.t0 + tr.crossT + READ_AFTER_MS.Gamepad + 1
        this.timer = window.setTimeout(() => {
          this.readPad()
          this.finish()
        }, Math.max(0, due - performance.now()))
      } else {
        // If the pointer stops arriving after impact, send on time anyway.
        this.timer = window.setTimeout(() => this.finish(), READ_AFTER_MS[tr.device] + 4)
      }
    }
  }

  // --- mouse, pen and touch ---------------------------------------------------------------

  private down = (e: PointerEvent) => {
    if (!this.enabled || this.held || this.tr || e.button > 0) return
    e.preventDefault()
    this.pointerId = e.pointerId
    try {
      this.el.setPointerCapture(e.pointerId)
    } catch {
      /* the pointer may already be gone */
    }
    const device: Device = e.pointerType === "touch" ? "Touch" : "Mouse"
    this.unit = padUnit(window.innerWidth, window.innerHeight)
    this.origin = { x: e.clientX, y: e.clientY }
    this.tr = new Tracker(device)
    this.timer = 0
    this.onStart(device)
    this.feed(this.tr, e.timeStamp, 0, 0)
  }

  private move = (e: PointerEvent) => {
    const tr = this.tr
    if (!tr || e.pointerId !== this.pointerId || tr.device === "Gamepad" || tr.device === "Keyboard") return
    const list = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : []
    const evs = list.length ? list : [e]
    for (const c of evs) {
      if (!this.tr) break
      this.feed(tr, c.timeStamp, (c.clientX - this.origin.x) / this.unit, (c.clientY - this.origin.y) / this.unit)
    }
  }

  private up = (e: PointerEvent) => {
    const tr = this.tr
    if (!tr || e.pointerId !== this.pointerId) return
    this.feed(tr, e.timeStamp, (e.clientX - this.origin.x) / this.unit, (e.clientY - this.origin.y) / this.unit)
    this.finish()
  }

  private cancel = (e: PointerEvent) => {
    if (this.tr && e.pointerId === this.pointerId) {
      this.tr = null
      clearTimeout(this.timer)
      this.onLive([], "Mouse")
    }
  }

  // --- gamepad: left stick swings, triggers turn the face ---------------------------------

  private poll = () => {
    this.raf = requestAnimationFrame(this.poll)
    if (this.enabled && (!this.held || this.tr)) this.readPad()
  }

  /** Read the pad once: start a swing when the stick is pulled back, or add a sample to one. */
  private readPad() {
    const pads = typeof navigator.getGamepads === "function" ? navigator.getGamepads() : []
    let pad: Gamepad | null = null
    for (const p of pads) if (p && p.connected) pad = pad ?? p
    if (!pad) return
    const x = pad.axes[0] ?? 0
    const y = pad.axes[1] ?? 0
    const lt = pad.buttons[6]?.value ?? 0
    const rt = pad.buttons[7]?.value ?? 0
    const now = performance.now()
    if (!this.tr) {
      if (y > 0.18) {
        this.padIdx = pad.index
        this.tr = new Tracker("Gamepad")
        this.timer = 0
        this.onStart("Gamepad")
        this.feed(this.tr, now - 16, 0, 0, lt, rt)
        this.feed(this.tr, now, x, y, lt, rt)
      }
      return
    }
    if (this.tr.device === "Gamepad" && pad.index === this.padIdx) this.feed(this.tr, now, x, y, lt, rt)
  }

  // --- keyboard: hold Space to take it back, release to swing -----------------------------

  private kdown = (e: KeyboardEvent) => {
    if (!this.enabled || this.held || e.code !== "Space" || e.repeat) return
    const t = e.target as HTMLElement | null
    if (t && (t.closest("input, textarea, select, button, [role='slider'], [role='menuitem']") || t.isContentEditable)) return
    if (this.tr) return
    e.preventDefault()
    this.keyDown = performance.now()
    this.tr = new Tracker("Keyboard")
    this.onStart("Keyboard")
    this.feed(this.tr, this.keyDown, 0, 0)
    // Backswing at a steady pace: a full turn takes 0.9 s; holding longer adds nothing.
    this.keyTimer = window.setInterval(() => {
      if (!this.tr || this.tr.device !== "Keyboard") return
      const now = performance.now()
      const y = Math.min(1, (now - this.keyDown) / 900)
      this.tr.push(now, 0, y)
      this.onLive(this.tr.samples, "Keyboard")
    }, 8)
  }

  private kup = (e: KeyboardEvent) => {
    if (e.code !== "Space" || !this.tr || this.tr.device !== "Keyboard") return
    e.preventDefault()
    clearInterval(this.keyTimer)
    const tr = this.tr
    const now = performance.now()
    const top = Math.max(0.05, Math.min(1, (now - this.keyDown) / 900))
    tr.push(now, 0, top)
    // The downswing at a 3:1 tempo, straight through, a little past impact.
    const down = Math.max(80, (now - this.keyDown) / 3)
    const steps = Math.ceil(down / 8) + 4
    for (let i = 1; i <= steps; i++) {
      const tt = now + i * 8
      const y = top - (top + 0.35) * Math.min(1.2, (i * 8) / down)
      if (tr.push(tt, 0, y) === "send") break
    }
    this.onLive(tr.samples, "Keyboard")
    this.finish()
  }
}
