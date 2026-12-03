// The glue for crates/sim/src/wasm.rs. The module imports nothing and exports four
// functions, so the same bytes run in the browser's physics worker and in the server's
// verifier, and this file is all either side needs.
//
// Every request is JSON. Numbers go through `wire`, which refuses NaN and Infinity (JSON
// would quietly turn them into null) and never writes −0: JSON.stringify already prints
// −0 as "0", and the sim reads trace samples with −0 folded to +0 for the same reason.

type Exports = {
  memory: WebAssembly.Memory
  alloc(n: number): number
  dealloc(p: number, n: number): void
  call(p: number, n: number): number
  bake(p: number, n: number): number
}

export class SimError extends Error {}

export function wire(value: unknown): string {
  return JSON.stringify(value, (key, v) => {
    if (typeof v === "number" && !Number.isFinite(v)) {
      throw new SimError(`"${key}" is ${v}; the sim only takes finite numbers`)
    }
    return v
  })
}

export type Baked = { nx: number; nz: number; heights: Float32Array; surfaces: Uint8Array }

export class Sim {
  private readonly ex: Exports
  private readonly enc = new TextEncoder()
  private readonly dec = new TextDecoder()

  private constructor(instance: WebAssembly.Instance) {
    this.ex = instance.exports as unknown as Exports
  }

  static async load(bytes: BufferSource): Promise<Sim> {
    const { instance } = await WebAssembly.instantiate(bytes, {})
    return new Sim(instance)
  }

  static fromModule(module: WebAssembly.Module): Sim {
    return new Sim(new WebAssembly.Instance(module, {}))
  }

  private send(fn: "call" | "bake", text: string): Uint8Array {
    const req = this.enc.encode(text)
    const p = this.ex.alloc(req.length)
    new Uint8Array(this.ex.memory.buffer, p, req.length).set(req)
    const out = this.ex[fn](p, req.length)
    this.ex.dealloc(p, req.length)
    // Read after the call: memory may have grown, which detaches any earlier view.
    const n = new DataView(this.ex.memory.buffer).getUint32(out, true)
    return new Uint8Array(this.ex.memory.buffer, out + 4, n).slice()
  }

  /** Send a command already serialised (used to pass a trace through byte for byte). */
  raw(text: string): string {
    return this.dec.decode(this.send("call", text))
  }

  /** One engine command. Throws SimError on an `{error}` reply. */
  call<T = Record<string, unknown>>(cmd: { cmd: string } & Record<string, unknown>): T {
    const out = JSON.parse(this.raw(wire(cmd)))
    if (out && typeof out === "object" && "error" in out) throw new SimError(String(out.error))
    return out as T
  }

  /** Terrain heights (m) and surface codes on an nx × nz grid, row by row (z outer). */
  bake(req: { course: string; hole: number; x0: number; z0: number; nx: number; nz: number; step: number }): Baked {
    const bytes = this.send("bake", wire(req))
    const n = req.nx * req.nz
    if (bytes.length !== n * 5) throw new SimError("bake: no such course or hole")
    const heights = new Float32Array(n)
    new Uint8Array(heights.buffer).set(bytes.subarray(0, n * 4))
    return { nx: req.nx, nz: req.nz, heights, surfaces: bytes.slice(n * 4) }
  }
}
