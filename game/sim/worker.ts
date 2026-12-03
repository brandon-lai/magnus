// The physics worker: the one Rust sim, compiled to wasm, stepped off the main thread.
// The page sends JSON commands; the worker answers each with the engine's reply and, for
// shot steps, the time the step took, so the HUD can show the physics cost per frame.

import { Sim } from "@/lib/sim/wasm"

type Req =
  | { id: number; op: "call"; cmd: { cmd: string } & Record<string, unknown> }
  | { id: number; op: "bake"; req: { course: string; hole: number; x0: number; z0: number; nx: number; nz: number; step: number } }

let sim: Sim | null = null
let ready: Promise<Sim> | null = null

function load(url: string): Promise<Sim> {
  ready ??= (async () => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`could not fetch the sim (${res.status})`)
    const bytes = await res.arrayBuffer()
    sim = await Sim.load(bytes)
    return sim
  })()
  return ready
}

self.onmessage = async (e: MessageEvent<Req | { op: "init"; url: string; id: number }>) => {
  const m = e.data
  try {
    if (m.op === "init") {
      await load(m.url)
      ;(self as unknown as Worker).postMessage({ id: m.id, ok: true, value: sim!.call({ cmd: "version" }) })
      return
    }
    const s = sim ?? (await ready!)
    if (m.op === "bake") {
      const b = s.bake(m.req)
      ;(self as unknown as Worker).postMessage({ id: m.id, ok: true, value: b }, [b.heights.buffer, b.surfaces.buffer])
      return
    }
    const t0 = performance.now()
    const value = s.call(m.cmd)
    const ms = performance.now() - t0
    ;(self as unknown as Worker).postMessage({ id: m.id, ok: true, value, ms })
  } catch (err) {
    ;(self as unknown as Worker).postMessage({ id: m.id, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
