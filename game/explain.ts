// What the shot did and why, in a caddie's words. The bar (PRD): a golfer can name the cause
// of every miss: path, face, tempo, strike, lie or wind. Every number here comes from the
// sim's own breakdown of the delivery, so the words can't disagree with the physics.

import type { CaddieRead, Prepared, ShotFinish } from "./types"
import { M_TO_YD, MS_TO_MPH } from "./types"

const a1 = (v: number) => Math.abs(v).toFixed(1)
const yd = (m: number) => Math.round(m * M_TO_YD)

function largest<T extends string>(parts: Record<T, number>): [T, number] {
  let best: [T, number] | null = null
  for (const k of Object.keys(parts) as T[]) {
    if (!best || Math.abs(parts[k]) > Math.abs(best[1])) best = [k, parts[k]]
  }
  return best!
}

/** The ball's shape for the player's hand: start line plus curve. */
export function shapeOf(p: Prepared, f: ShotFinish, leftHanded: boolean): string {
  const l = p.launch
  if (!l) return ""
  const s = leftHanded ? -1 : 1
  const start = l.direction_deg * s
  const curve = f.result.flight.curve_m * s
  const c = Math.abs(curve)
  const startWord = Math.abs(start) < 1.5 ? "" : start > 0 ? "push" : "pull"
  let curveWord = ""
  if (c >= 3) curveWord = curve > 0 ? (c > 14 ? "slice" : "fade") : c > 14 ? "hook" : "draw"
  if (!startWord && !curveWord) return "straight"
  if (startWord && curveWord) return `${startWord}-${curveWord}`
  return startWord || curveWord
}

/**
 * The wind's sideways push on the flight, m (+ right), or null when it can't be told
 * apart: no landing, or a tree changed the flight before it (the sim's `drift_m` then
 * holds the deflection too).
 */
export function windPush(f: ShotFinish): number | null {
  const fl = f.result.flight
  if (!fl.landed) return null
  for (const e of f.result.events) {
    if (e.kind === "Tree") return null
    if (e.kind === "Land" || e.kind === "Water") break
  }
  return fl.drift_m
}

