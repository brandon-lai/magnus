// The weekly event's server side, through the real route handlers and the real wasm:
// a recorded round verifies; a tampered, scripted or stale one is refused with a reason;
// and nothing claims to be stored while there is no database.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as account from "@/app/api/account/route"
import { GET as boardGet, POST as boardPost } from "@/app/api/leaderboard/route"
import * as saves from "@/app/api/saves/route"
import * as save from "@/app/api/saves/[id]/route"
import * as traces from "@/app/api/traces/route"
import { POST as verify } from "@/app/api/verify/route"
import { GET as weekly } from "@/app/api/weekly/route"

type Sample = [number, number, number, number, number]
type Shot = { trace: { samples: Sample[] } }
const fx = JSON.parse(readFileSync(join(__dirname, "fixtures/weekly-round.json"), "utf8"))
const round = () => structuredClone(fx) as { trace: { shots: Shot[] }; claimed: number[]; fingerprint: string }

async function post(body: unknown) {
  const res = await verify(new Request("http://magnus.test/api/verify", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }))
  return { status: res.status, v: await res.json() }
}
const at = (iso: string) => vi.setSystemTime(new Date(iso))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  at(fx.date)
})
afterEach(() => vi.useRealTimers())

describe("/api/verify", () => {
  it("accepts a real recorded round and scores it from the swings", async () => {
    const r = round()
    const { status, v } = await post(r)
    expect(v.reasons).toEqual([])
    expect(status).toBe(200)
    expect(v.ok).toBe(true)
    expect(v.week).toBe("2026-W10")
    expect(v.total).toBe(r.claimed.reduce((a, b) => a + b, 0))
    expect(v.fingerprint).toBe(r.fingerprint)
    expect(v.leaderboard).toMatchObject({ saved: false })
    expect(v.leaderboard.reason).toMatch(/no database/)
  })

  it("still takes a round finished just after the week rolls over", async () => {
    at("2026-03-09T00:20:00Z") // Monday of 2026-W11
    const { status, v } = await post(round())
    expect(status).toBe(200)
    expect(v.week).toBe("2026-W10")
  })

  it("rejects a better card than the swings earned", async () => {
    const r = round()
    r.claimed[0] -= 1
    const { status, v } = await post(r)
    expect(status).toBe(422)
    expect(v.reasons.join(" ")).toMatch(/card sent/)
  })

  it("rejects a swing edited after the fact", async () => {
    const r = round()
    for (const p of r.trace.shots[0].trace.samples) p[1] += 0.02 * Math.max(p[2], 0)
    const { status, v } = await post(r)
    expect(status).toBe(422)
    expect(v.reasons.join(" ")).toMatch(/not the shots/)
  })

  it("rejects a scripted round: the same swings replayed on a fixed timer", async () => {
    const r = round()
    for (const s of r.trace.shots) s.trace.samples.forEach((p, i) => (p[0] = 8 * i))
    // Send no card or fingerprint, so the only thing that can fail is plausibility.
    const { status, v } = await post({ trace: r.trace })
    expect(status).toBe(422)
    expect(v.reasons.join(" ")).toMatch(/apart/)
  })

  it("rejects last week's round", async () => {
    at("2026-03-18T12:00:00Z")
    const { status, v } = await post(round())
    expect(status).toBe(422)
    expect(v.reasons.join(" ")).toMatch(/this week/)
  })

  it("refuses what isn't a round", async () => {
    expect((await post("not json")).status).toBe(400)
    expect((await post({})).status).toBe(400)
    expect((await post({ trace: { holes: "nine" } })).status).toBe(400)
  })
})

describe("/api/weekly", () => {
  it("serves this week's setup from the server clock", async () => {
    const res = await weekly()
    const w = await res.json()
    expect(w.week).toBe("2026-W10")
    expect(w.holes).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18])
    expect(w.seed).toBe(fx.trace.seed)
  })
})

describe("without a database", () => {
  it("refuses everything that would store or read stored data, and says why", async () => {
    const ctx = { params: Promise.resolve({ id: "career-1" }) }
    const req = (method = "GET", body?: unknown) =>
      new Request("http://magnus.test/", { method, headers: { authorization: `Bearer mgk_${"A".repeat(32)}` }, body: body === undefined ? undefined : JSON.stringify(body) })
    const responses = [
      await boardGet(req()),
      await boardPost(req("POST", round())),
      await account.POST(req("POST", { name: "Ailsa Brodie" })),
      await account.GET(req()),
      await account.PATCH(req("PATCH", { name: "Ailsa Brodie" })),
      await account.DELETE(req("DELETE")),
      await saves.GET(req()),
      await save.GET(req(), ctx),
      await save.PUT(req("PUT", {}), ctx),
      await save.DELETE(req("DELETE"), ctx),
      await traces.DELETE(req("DELETE")),
    ]
    for (const res of responses) {
      expect(res.status).toBe(503)
      expect((await res.json()).error).toMatch(/no database/)
    }
  })

  it("says there were never any traces to delete", async () => {
    const res = await traces.DELETE(new Request("http://magnus.test/api/traces", { method: "DELETE" }))
    expect((await res.json()).error).toMatch(/never kept a swing trace/)
  })
})
