// Where the sun is, from NOAA's solar position equations (the NOAA Solar Calculator's
// spreadsheet, after Meeus, "Astronomical Algorithms", 1991). Good to about a minute of
// time and a hundredth of a degree for dates in this century, which is far more than a
// shadow needs.
//
// World frame: x east, y up, z south (the sim's frame).

const D = Math.PI / 180

export type SunPos = {
  /** Degrees above the horizon (geometric, no refraction). */
  elevation: number
  /** Degrees clockwise from north. */
  azimuth: number
  /** Unit vector toward the sun in the world frame. */
  dir: [number, number, number]
}

/** Julian day of a UTC instant. */
function julian(ms: number): number {
  return ms / 86400000 + 2440587.5
}

/**
 * The sun for a place and a local clock time.
 * `date` is the calendar day (Y, M, D); `localHours` the tee time on the course's clock;
 * `utcOffset` the course's offset from UTC in hours (summer time included).
 */
export function sunPosition(lat: number, lon: number, utcOffset: number, date: [number, number, number], localHours: number): SunPos {
  const [y, m, d] = date
  const utcMs = Date.UTC(y, m - 1, d) + (localHours - utcOffset) * 3600000
  const jd = julian(utcMs)
  const T = (jd - 2451545) / 36525
  const L0 = (((280.46646 + T * (36000.76983 + T * 0.0003032)) % 360) + 360) % 360
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T)
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T)
  const C = Math.sin(M * D) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * D) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * D) * 0.000289
  const trueLong = L0 + C
  const omega = 125.04 - 1934.136 * T
  const lambda = trueLong - 0.00569 - 0.00478 * Math.sin(omega * D)
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60
  const eps = eps0 + 0.00256 * Math.cos(omega * D)
  const decl = Math.asin(Math.sin(eps * D) * Math.sin(lambda * D))
  const yy = Math.tan((eps / 2) * D) ** 2
  const eot =
    4 *
    (yy * Math.sin(2 * L0 * D) -
      2 * e * Math.sin(M * D) +
      4 * e * yy * Math.sin(M * D) * Math.cos(2 * L0 * D) -
      0.5 * yy * yy * Math.sin(4 * L0 * D) -
      1.25 * e * e * Math.sin(2 * M * D)) /
    D
  const tst = ((((localHours * 60 + eot + 4 * lon - 60 * utcOffset) % 1440) + 1440) % 1440)
  const ha = tst / 4 < 0 ? tst / 4 + 180 : tst / 4 - 180
  const phi = lat * D
  const cosZen = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(ha * D)
  const zen = Math.acos(Math.min(1, Math.max(-1, cosZen)))
  let az: number
  const den = Math.cos(phi) * Math.sin(zen)
  if (Math.abs(den) < 1e-9) az = 180
  else {
    const a = Math.acos(Math.min(1, Math.max(-1, (Math.sin(phi) * Math.cos(zen) - Math.sin(decl)) / den))) / D
    az = ha > 0 ? (a + 180) % 360 : (540 - a) % 360
  }
  const el = 90 - zen / D
  const ce = Math.cos(el * D)
  return { elevation: el, azimuth: az, dir: [Math.sin(az * D) * ce, Math.sin(el * D), -Math.cos(az * D) * ce] }
}

/** "13:40" from decimal hours. */
export function clock(hours: number): string {
  const h = Math.floor(hours)
  const m = Math.round((hours - h) * 60)
  return `${String(h + (m === 60 ? 1 : 0)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`
}

/**
 * The span of good light on a day: the first and last local hours with the sun at least 4°
 * up, so a round never starts or plays on into darkness. Searched in 5-minute steps.
 */
export function daylight(lat: number, lon: number, utcOffset: number, date: [number, number, number]): [number, number] {
  let first = 12
  let last = 12
  for (let h = 12; h >= 4; h -= 1 / 12) {
    if (sunPosition(lat, lon, utcOffset, date, h).elevation < 4) break
    first = h
  }
  for (let h = 12; h <= 23; h += 1 / 12) {
    if (sunPosition(lat, lon, utcOffset, date, h).elevation < 4) break
    last = h
  }
  return [first, last]
}
