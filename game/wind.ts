// The sim's wind, mirrored for what you see: the same seeded gust knots (crates/sim/src/wind.rs
// and rng.rs), so the flag drops in the lull the ball will fly through. Visual only; the ball
// is always flown by the sim.

import type { Wind } from "./types"

const M = (1n << 64n) - 1n
const Z0 = 0.03
const GUST_PERIOD_S = 3.0

function splitmix(state: { s: bigint }): bigint {
  state.s = (state.s + 0x9e3779b97f4a7c15n) & M
  let z = state.s
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & M
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & M
  return z ^ (z >> 31n)
}

function seedOf(parts: bigint[]): bigint {
  const st = { s: 0x6d61676e75730001n }
  let out = 0n
  for (const p of parts) {
    st.s ^= (p * 0xd6e8feb86659fd93n) & M
    out = splitmix(st)
  }
  return out
}

const rotl = (x: bigint, k: bigint) => ((x << k) | (x >> (64n - k))) & M

class Rng {
  private s: bigint[]
  constructor(seed: bigint) {
    const st = { s: seed }
    this.s = [splitmix(st), splitmix(st), splitmix(st), splitmix(st)]
    if (this.s.every((v) => v === BigInt(0))) this.s[0] = BigInt(1)
  }
  next(): bigint {
    const s = this.s
    const result = (rotl((s[1] * 5n) & M, 7n) * 9n) & M
    const t = (s[1] << 17n) & M
    s[2] ^= s[0]
    s[3] ^= s[1]
    s[1] ^= s[2]
    s[0] ^= s[3]
    s[2] ^= t
    s[3] = rotl(s[3], 45n)
    return result
  }
  f64(): number {
    return Number(this.next() >> 11n) * (1 / 9007199254740992)
  }
  normal(): number {
    const u1 = Math.max(this.f64(), 1e-300)
    const u2 = this.f64()
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
  }
}

const knots = new Map<string, [number, number]>()

function knot(w: Wind, i: number, iu: number): [number, number] {
  const key = `${w.seed}:${i}:${iu}`
  const hit = knots.get(key)
  if (hit) return hit
  const r = new Rng(seedOf([BigInt(w.seed), BigInt(i), 0x67757374n]))
  const along = Math.min(1.8, Math.max(0.35, 1 + iu * r.normal()))
  const across = Math.min(0.6, Math.max(-0.6, 0.75 * iu * r.normal()))
  if (knots.size > 512) knots.clear()
  knots.set(key, [along, across])
  return [along, across]
}

export function profile(h: number): number {
  const c = Math.min(500, Math.max(0, h))
  return Math.log((c + Z0) / Z0) / Math.log((10 + Z0) / Z0)
}

/** Gust multipliers (along, across) at round time t seconds, as the sim computes them. */
export function gust(w: Wind, t: number): [number, number] {
  if (w.gustiness <= 0 || w.speed10 <= 0) return [1, 0]
  const iu = (1 / Math.log(10 / Z0)) * w.gustiness
  const k = t <= 0 ? 0 : t / GUST_PERIOD_S
  const i = Math.floor(k)
  const f = k - i
  const ease = 0.5 - 0.5 * Math.cos(Math.PI * f)
  const [a0, c0] = knot(w, i, iu)
  const [a1, c1] = knot(w, i + 1, iu)
  return [a0 + (a1 - a0) * ease, c0 + (c1 - c0) * ease]
}

/** Air velocity (x, z) at round time t and height above ground h. */
export function windAt(w: Wind, t: number, h: number): [number, number] {
  if (w.speed10 <= 0) return [0, 0]
  const [ga, gc] = gust(w, t)
  const u = w.speed10 * profile(h)
  const dx = Math.cos(w.toward)
  const dz = Math.sin(w.toward)
  return [dx * u * ga - dz * u * gc, dz * u * ga + dx * u * gc]
}
