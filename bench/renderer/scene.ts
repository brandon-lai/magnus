// The renderer bench scene, shared by both engines so they draw the same thing: a 600 m
// square of terrain at 512 x 512 vertices, 250,000 instanced grass blades, 400 trees
// that cast shadows, one sun with a 2048 shadow map, and a golfer's-eye camera down
// the fairway. Standard lit materials only, so it measures each engine, not my shaders.
export const GRID = 512
export const SIZE = 600
export const BLADES = 250_000
export const TREES = 400

export function height(x: number, z: number): number {
  return 3 * Math.sin(x * 0.011) * Math.cos(z * 0.013) + 1.2 * Math.sin(x * 0.043 + z * 0.031) + 0.3 * Math.sin(x * 0.17 - z * 0.12)
}

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function terrain() {
  const n = GRID
  const pos = new Float32Array(n * n * 3)
  const col = new Float32Array(n * n * 4)
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = j * n + i
      const x = (i / (n - 1) - 0.5) * SIZE
      const z = (j / (n - 1) - 0.5) * SIZE
      pos.set([x, height(x, z), z], k * 3)
      const fair = Math.abs(x) < 20 ? 1 : 0
      col.set([0.18 + 0.08 * fair, 0.36 + 0.12 * fair, 0.12, 1], k * 4)
    }
  const idx = new Uint32Array((n - 1) * (n - 1) * 6)
  let o = 0
  for (let j = 0; j < n - 1; j++)
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i
      idx.set([a, a + n, a + 1, a + 1, a + n, a + n + 1], o)
      o += 6
    }
  return { pos, col, idx }
}

// One blade: 5 vertices, 3 triangles, 6 cm wide and 25 cm tall.
export const BLADE_POS = new Float32Array([-0.03, 0, 0, 0.03, 0, 0, -0.02, 0.12, 0, 0.02, 0.12, 0, 0, 0.25, 0])
export const BLADE_IDX = new Uint16Array([0, 1, 2, 2, 1, 3, 2, 3, 4])

// Column-major 4x4 matrices (what both engines take): yaw, a slight lean and a scale,
// scattered within 40 m of the camera.
export function blades(): Float32Array {
  const r = rng(7)
  const m = new Float32Array(BLADES * 16)
  for (let b = 0; b < BLADES; b++) {
    const x = (r() - 0.5) * 80
    const z = 20 - r() * 80
    const yaw = r() * Math.PI * 2
    const s = 0.6 + r() * 0.8
    const c = Math.cos(yaw) * s
    const sn = Math.sin(yaw) * s
    m.set([c, 0, -sn, 0, 0, s, 0, 0, sn, 0, c, 0, x, height(x, z), z, 1], b * 16)
  }
  return m
}

export function trees(): Float32Array {
  const r = rng(11)
  const m = new Float32Array(TREES * 16)
  for (let t = 0; t < TREES; t++) {
    let x = (r() - 0.5) * SIZE * 0.9
    if (Math.abs(x) < 30) x += Math.sign(x || 1) * 30
    const z = (r() - 0.5) * SIZE * 0.9
    const s = 0.8 + r() * 0.6
    m.set([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, x, height(x, z), z, 1], t * 16)
  }
  return m
}

export const CAMERA = { pos: [0, 1.7 + height(0, 20), 20] as const, target: [0, 0, -200] as const, fov: 50 }
export const SUN = [-0.4, -0.8, -0.45] as const

export type Bench = { backend: string; frames: number; sync_ms: { median: number; p95: number }; batch_ms: { median: number; p95: number } }

const stats = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y)
  return { median: +s[Math.floor(s.length / 2)].toFixed(2), p95: +s[Math.floor(s.length * 0.95)].toFixed(2) }
}

// sync: one frame, then wait until the GPU has finished it (no pipelining: pessimistic,
// but the same for every engine). batch: four frames submitted back to back, then one
// wait, divided by four, which lets CPU and GPU overlap the way a real frame loop does.
// Headless rAF with vsync off doesn't present, so it isn't used.
export async function measure(backend: string, render: () => void, sync: () => Promise<void>, frames = 200): Promise<Bench> {
  for (let i = 0; i < 30; i++) {
    render()
    await sync()
  }
  const s: number[] = []
  for (let i = 0; i < frames; i++) {
    const t = performance.now()
    render()
    await sync()
    s.push(performance.now() - t)
  }
  const b: number[] = []
  for (let i = 0; i < frames / 4; i++) {
    const t = performance.now()
    for (let k = 0; k < 4; k++) render()
    await sync()
    b.push((performance.now() - t) / 4)
  }
  render()
  return { backend, frames, sync_ms: stats(s), batch_ms: stats(b) }
}
