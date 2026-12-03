// One sim, three runners, the same bits.
//
// Every recorded round in tests/traces is replayed by the native build (target/release/
// magnus-replay, compiled for this Mac) and by the wasm the browser and the server load,
// and every f64 of every shot's final state must match as bits. Then a client-style run
// (shot_begin, a frame of shot_step at a time, shot_finish) must reach the replay's
// fingerprint, and the server's verify must return the client's score.
import { execFileSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { Sim } from "@/lib/sim/wasm"

const root = join(__dirname, "..")
const native = join(root, "target/release/magnus-replay")
const wasm = readFileSync(join(root, "public/sim/magnus_sim.wasm"))
const wasmModule = new WebAssembly.Module(wasm)

type Replay = { card: { scores: number[] }; complete: boolean; bits: string[]; fingerprint: string }
type Trace = {
  course: string
  holes: number[]
  tee: string | null
  conditions: Record<string, unknown>
  player: Record<string, unknown>
  seed: number
  shots: unknown[]
}

function coursePath(id: string): string {
  for (const dir of ["data/courses", "tests/fixtures"]) {
    const p = join(root, dir, `${id}.json`)
    if (existsSync(p)) return p
  }
  throw new Error(`no course file for ${id}`)
}

const traces = readdirSync(join(root, "tests/traces"))
  .filter((f) => f.endsWith(".json"))
  .sort()

describe.each(traces)("%s", (file) => {
  const tracePath = join(root, "tests/traces", file)
  const traceText = readFileSync(tracePath, "utf8").trim()
  const trace = JSON.parse(traceText) as Trace
  const course = coursePath(trace.course)
  const courseText = readFileSync(course, "utf8").trim()
  let nat: Replay

  beforeAll(() => {
    nat = JSON.parse(execFileSync(native, ["replay", course, tracePath], { encoding: "utf8" }))
  })

  it("native and wasm replays match bit for bit", () => {
    const sim = Sim.fromModule(wasmModule)
    const w = JSON.parse(sim.raw(`{"cmd":"replay","course":${courseText},"trace":${traceText}}`)) as Replay
    expect(nat.complete).toBe(true)
    expect(w.bits.length).toBeGreaterThan(0)
    expect(w.bits).toEqual(nat.bits)
    expect(w.fingerprint).toBe(nat.fingerprint)
    expect(w.card).toEqual(nat.card)
  })

  it("a client stepping a frame at a time reaches the same fingerprint", () => {
    const sim = Sim.fromModule(wasmModule)
    sim.call({ cmd: "load_course", course: JSON.parse(courseText) })
    sim.call({
      cmd: "round_start",
      course: trace.course,
      holes: trace.holes,
      tee: trace.tee,
      conditions: trace.conditions,
      player: trace.player,
      seed: trace.seed,
    })
    let last: { fingerprint: string; card: unknown; round_over: boolean } | undefined
    for (const input of trace.shots) {
      const begun = sim.call<{ fault?: string }>({ cmd: "shot_begin", input: input as Record<string, unknown> })
      expect(begun.fault).toBeUndefined()
      for (let t = 1 / 60; ; t += 1 / 60) {
        if (sim.call<{ done: boolean }>({ cmd: "shot_step", t }).done) break
      }
      last = sim.call({ cmd: "shot_finish" })
    }
    expect(last?.round_over).toBe(true)
    expect(last?.fingerprint).toBe(nat.fingerprint)
    expect(last?.card).toEqual(nat.card)
  })
})

describe("weekly verification", () => {
  const file = traces.find((f) => f.startsWith("weekly-"))
  it.runIf(Boolean(file))("the server's re-sim gives the client's score and fingerprint", () => {
    const traceText = readFileSync(join(root, "tests/traces", file!), "utf8")
    const trace = JSON.parse(traceText) as Trace
    const spec = JSON.parse(readFileSync(coursePath(trace.course), "utf8"))
    const client = Sim.fromModule(wasmModule)
    const played = client.call<Replay>({ cmd: "replay", course: spec, trace })
    // 2026-W10, the week the trace was played (Wednesday 4 March 2026).
    const days = Date.UTC(2026, 2, 4) / 86_400_000
    const server = Sim.fromModule(wasmModule)
    const v = server.call<{ ok: boolean; total: number; fingerprint: string; reasons: string[]; card: unknown }>({
      cmd: "verify",
      courses: [spec],
      days,
      trace,
      claimed: played.card.scores,
      fingerprint: played.fingerprint,
    })
    expect(v.reasons).toEqual([])
    expect(v.ok).toBe(true)
    expect(v.fingerprint).toBe(played.fingerprint)
    expect(v.total).toBe(played.card.scores.reduce((a, b) => a + b, 0))
  })
})
