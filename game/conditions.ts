// Conditions for a round. Free play uses each course's championship date (the sun is where it
// really is that day) and lets the player pick the tee time. A career event's rounds move
// through the week: Thursday's pin sheet to Sunday's, greens firming and quickening, and wind
// that depends on your tee time. Weather and wind come from a seed, so a round replays exactly.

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

/** Free play's first tee time: late light, finished before dusk (the desert's winter day is short). */
export const FREE_TEE_TIME: Record<CourseSpec["style"], number> = {
  links: 16 + 20 / 60,
  heathland: 16 + 20 / 60,
  desert: 14,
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

/** How the wind builds through a day, relative to its daily mean: a morning lull, then the
 *  afternoon sea or valley breeze peaking near 15:00 and easing by evening. Early groups get
 *  calm air and late groups get wind, which is what makes a tee time matter. */
export const diurnal = (h: number) => 0.6 + 0.65 * Math.exp(-(((h - 15) / 3.5) ** 2))

/** A tournament round: that day's weather from the event's seed, that day's pin sheet (round
 *  one plays Thursday's), greens a little firmer and quicker each day, and the wind of your
 *  tee time. */
export function eventConditions(course: CourseSpec, eventSeed: number, round: number, teeTime: number): Conditions {
  const day = Math.min(3, Math.max(0, round - 1))
  const c = freePlayConditions(course, (eventSeed ^ Math.imul(day + 1, 0x9e3779b1)) >>> 0, day)
  const k = diurnal(teeTime) / diurnal(13)
  return {
    ...c,
    wind: { ...c.wind, speed10: Math.round(c.wind.speed10 * k * 10) / 10 },
    firm: Math.round(Math.min(0.95, course.firmness + 0.04 * day) * 1000) / 1000,
    stimp: Math.round((course.stimp_ft + 0.3 * day) * 10) / 10,
  }
}

/** Your tee time in a round, to the ten minutes. The draw puts you in the early or the late
 *  wave on Thursday and swaps it on Friday; weekend times run from mid-morning. */
export function eventTeeTime(eventSeed: number, round: number): number {
  const r = mulberry(eventSeed ^ 0x5bd1e995)
  const early = r() < 0.5
  const j = [r(), r(), r(), r(), r(), r(), r()]
  const k = Math.min(j.length, Math.max(1, round)) - 1
  const h = round <= 2 ? ((round === 1) === early ? 7.5 : 12.3) + 1.6 * j[k] : 9.5 + 3.5 * j[k]
  return Math.round(h * 6) / 6
}
