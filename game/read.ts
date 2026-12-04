// Walking the line: what a golfer's feet tell him between the ball and the hole. The rise in
// inches, the side slope in percent and where it is strongest, read off the heights the ball
// rolls on. It is the player's own read, not the caddie's, so it shows at every difficulty.

import type { P2 } from "./types"

export type LineRead = {
  /** The hole's height above the ball, inches (+ uphill). */
  rise_in: number
  /** The average side slope across the line, % (+ falls left to right). */
  cross_pct: number
  /** Where the side slope is strongest, when one part of the putt holds most of it. */
  steepest: "early" | "middle" | "late" | null
  /** The side slope turns over along the way. */
  double: boolean
  words: string[]
}

const INCH = 0.0254
/** Side slope under this, %, is too little for feet to feel for sure... */
const FLAT = 0.4
/** ...though over this the eye still leans one way. A 0.3% tilt still moves a 20-footer about
 * three inches, so "straight" would be a wrong read. */
const HINT = 0.15

export function walkTheLine(heightAt: (x: number, z: number) => number, ball: P2, hole: P2): LineRead {
  const dx = hole[0] - ball[0]
  const dz = hole[1] - ball[1]
  const d = Math.hypot(dx, dz)
  const ux = d > 1e-6 ? dx / d : 1
  const uz = d > 1e-6 ? dz / d : 0
  // The right of the line, looking from the ball to the hole.
  const rx = -uz
  const rz = ux
  const n = Math.max(6, Math.ceil(d / 0.5))
  const cross: number[] = []
  for (let i = 0; i < n; i++) {
    const t = ((i + 0.5) / n) * d
    const x = ball[0] + ux * t
    const z = ball[1] + uz * t
    // Left side minus right side over a metre: + when the ground falls toward the right.
    cross.push(heightAt(x - rx * 0.5, z - rz * 0.5) - heightAt(x + rx * 0.5, z + rz * 0.5))
  }
  const mean = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0)
  const crossPct = mean(cross) * 100
  const half = Math.floor(n / 2)
  const a = mean(cross.slice(0, half)) * 100
  const b = mean(cross.slice(half)) * 100
  const double = Math.sign(a) !== Math.sign(b) && Math.abs(a) >= FLAT && Math.abs(b) >= FLAT
  const third = (k: number) => cross.slice(Math.floor((k * n) / 3), Math.floor(((k + 1) * n) / 3)).reduce((s, v) => s + Math.abs(v), 0)
  const thirds = [third(0), third(1), third(2)]
  const total = thirds[0] + thirds[1] + thirds[2]
  const top = thirds.indexOf(Math.max(...thirds))
  const steepest = total > 0 && thirds[top] / total > 0.45 ? (["early", "middle", "late"] as const)[top] : null
  const riseIn = (heightAt(hole[0], hole[1]) - heightAt(ball[0], ball[1])) / INCH

  const words: string[] = []
  const r = Math.round(Math.abs(riseIn))
  words.push(r < 1 ? "Level" : `${riseIn > 0 ? "Uphill" : "Downhill"} ${r} ${r === 1 ? "inch" : "inches"}`)
  const dir = (v: number) => (v > 0 ? "left to right" : "right to left")
  if (double) words.push(`Falls ${dir(a)}, then ${dir(b)}`)
  else if (Math.abs(crossPct) < HINT) words.push("No side slope to speak of")
  else if (Math.abs(crossPct) < FLAT) words.push(`Close to flat across; if anything, it falls ${dir(crossPct)}`)
  else {
    const where = steepest === "early" ? ", most of it early" : steepest === "late" ? ", most of it near the hole" : steepest === "middle" ? ", most of it halfway" : ""
    words.push(`Falls ${dir(crossPct)} about ${Math.abs(crossPct).toFixed(1)}%${where}`)
  }
  return { rise_in: riseIn, cross_pct: crossPct, steepest, double, words }
}