export function explain(p: Prepared, f: ShotFinish, caddie: CaddieRead | null, leftHanded: boolean): string[] {
  const out: string[] = []
  const d = p.delivered
  const l = p.launch
  if (!d || !l) return out
  const del = d.delivery
  const parts = d.parts
  const club = del.club

  if (club === "Putter") {
    const toPath = l.face_to_path_deg
    const line = Math.abs(del.face_deg) < 0.5 ? "on your line" : `${a1(del.face_deg)}° ${del.face_deg > 0 ? "right" : "left"} of your line`
    out.push(`Started ${line}; the face did that, not the path.`)
    if (Math.abs(toPath) > 1.5 && Math.abs(parts.face_tempo) > 0.4)
      out.push(`Tempo ${p.analysis.tempo.toFixed(1)}:1 against 2:1 turned the face ${a1(parts.face_tempo)}°.`)
    const toe = del.strike_toe * 1000
    if (Math.abs(toe) > 8) out.push(`Struck ${Math.round(Math.abs(toe))} mm off the sweet spot toward the ${toe > 0 ? "toe" : "heel"}: it came off soft.`)
    return out
  }

  // Strike first: it decides ball speed before anything else.
  if (parts.fat_m > 0.012) out.push(`Fat: the club hit the ground ${Math.round(parts.fat_m * 100)} cm behind the ball.`)
  else if (parts.thin) out.push("Thin: the leading edge caught the ball’s equator, so it came out low and hot.")
  const toe = del.strike_toe * 1000
  const high = del.strike_high * 1000
  if (Math.abs(toe) > 10 || Math.abs(high) > 10) {
    const where = [Math.abs(toe) > 10 ? (toe > 0 ? "toe" : "heel") : "", Math.abs(high) > 10 ? (high > 0 ? "high" : "low") : ""]
      .filter(Boolean)
      .join(", ")
    const gear = (club === "Driver" || club === "Wood3" || club === "Wood5") && Math.abs(toe) > 10
      ? `, and gear effect pulled the spin axis ${toe > 0 ? "toward a draw" : "toward a fade"}`
      : ""
    out.push(`Off the ${where} (${Math.round(Math.hypot(toe, high))} mm out): smash ${l.smash.toFixed(2)}${gear}.`)
  }

  // Path and face: the D-plane, in the order a coach would say it.
  const s = leftHanded ? -1 : 1
  const path = del.path_deg * s
  const ftp = l.face_to_path_deg * s
  const pathWord = Math.abs(path) < 1 ? "square" : path > 0 ? "in-to-out" : "out-to-in"
  const faceWord = Math.abs(ftp) < 0.8 ? "square to it" : `${a1(ftp)}° ${ftp > 0 ? "open" : "closed"} to it`
  const pathCause = largest({
    "your stroke": parts.path_stroke,
    "your body line": parts.path_body,
    "your stance": parts.path_stance,
    "the slope": parts.path_slope,
  })
  const faceCause = largest({
    "your face aim": parts.face_aim,
    "your tempo": parts.face_tempo,
    "the triggers": parts.face_triggers,
    "the lie": parts.face_lie,
    "the slope": parts.face_slope,
  })
  let line = `Path ${Math.abs(path) < 1 ? "square" : `${a1(path)}° ${pathWord}`}${Math.abs(path) >= 1 ? ` (mostly ${pathCause[0]})` : ""}, face ${faceWord}`
  if (Math.abs(ftp) >= 0.8 && Math.abs(faceCause[1]) > 0.5) line += ` (mostly ${faceCause[0]})`
  out.push(line + ".")

  // Tempo, when it moved the face.
  const ideal = 3
  if (Math.abs(parts.face_tempo) > 0.6) {
    const quick = p.analysis.tempo < ideal
    out.push(
      `Tempo ${p.analysis.tempo.toFixed(1)}:1 (${quick ? "quick from the top" : "slow from the top"}) turned the face ${a1(parts.face_tempo)}° ${parts.face_tempo * s > 0 ? "open" : "closed"}.`,
    )
  }
  if (Math.abs(parts.pressure_tempo) > 0.04) out.push("Nerves pushed your tempo off its usual rhythm.")

  // The lie and the ground.
  if (parts.ground_keep < 0.97) {
    const lie = f.result.lie
    const what = lie.startsWith("Bunker") || lie === "FriedEgg" ? "The sand" : lie === "PineStraw" ? "The straw" : "The grass"
    out.push(`${what} took ${Math.round((1 - parts.ground_keep) * 100)}% of the club speed before impact.`)
  }
  if (d.contact.mu < 0.3) out.push(`Grass between the face and the ball cut the spin to ${Math.round(l.spin_rpm)} rpm: a flyer.`)

  // Wind, from the caddie's read of this spot and what it did to this ball.
  const push = windPush(f)
  const moved = push !== null && Math.abs(push) >= 1.8 ? `moved the ball ${yd(Math.abs(push))} yd ${push > 0 ? "right" : "left"}` : ""
  if (caddie && Math.abs(caddie.wind_ms) > 3) {
    const head = caddie.head_ms
    const cross = caddie.cross_ms
    const into = head > 1 ? "into you" : head < -1 ? "helping" : ""
    const from = Math.abs(cross) > 1 ? `off the ${cross > 0 ? "left" : "right"}` : ""
    out.push(`Wind ${Math.round(Math.abs(caddie.wind_ms) * MS_TO_MPH)} mph ${[into, from].filter(Boolean).join(" and ")}.${moved ? ` It ${moved}.` : ""}`)
  } else if (moved) out.push(`The wind ${moved}.`)

  const fl = f.result.flight
  if (fl.landed && fl.roll_m < -1.5) out.push(`It spun back ${yd(-fl.roll_m)} yd.`)
  return out
}
