// The sky: a physically based atmosphere after Hillaire, "A Scalable and Production Ready
// Sky and Atmosphere Rendering Technique" (EGSR 2020). The three lookup tables it
// describes (transmittance, multiple scattering and the sky-view table) are computed here
// on the CPU once per hole, because the sun does not move during a hole; the GPU only
// samples them. That costs about 0.2 s at load and works the same on WebGPU and WebGL2.
//
// Constants are Hillaire's (from Bruneton & Neyret 2008): Earth radius 6360 km, top of the
// atmosphere 6460 km, Rayleigh scattering (5.802, 13.558, 33.1)e-6 /m with an 8 km scale
// height, Mie scattering 3.996e-6 and absorption 4.4e-6 /m with a 1.2 km scale height and
// g = 0.8, and an ozone layer absorbing (0.650, 1.881, 0.085)e-6 /m in a tent 30 km wide
// centred at 25 km. `turbidity` scales the Mie (aerosol) density: 1 is Hillaire's clear
// sky; a humid summer links day is hazier.
//
// Radiance here is per unit of solar irradiance at the top of the atmosphere, so the sun's
// light, the sky's light and the haze stay in proportion; the scene scales all three by
// one exposure.

const RG = 6360e3
const RT = 6460e3
const RAY = [5.802e-6, 13.558e-6, 33.1e-6]
const RAY_H = 8000
const MIE_S = 3.996e-6
const MIE_A = 4.4e-6
const MIE_H = 1200
const MIE_G = 0.8
const OZ = [0.65e-6, 1.881e-6, 0.085e-6]
const PI = Math.PI

export const TRANS_W = 256
export const TRANS_H = 64
const MS_N = 32
export const SKY_W = 192
export const SKY_H = 108

type Lut = { w: number; h: number; data: Float32Array }

function medium(h: number, turb: number) {
  const r = Math.exp(-Math.max(0, h) / RAY_H)
  const m = Math.exp(-Math.max(0, h) / MIE_H) * turb
  const o = Math.max(0, 1 - Math.abs(h - 25000) / 15000)
  return {
    rs: [RAY[0] * r, RAY[1] * r, RAY[2] * r],
    ms: MIE_S * m,
    ext: [RAY[0] * r + (MIE_S + MIE_A) * m + OZ[0] * o, RAY[1] * r + (MIE_S + MIE_A) * m + OZ[1] * o, RAY[2] * r + (MIE_S + MIE_A) * m + OZ[2] * o],
  }
}

function distToTop(r: number, mu: number): number {
  const disc = r * r * (mu * mu - 1) + RT * RT
  return Math.max(0, -r * mu + Math.sqrt(Math.max(0, disc)))
}

function hitsGround(r: number, mu: number): boolean {
  return mu < 0 && r * r * (mu * mu - 1) + RG * RG >= 0
}

function distToGround(r: number, mu: number): number {
  const disc = r * r * (mu * mu - 1) + RG * RG
  return Math.max(0, -r * mu - Math.sqrt(Math.max(0, disc)))
}

const H = Math.sqrt(RT * RT - RG * RG)

function transmittanceLut(turb: number): Lut {
  const data = new Float32Array(TRANS_W * TRANS_H * 4)
  for (let j = 0; j < TRANS_H; j++) {
    const xr = (j + 0.5) / TRANS_H
    const rho = H * xr
    const r = Math.sqrt(rho * rho + RG * RG)
    for (let i = 0; i < TRANS_W; i++) {
      const xmu = (i + 0.5) / TRANS_W
      const dmin = RT - r
      const dmax = rho + H
      const d = dmin + xmu * (dmax - dmin)
      const mu = d === 0 ? 1 : Math.max(-1, Math.min(1, (H * H - rho * rho - d * d) / (2 * r * d)))
      const N = 40
      const dt = d / N
      let o0 = 0
      let o1 = 0
      let o2 = 0
      for (let k = 0; k < N; k++) {
        const t = (k + 0.5) * dt
        const h = Math.sqrt(r * r + t * t + 2 * r * mu * t) - RG
        const m = medium(h, turb)
        o0 += m.ext[0] * dt
        o1 += m.ext[1] * dt
        o2 += m.ext[2] * dt
      }
      const q = (j * TRANS_W + i) * 4
      data[q] = Math.exp(-o0)
      data[q + 1] = Math.exp(-o1)
      data[q + 2] = Math.exp(-o2)
      data[q + 3] = 1
    }
  }
  return { w: TRANS_W, h: TRANS_H, data }
}

