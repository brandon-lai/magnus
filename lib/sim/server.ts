// The server's copy of the sim: the same wasm file the browser loads, read from public/
// and bundled into each function by outputFileTracingIncludes (next.config.ts).
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { Sim } from "./wasm"

let compiled: Promise<WebAssembly.Module> | undefined

/** A fresh instance per request, so nothing one player sends can touch another's run. */
export async function serverSim(): Promise<Sim> {
  compiled ??= readFile(join(process.cwd(), "public/sim/magnus_sim.wasm")).then((b) => WebAssembly.compile(b))
  return Sim.fromModule(await compiled)
}

/** Whole days since 1970-01-01 UTC, the sim's calendar. */
export function today(now = Date.now()): number {
  return Math.floor(now / 86_400_000)
}
