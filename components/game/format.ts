import type { Card } from "@/game/types"
import { M_TO_YD, MS_TO_MPH } from "@/game/types"

export const yd = (m: number) => Math.round(m * M_TO_YD)
export const ft = (m: number) => Math.round(m * 3.28084)
export const mph = (ms: number) => Math.round(ms * MS_TO_MPH)
const MINUS = "\u2212"

/** A signed number with a real minus sign. */
export function signed(v: number, digits = 1) {
  const r = Number(v.toFixed(digits))
  if (r === 0) return (0).toFixed(digits)
  return `${r > 0 ? "+" : MINUS}${Math.abs(r).toFixed(digits)}`
}

/** Right/left for a lateral angle or distance (+ is right). */
export function rl(v: number, digits = 1, unit = "°") {
  const r = Number(v.toFixed(digits))
  if (r === 0) return `${(0).toFixed(digits)}${unit}`
  return `${Math.abs(r).toFixed(digits)}${unit} ${r > 0 ? "R" : "L"}`
}

const POINTS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"]

/** Where a wind blowing toward `toward` (world radians, x east, z south) comes from. */
export function windFrom(toward: number) {
  const bearingToward = (Math.atan2(Math.cos(toward), -Math.sin(toward)) * 180) / Math.PI
  const from = (bearingToward + 180 + 360) % 360
  return POINTS[Math.round(from / 45) % 8]
}

export function toPar(card: Card | null) {
  let n = 0
  if (card) card.scores.forEach((s, i) => (n += s - card.pars[i]))
  return n
}

export function parText(n: number) {
  return n === 0 ? "E" : n > 0 ? `+${n}` : `${MINUS}${-n}`
}

/** A scorecard mark: circle under par, square over (DESIGN.md, Shapes). */
export function markOf(score: number, par: number): "eagle" | "birdie" | "par" | "bogey" | "double" {
  const d = score - par
  if (d <= -2) return "eagle"
  if (d === -1) return "birdie"
  if (d === 0) return "par"
  if (d === 1) return "bogey"
  return "double"
}

export function scoreName(strokes: number, par: number) {
  if (strokes === 1) return "Hole in one"
  const d = strokes - par
  return ({ [-3]: "Albatross", [-2]: "Eagle", [-1]: "Birdie", 0: "Par", 1: "Bogey", 2: "Double bogey", 3: "Triple bogey" } as Record<number, string>)[d] ?? `${d} over`
}