function sampleTrans(lut: Lut, r: number, mu: number, out: number[]) {
  const rho = Math.sqrt(Math.max(0, r * r - RG * RG))
  const d = distToTop(r, mu)
  const dmin = RT - r
  const dmax = rho + H
  const xmu = dmax > dmin ? (d - dmin) / (dmax - dmin) : 0
  const xr = rho / H
  bilinear(lut, xmu, xr, out)
}

function bilinear(lut: Lut, u: number, v: number, out: number[]) {
  const x = Math.min(lut.w - 1, Math.max(0, u * lut.w - 0.5))
  const y = Math.min(lut.h - 1, Math.max(0, v * lut.h - 0.5))
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const x1 = Math.min(lut.w - 1, x0 + 1)
  const y1 = Math.min(lut.h - 1, y0 + 1)
  const fx = x - x0
  const fy = y - y0
  const d = lut.data
  for (let c = 0; c < 3; c++) {
    const a = d[(y0 * lut.w + x0) * 4 + c] * (1 - fx) + d[(y0 * lut.w + x1) * 4 + c] * fx
    const b = d[(y1 * lut.w + x0) * 4 + c] * (1 - fx) + d[(y1 * lut.w + x1) * 4 + c] * fx
    out[c] = a * (1 - fy) + b * fy
  }
}

/** Sun transmittance from radius r toward a sun at cos-zenith mu; zero behind the planet. */
function sunTrans(lut: Lut, r: number, mu: number, out: number[]) {
  if (hitsGround(r, mu)) {
    out[0] = out[1] = out[2] = 0
    return
  }
  sampleTrans(lut, r, mu, out)
}

function multiScatterLut(trans: Lut, turb: number, albedo: number): Lut {
  const data = new Float32Array(MS_N * MS_N * 4)
  const DIRS = 64
  const dirs: [number, number, number][] = []
  // A stratified sphere: 8 rings of cos-latitude, 8 longitudes.
  for (let a = 0; a < 8; a++)
    for (let b = 0; b < 8; b++) {
      const ct = 1 - (2 * (a + 0.5)) / 8
      const st = Math.sqrt(1 - ct * ct)
      const ph = (2 * PI * (b + 0.5)) / 8
      dirs.push([st * Math.cos(ph), ct, st * Math.sin(ph)])
    }
  const T = [0, 0, 0]
  for (let j = 0; j < MS_N; j++) {
    const r = RG + Math.max(1, ((j + 0.5) / MS_N) * (RT - RG))
    for (let i = 0; i < MS_N; i++) {
      const muS = -1 + (2 * (i + 0.5)) / MS_N
      const sun = [Math.sqrt(1 - muS * muS), muS, 0]
      const L = [0, 0, 0]
      const F = [0, 0, 0]
      for (const w of dirs) {
        const mu = w[1]
        const ground = hitsGround(r, mu)
        const tmax = ground ? distToGround(r, mu) : distToTop(r, mu)
        const N = 20
        const dt = tmax / N
        const thr = [1, 1, 1]
        for (let k = 0; k < N; k++) {
          const t = (k + 0.5) * dt
          const px = w[0] * t
          const py = r + w[1] * t
          const pz = w[2] * t
          const pr = Math.sqrt(px * px + py * py + pz * pz)
          const m = medium(pr - RG, turb)
          const muSp = (px * sun[0] + py * sun[1] + pz * sun[2]) / pr
          sunTrans(trans, pr, muSp, T)
          for (let c = 0; c < 3; c++) {
            const ss = m.rs[c] + m.ms
            const st = m.ext[c]
            const tr = Math.exp(-st * dt)
            const S = (ss * T[c]) / (4 * PI)
            const sInt = st > 0 ? (S - S * tr) / st : 0
            L[c] += thr[c] * sInt
            const fInt = st > 0 ? (ss - ss * tr) / st : 0
            F[c] += thr[c] * fInt
            thr[c] *= tr
          }
        }
        if (ground) {
          const gx = w[0] * tmax
          const gy = r + w[1] * tmax
          const gz = w[2] * tmax
          const gr = Math.sqrt(gx * gx + gy * gy + gz * gz)
          const muG = (gx * sun[0] + gy * sun[1] + gz * sun[2]) / gr
          sunTrans(trans, gr, muG, T)
          for (let c = 0; c < 3; c++) L[c] += (thr[c] * T[c] * Math.max(0, muG) * albedo) / PI
        }
      }
      const q = (j * MS_N + i) * 4
      for (let c = 0; c < 3; c++) {
        const l2 = L[c] / DIRS
        const f = F[c] / DIRS
        data[q + c] = l2 / Math.max(1e-6, 1 - f)
      }
      data[q + 3] = 1
    }
  }
  return { w: MS_N, h: MS_N, data }
}

