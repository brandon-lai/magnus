// The page's handle on the physics worker: promise-based calls, and the step timing the
// budget check reads (physics under 1 ms per frame).

import { SIM_URL } from "@/lib/assets"
import type { Baked } from "@/lib/sim/wasm"

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void }

export class SimClient {
  private readonly worker: Worker
  private next = 1
  private readonly pending = new Map<number, Pending>()
  /** Wall time of the most recent command inside the worker, ms. */
  lastMs = 0

  constructor() {
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })
    this.worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; value?: unknown; error?: string; ms?: number }>) => {
      const m = e.data
      const p = this.pending.get(m.id)
      if (!p) return
      this.pending.delete(m.id)
      if (typeof m.ms === "number") this.lastMs = m.ms
      if (m.ok) p.resolve(m.value)
      else p.reject(new Error(m.error))
    }
    this.worker.onerror = (e) => {
      for (const p of this.pending.values()) p.reject(new Error(e.message || "the physics worker stopped"))
      this.pending.clear()
    }
  }

  private send<T>(msg: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
    const id = this.next++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
      this.worker.postMessage({ ...msg, id }, transfer)
    })
  }

  init(url = SIM_URL): Promise<{ sim_version: number }> {
    return this.send({ op: "init", url })
  }

  call<T>(cmd: { cmd: string } & Record<string, unknown>): Promise<T> {
    return this.send<T>({ op: "call", cmd })
  }

  bake(req: { course: string; hole: number; x0: number; z0: number; nx: number; nz: number; step: number }): Promise<Baked> {
    return this.send<Baked>({ op: "bake", req })
  }

  dispose() {
    this.worker.terminate()
  }
}
