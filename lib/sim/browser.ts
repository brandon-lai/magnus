// The sim on the main thread, for the career screens and a career round's leaderboard: one
// instance, and one generated field per career (seed and country), shared by every screen
// that needs them.
import { SIM_URL } from "@/lib/assets"
import { Sim } from "@/lib/sim/wasm"
import type { Golfer } from "@/lib/career/engine"

let simP: Promise<Sim> | null = null
export const loadSim = () =>
  (simP ??= fetch(SIM_URL)
    .then((r) => {
      if (!r.ok) throw new Error(`Couldn’t load the sim (${r.status}).`)
      return r.arrayBuffer()
    })
    .then((b) => Sim.load(b)))

const fields = new Map<string, Golfer[]>()
/** The ranked field, then the club golfers of the player's country. */
export const fieldFor = (sim: Sim, seed: number, country: string) => {
  const k = `${seed}:${country}`
  if (!fields.has(k)) fields.set(k, sim.call<Golfer[]>({ cmd: "field", seed, country }))
  return fields.get(k)!
}