function sampleMs(ms: Lut, r: number, muS: number, out: number[]) {
  bilinear(ms, (muS + 1) / 2, (r - RG) / (RT - RG), out)
}

function rayleighPhase(c: number) {
  return (3 / (16 * PI)) * (1 + c * c)
}

function miePhase(c: number) {
  // Cornette-Shanks.
  const g = MIE_G
  const k = (3 / (8 * PI)) * ((1 - g * g) / (2 + g * g))
  return (k * (1 + c * c)) / Math.pow(1 + g * g - 2 * g * c, 1.5)
}

/** Elevation (radians) of sky-view row v; rows are packed toward the horizon. */
export function skyRowElevation(v: number): number {
  const s = v < 0.5 ? -1 : 1
  const a = Math.abs(2 * v - 1)
  return s * a * a * (PI / 2)
}

export type Sky = {
  /** Sky-view table: radiance per unit solar irradiance, RGBA float, SKY_W x SKY_H. */
  view: Float32Array
  /** Sun transmittance at the camera (the colour of direct sunlight). */
  sun: [number, number, number]
  /** Irradiance from the sky on a level surface. */
  ambient: [number, number, number]
  /** Average radiance of the sky near the horizon (the haze's colour). */
  horizon: [number, number, number]
  /** Extinction near the ground, per metre, per channel (the haze). */
  extinction: [number, number, number]
  /** Sun direction, world frame. */
  dir: [number, number, number]
}

const msCache = new Map<string, { trans: Lut; ms: Lut }>()

/**
 * Build the sky for a sun direction (world frame, unit), an observer altitude (m), a
 * turbidity and a ground albedo.
 */
