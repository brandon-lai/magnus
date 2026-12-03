// Free-play conditions. Each course plays on its championship date (the sun is where it
// really is that day); the player picks the tee time. Weather and wind come from a seed, so a
// round can be replayed exactly.

import type { Conditions, CourseSpec, Player } from "./types"

/** When each style's championship is held: high summer on the links, early summer on the
 *  heath, and the desert's playable season in February. */
export const CHAMPIONSHIP_DATE: Record<CourseSpec["style"], [number, number, number]> = {
  links: [2026, 7, 18],
  heathland: [2026, 6, 12],
  desert: [2026, 2, 20],
}

const CLIMATE: Record<CourseSpec["style"], { temp: number; humidity: number; wind: number; gust: number }> = {
  links: { temp: 17, humidity: 0.78, wind: 6.5, gust: 0.32 },
  heathland: { temp: 21, humidity: 0.6, wind: 3.4, gust: 0.25 },
  desert: { temp: 23, humidity: 0.22, wind: 4.2, gust: 0.3 },
}

/** The golfer free play and the weekly event use: the sim's EVENT_PLAYER (105 mph driver,
 *  fitted clubs). Your hands do the rest. */
export const FREE_PLAYER: Player = { body: { driver_mph: 105, composure: 1 }, kit: { fit: 1 }, left_handed: false }

/** A small seeded generator for client-side choices (never used inside the sim). */
export function mulberry(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function freePlayConditions(course: CourseSpec, seed: number, day = 0): Conditions {
  const r = mulberry(seed)
  const c = CLIMATE[course.style]
  const speed = c.wind * (0.55 + 0.9 * r())
  return {
    weather: { temp_c: Math.round((c.temp + (r() - 0.5) * 6) * 10) / 10, altitude_m: course.altitude_m, humidity: c.humidity },
    wind: { speed10: Math.round(speed * 10) / 10, toward: Math.round(r() * 2 * Math.PI * 1000) / 1000, gustiness: c.gust, seed: seed >>> 0 },
    firm: course.firmness,
    stimp: course.stimp_ft,
    day,
  }
}
