// A tileable noise texture made at startup (our own work, no assets): four channels of
// periodic gradient noise at different scales, so one mipmapped fetch gives the ground
// its grain at several sizes without shimmering in the distance.

import * as THREE from "three/webgpu"

function hash(x: number, y: number, s: number): number {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/** Periodic gradient noise in [-1, 1] at (x, y) with period `p` cells. */
function grad(x: number, y: number, p: number, s: number): number {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const fx = x - x0
  const fy = y - y0
  const dot = (ix: number, iy: number, dx: number, dy: number) => {
    const a = hash(((ix % p) + p) % p, ((iy % p) + p) % p, s) * Math.PI * 2
    return Math.cos(a) * dx + Math.sin(a) * dy
  }
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10)
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10)
  const a = dot(x0, y0, fx, fy)
  const b = dot(x0 + 1, y0, fx - 1, fy)
  const c = dot(x0, y0 + 1, fx, fy - 1)
  const d = dot(x0 + 1, y0 + 1, fx - 1, fy - 1)
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 1.4
}

function fbm(x: number, y: number, base: number, oct: number, s: number): number {
  let v = 0
  let amp = 0.5
  let f = 1
  let norm = 0
  for (let o = 0; o < oct; o++) {
    v += amp * grad(x * f, y * f, base * f, s + o * 17)
    norm += amp
    amp *= 0.5
    f *= 2
  }
  return v / norm
}

let cached: THREE.DataTexture | null = null

/** 256 x 256 RGBA: r fine grain, g medium patches, b large patches, a ridged clumps. */
export function noiseTexture(): THREE.DataTexture {
  if (cached) return cached
  const N = 256
  const data = new Uint8Array(N * N * 4)
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const u = i / N
      const v = j / N
      const r = fbm(u * 32, v * 32, 32, 3, 1)
      const g = fbm(u * 8, v * 8, 8, 4, 2)
      const b = fbm(u * 2, v * 2, 2, 4, 3)
      const a = 1 - Math.abs(fbm(u * 16, v * 16, 16, 3, 4))
      const q = (j * N + i) * 4
      data[q] = Math.round(Math.min(1, Math.max(0, 0.5 + 0.5 * r)) * 255)
      data[q + 1] = Math.round(Math.min(1, Math.max(0, 0.5 + 0.5 * g)) * 255)
      data[q + 2] = Math.round(Math.min(1, Math.max(0, 0.5 + 0.5 * b)) * 255)
      data[q + 3] = Math.round(Math.min(1, Math.max(0, a)) * 255)
    }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 8
  t.colorSpace = THREE.NoColorSpace
  t.needsUpdate = true
  cached = t
  return t
}