export function buildSky(sunDir: [number, number, number], altitude: number, turbidity: number, albedo: number): Sky {
  const key = `${turbidity.toFixed(2)}:${albedo.toFixed(2)}`
  let base = msCache.get(key)
  if (!base) {
    const trans = transmittanceLut(turbidity)
    base = { trans, ms: multiScatterLut(trans, turbidity, albedo) }
    msCache.set(key, base)
  }
  const { trans, ms } = base
  const r0 = RG + Math.max(2, altitude + 2)
  const muS0 = sunDir[1]
  const sinS = Math.sqrt(Math.max(0, 1 - muS0 * muS0))
  // Sun in the x-y plane of the table's local frame (relative azimuth 0).
  const sun = [sinS, muS0, 0]
  const view = new Float32Array(SKY_W * SKY_H * 4)
  const T = [0, 0, 0]
  const M = [0, 0, 0]
  for (let j = 0; j < SKY_H; j++) {
    const el = skyRowElevation((j + 0.5) / SKY_H)
    const ce = Math.cos(el)
    const se = Math.sin(el)
    for (let i = 0; i < SKY_W; i++) {
      const ph = ((i + 0.5) / SKY_W) * PI
      const w = [ce * Math.cos(ph), se, ce * Math.sin(ph)]
      const ground = hitsGround(r0, se)
      const tmax = Math.min(ground ? distToGround(r0, se) : distToTop(r0, se), 400e3)
      const N = 40
      const cosT = w[0] * sun[0] + w[1] * sun[1] + w[2] * sun[2]
      const pr = rayleighPhase(cosT)
      const pm = miePhase(cosT)
      const L = [0, 0, 0]
      const thr = [1, 1, 1]
      let tPrev = 0
      for (let k = 0; k < N; k++) {
        // Quadratic spacing: the dense air is near the observer.
        const tNew = tmax * ((k + 1) / N) ** 2
        const dt = tNew - tPrev
        const t = tPrev + 0.5 * dt
        tPrev = tNew
        const px = w[0] * t
        const py = r0 + w[1] * t
        const pz = w[2] * t
        const rr = Math.sqrt(px * px + py * py + pz * pz)
        const m = medium(rr - RG, turbidity)
        const muS = (px * sun[0] + py * sun[1] + pz * sun[2]) / rr
        sunTrans(trans, rr, muS, T)
        sampleMs(ms, rr, muS, M)
        for (let c = 0; c < 3; c++) {
          const st = m.ext[c]
          const tr = Math.exp(-st * dt)
          const S = (m.rs[c] * pr + m.ms * pm) * T[c] + (m.rs[c] + m.ms) * M[c]
          const sInt = st > 0 ? (S - S * tr) / st : 0
          L[c] += thr[c] * sInt
          thr[c] *= tr
        }
      }
      if (ground) {
        const gx = w[0] * tmax
        const gy = r0 + w[1] * tmax
        const gz = w[2] * tmax
        const gr = Math.sqrt(gx * gx + gy * gy + gz * gz)
        const muG = (gx * sun[0] + gy * sun[1] + gz * sun[2]) / gr
        sunTrans(trans, gr, muG, T)
        for (let c = 0; c < 3; c++) L[c] += (thr[c] * T[c] * Math.max(0, muG) * albedo) / PI
      }
      const q = (j * SKY_W + i) * 4
      view[q] = L[0]
      view[q + 1] = L[1]
      view[q + 2] = L[2]
      view[q + 3] = 1
    }
  }
  const sunT: [number, number, number] = [0, 0, 0]
  sunTrans(trans, r0, muS0, sunT)
  // Sky irradiance on a level surface: the table over the upper hemisphere, cosine
  // weighted (the table holds half the sky; the other half is its mirror image).
  const amb: [number, number, number] = [0, 0, 0]
  const hor: [number, number, number] = [0, 0, 0]
  let horN = 0
  for (let j = 0; j < SKY_H; j++) {
    const v0 = j / SKY_H
    const v1 = (j + 1) / SKY_H
    const e0 = skyRowElevation(v0)
    const e1 = skyRowElevation(v1)
    const em = skyRowElevation((j + 0.5) / SKY_H)
    if (em > 0) {
      // Solid angle of the band per unit azimuth: (sin e1 − sin e0); weight cos(zenith) = sin(e).
      const band = (Math.sin(e1) - Math.sin(Math.max(0, e0))) * Math.sin(em)
      for (let i = 0; i < SKY_W; i++) {
        const q = (j * SKY_W + i) * 4
        const dphi = (PI / SKY_W) * 2
        for (let c = 0; c < 3; c++) amb[c] += view[q + c] * band * dphi
      }
    }
    if (em > 0 && em < 0.06) {
      for (let i = 0; i < SKY_W; i++) {
        const q = (j * SKY_W + i) * 4
        for (let c = 0; c < 3; c++) hor[c] += view[q + c]
        horN++
      }
    }
  }
  for (let c = 0; c < 3; c++) hor[c] /= Math.max(1, horN)
  const g = medium(Math.max(0, altitude), turbidity)
  return {
    view,
    sun: sunT,
    ambient: amb,
    horizon: hor,
    extinction: [g.ext[0], g.ext[1], g.ext[2]],
    dir: sunDir,
  }
}
