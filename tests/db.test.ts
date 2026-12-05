// Accounts, the weekly board, cloud saves and trace deletion, through the real route
// handlers, the real wasm and a real Postgres: a throwaway database on the local server,
// built from the same migration files Supabase gets, and dropped afterwards. Skipped when
// no local Postgres is running.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import postgres from "postgres"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import * as account from "@/app/api/account/route"
import * as cron from "@/app/api/cron/purge/route"
import * as board from "@/app/api/leaderboard/route"
import * as saves from "@/app/api/saves/route"
import * as save from "@/app/api/saves/[id]/route"
import * as traces from "@/app/api/traces/route"
import { POST as verify } from "@/app/api/verify/route"
import { newCareer } from "@/lib/career/engine"
import { migrate } from "../scripts/migrate.mjs"

const ADMIN = process.env.TEST_PG_ADMIN_URL ?? "postgres://localhost:5432/postgres"
const NAME = `magnus_it_${process.pid}_${Date.now().toString(36)}`

async function reachable() {
  const probe = postgres(ADMIN, { max: 1, connect_timeout: 2, onnotice: () => {} })
  try {
    await probe`select 1`
    return true
  } catch {
    return false
  } finally {
    await probe.end({ timeout: 1 })
  }
}
const pg = await reachable()

const fx = JSON.parse(readFileSync(join(__dirname, "fixtures/weekly-round.json"), "utf8"))
const round = () => structuredClone(fx) as { trace: { shots: unknown[]; course: string }; claimed: number[]; fingerprint: string; date: string }

let admin: postgres.Sql
let sql: postgres.Sql
const before = process.env.DATABASE_URL

type Handler = (req: Request, ctx: never) => Promise<Response>
async function call(h: Handler, opts: { method?: string; key?: string; body?: unknown; path?: string; id?: string } = {}) {
  const headers: Record<string, string> = {}
  if (opts.key) headers.authorization = `Bearer ${opts.key}`
  const body = opts.body === undefined ? undefined : typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body)
  const req = new Request(`http://magnus.test${opts.path ?? "/"}`, { method: opts.method ?? (body ? "POST" : "GET"), headers, body })
  const ctx = (opts.id === undefined ? undefined : { params: Promise.resolve({ id: opts.id }) }) as never
  const res = await h(req, ctx)
  return { status: res.status, j: await res.json() }
}
const mkPlayer = async (name: string) => {
  const r = await call(account.POST as Handler, { body: { name } })
  expect(r.status).toBe(201)
  return r.j.key as string
}
const at = (iso: string) => vi.setSystemTime(new Date(iso))

describe.skipIf(!pg)("with a database", () => {
  beforeAll(async () => {
    admin = postgres(ADMIN, { max: 1, onnotice: () => {} })
    await admin.unsafe(`create database ${NAME}`)
    const url = new URL(ADMIN)
    url.pathname = `/${NAME}`
    process.env.DATABASE_URL = url.toString()
    sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} })
    expect(await migrate(sql)).toEqual(["20261203090000_init.sql"])
  })

  afterAll(async () => {
    const g = globalThis as { __magnusSql?: { sql: postgres.Sql } }
    await g.__magnusSql?.sql.end({ timeout: 1 })
    g.__magnusSql = undefined
    await sql?.end({ timeout: 1 })
    await admin?.unsafe(`drop database if exists ${NAME} with (force)`)
    await admin?.end({ timeout: 1 })
    if (before === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = before
  })

  beforeEach(() => {
    vi.useRealTimers()
  })

  it("migrates once, and a second run changes nothing", async () => {
    expect(await migrate(sql)).toEqual([])
  })

  it("keeps the schema to what the game needs", async () => {
    const tables = await sql<{ relname: string; relrowsecurity: boolean }[]>`
      select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' order by 1`
    expect(tables.map((t) => t.relname)).toEqual(["cloud_saves", "players", "weekly_entries", "weekly_traces"])
    // Row level security on every table, with no policies: the public API keys reach nothing.
    expect(tables.every((t) => t.relrowsecurity)).toBe(true)
    expect(await sql`select * from pg_policies where schemaname = 'public'`).toHaveLength(0)
    // No contact details or network addresses, and no raw keys.
    const cols = await sql<{ column_name: string }[]>`
      select column_name from information_schema.columns where table_schema = 'public'`
    const names = cols.map((c) => c.column_name)
    expect(names.filter((n) => /(^|_)(ip|email|phone|password|address)($|_)/.test(n))).toEqual([])
    expect(names.filter((n) => /(^|_)key($|_)/.test(n))).toEqual(["key_hash"])
  })

  it("makes a player key and keeps only its hash", async () => {
    const { status, j } = await call(account.POST as Handler, { body: { name: "Ailsa Brodie" } })
    expect(status).toBe(201)
    expect(j.key).toMatch(/^mgk_[A-Za-z0-9_-]{32}$/)
    const [row] = await sql`select key_hash from players where name = 'Ailsa Brodie'`
    expect(row.key_hash).toBe(createHash("sha256").update(j.key).digest("hex"))
    const dump = JSON.stringify(await sql`select * from players`)
    expect(dump).not.toContain(j.key)

    const me = await call(account.GET as Handler, { key: j.key })
    expect(me.status).toBe(200)
    expect(me.j.player.name).toBe("Ailsa Brodie")
    expect(me.j.holds).toEqual({ cards: 0, saves: 0, traces: 0 })
  })

  it("refuses a missing, malformed or unknown key", async () => {
    expect((await call(account.GET as Handler)).status).toBe(401)
    expect((await call(account.GET as Handler, { key: "not-a-key" })).status).toBe(401)
    expect((await call(account.GET as Handler, { key: `mgk_${"A".repeat(32)}` })).status).toBe(401)
  })

  it("refuses names it can't show: blank, too long, odd characters, or a real professional's", async () => {
    for (const name of ["", "   ", "x".repeat(33), "<script>", "Tiger Woods", "rory mcilroy", "Luke Clanton"]) {
      const r = await call(account.POST as Handler, { body: { name } })
      expect(r.status, name).toBe(400)
    }
    const real = await call(account.POST as Handler, { body: { name: "Scottie Scheffler" } })
    expect(real.j.error).toMatch(/real professional/)
    // A phone's keyboard types the apostrophe as ’: it's a name, and it can't sneak a real one past.
    expect((await call(account.POST as Handler, { body: { name: "Mark O’Meara" } })).j.error).toMatch(/real professional/)
    const phone = await call(account.POST as Handler, { body: { name: "Niamh O’Dea" } })
    expect(phone.status).toBe(201)
    expect(phone.j.player.name).toBe("Niamh O’Dea")
  })

  it("renames, and the new name is the one on the board", async () => {
    const key = await mkPlayer("Rename Me")
    const r = await call(account.PATCH as Handler, { method: "PATCH", key, body: { name: "Renamed Player" } })
    expect(r.status).toBe(200)
    expect((await call(account.GET as Handler, { key })).j.player.name).toBe("Renamed Player")
    expect((await call(account.PATCH as Handler, { method: "PATCH", key, body: { name: "Jon Rahm" } })).status).toBe(400)
  })

  describe("the weekly board", () => {
    let key: string
    let other: string
    beforeAll(async () => {
      key = await mkPlayer("Morven Tait")
      other = await mkPlayer("Kit Arbuthnot")
    })
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] })
      at(fx.date)
    })

    it("needs a key, a card and a fingerprint to post", async () => {
      expect((await call(board.POST as Handler, { body: round() })).status).toBe(401)
      const { trace } = round()
      const r = await call(board.POST as Handler, { key, body: { trace } })
      expect(r.status).toBe(400)
      expect(r.j.error).toMatch(/card and fingerprint/)
    })

    it("refuses a better card than the swings earned, and keeps nothing", async () => {
      const r = round()
      r.claimed[0] -= 1
      const res = await call(board.POST as Handler, { key, body: r })
      expect(res.status).toBe(422)
      expect(res.j.posted).toBe(false)
      expect(await sql`select * from weekly_entries`).toHaveLength(0)
    })

    it("refuses a scripted round", async () => {
      const r = round() as unknown as { trace: { shots: { trace: { samples: number[][] } }[] }; claimed: number[]; fingerprint: string }
      for (const s of r.trace.shots) s.trace.samples.forEach((p, i) => (p[0] = 8 * i))
      const res = await call(board.POST as Handler, { key, body: r })
      expect(res.status).toBe(422)
      expect(res.j.reasons.join(" ")).toMatch(/apart/)
    })

    it("posts a real round with the score the server worked out, once", async () => {
      const r = round()
      const res = await call(board.POST as Handler, { key, body: r })
      expect(res.j.reasons).toEqual([])
      expect(res.status).toBe(201)
      expect(res.j.posted).toBe(true)
      expect(res.j.rank).toBe(1)
      expect(res.j.total).toBe(r.claimed.reduce((a, b) => a + b, 0))
      expect(res.j.fingerprint).toBe(r.fingerprint)

      // The server's re-sim and the browser agree on every hole.
      const [row] = await sql`select week, course, total, scores, fingerprint from weekly_entries`
      expect(row).toMatchObject({ week: "2026-W10", course: r.trace.course, total: res.j.total, fingerprint: r.fingerprint })
      expect(row.scores).toEqual(r.claimed)

      const again = await call(board.POST as Handler, { key, body: round() })
      expect(again.status).toBe(409)
      expect(again.j.error).toMatch(/already posted a card for 2026-W10/)
    })

    it("won't take the same swings under a second name", async () => {
      const res = await call(board.POST as Handler, { key: other, body: round() })
      expect(res.status).toBe(409)
      expect(res.j.error).toMatch(/already on the board under another name/)
    })

    it("reads the board in order, and marks your own card", async () => {
      // A second, worse card for the same week, written directly: the fixture is one round.
      const [p] = await sql`select id from players where name = 'Kit Arbuthnot'`
      await sql`insert into weekly_entries (player_id, week, course, total, to_par, scores, fingerprint, sim_version)
                values (${p.id}, '2026-W10', 'gannet-head', 60, 24, ${[7, 7, 7, 7, 7, 7, 6, 6, 6]}, 'f00d', 1)`
      const anon = await call(board.GET as Handler, { path: "/api/leaderboard?week=2026-W10" })
      expect(anon.status).toBe(200)
      expect(anon.j.entries.map((e: { name: string }) => e.name)).toEqual(["Morven Tait", "Kit Arbuthnot"])
      expect(anon.j.entries.map((e: { rank: number }) => e.rank)).toEqual([1, 2])
      expect(anon.j.entries.some((e: { you: boolean }) => e.you)).toBe(false)
      const mine = await call(board.GET as Handler, { key, path: "/api/leaderboard?week=2026-W10" })
      expect(mine.j.entries[0].you).toBe(true)
      // This week's board by default, from the same clock.
      expect((await call(board.GET as Handler, { path: "/api/leaderboard" })).j.week).toBe("2026-W10")
      expect((await call(board.GET as Handler, { path: "/api/leaderboard?week=soon" })).status).toBe(400)
    })

    it("keeps the swings only until a week after the board closes, and the score after that", async () => {
      const holds = async () => (await call(account.GET as Handler, { key })).j.holds
      expect(await holds()).toMatchObject({ cards: 1, traces: 1 })
      const [t] = await sql`select expires_at from weekly_traces`
      expect(new Date(t.expires_at).toISOString()).toBe("2026-03-16T00:00:00.000Z")

      // The daily job answers only to the scheduler.
      process.env.CRON_SECRET = "test-cron-secret"
      expect((await call(cron.GET as Handler)).status).toBe(401)
      at("2026-03-15T23:00:00Z")
      const run = async () => {
        const res = await cron.GET(new Request("http://magnus.test/api/cron/purge", { headers: { authorization: "Bearer test-cron-secret" } }))
        return { status: res.status, j: await res.json() }
      }
      expect(await run()).toEqual({ status: 200, j: { ok: true, deleted: 0 } })
      at("2026-03-16T00:00:01Z")
      expect(await run()).toEqual({ status: 200, j: { ok: true, deleted: 1 } })
      delete process.env.CRON_SECRET
      expect(await holds()).toMatchObject({ cards: 1, traces: 0 })
    })
  })

  it("deletes your server traces on request and leaves your scores", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    at(fx.date)
    const key = await mkPlayer("Trace Deleter")
    // Give this player a card with a trace, written directly.
    const [p] = await sql`select id from players where name = 'Trace Deleter'`
    const [e] = await sql`insert into weekly_entries (player_id, week, course, total, to_par, scores, fingerprint, sim_version)
                          values (${p.id}, '2026-W10', 'gannet-head', 40, 4, ${[4, 4, 5, 4, 5, 4, 5, 4, 5]}, 'beef', 1) returning id`
    await sql`insert into weekly_traces (entry_id, trace, expires_at) values (${e.id}, ${sql.json({ shots: [] })}, '2026-03-16')`
    expect((await call(traces.DELETE as Handler, { method: "DELETE" })).status).toBe(401)
    const r = await call(traces.DELETE as Handler, { method: "DELETE", key })
    expect(r).toEqual({ status: 200, j: { ok: true, deleted: 1 } })
    expect(await sql`select * from weekly_traces where entry_id = ${e.id}`).toHaveLength(0)
    expect(await sql`select * from weekly_entries where id = ${e.id}`).toHaveLength(1)
  })

  describe("cloud saves", () => {
    let key: string
    let stranger: string
    const career = newCareer({ name: "Ailsa Brodie", country: "Scotland", seed: 41 })
    const record = { id: career.id, career, played: { "nat-am": [72, null] }, updated: 1 }
    beforeAll(async () => {
      key = await mkPlayer("Saver")
      stranger = await mkPlayer("Stranger")
    })

    it("backs up a career and gives it back unchanged", async () => {
      const put = await call(save.PUT as Handler, { method: "PUT", key, id: career.id, body: record })
      expect(put.status).toBe(200)
      const list = await call(saves.GET as Handler, { key })
      expect(list.j.saves).toHaveLength(1)
      expect(list.j.saves[0]).toMatchObject({ id: career.id, name: "Ailsa Brodie", season: career.season, week: career.week })
      const got = await call(save.GET as Handler, { key, id: career.id })
      expect(got.j.save).toEqual(record)
      // Backing up again replaces it.
      const later = { ...record, career: { ...career, week: career.week + 1 } }
      await call(save.PUT as Handler, { method: "PUT", key, id: career.id, body: later })
      expect((await call(save.GET as Handler, { key, id: career.id })).j.save.career.week).toBe(career.week + 1)
    })

    it("keeps each player's saves to that player", async () => {
      expect((await call(save.GET as Handler, { key: stranger, id: career.id })).status).toBe(404)
      expect((await call(saves.GET as Handler, { key: stranger })).j.saves).toEqual([])
      expect((await call(save.DELETE as Handler, { method: "DELETE", key: stranger, id: career.id })).j.deleted).toBe(0)
      expect((await call(save.GET as Handler, { id: career.id })).status).toBe(401)
    })

    it("refuses what isn't a career save", async () => {
      const bad = [
        { ...record, id: "career-other" },
        { ...record, career: { ...career, v: 2 } },
        { id: career.id },
      ]
      for (const body of bad) expect((await call(save.PUT as Handler, { method: "PUT", key, id: career.id, body })).status).toBe(400)
      expect((await call(save.GET as Handler, { key, id: "../../etc" })).status).toBe(400)
      const huge = { ...record, career: { ...career, ledger: Array.from({ length: 250_000 }, (_, i) => i) } }
      const r = await call(save.PUT as Handler, { method: "PUT", key, id: career.id, body: huge })
      expect(r.status).toBe(413)
    })

    it("deletes a backup", async () => {
      const r = await call(save.DELETE as Handler, { method: "DELETE", key, id: career.id })
      expect(r.j.deleted).toBe(1)
      expect((await call(save.GET as Handler, { key, id: career.id })).status).toBe(404)
    })
  })

  it("deletes an account and everything under it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    at(fx.date)
    const key = await mkPlayer("Leaving Soon")
    const career = newCareer({ name: "Leaving Soon", country: "Wales", seed: 9 })
    await call(save.PUT as Handler, { method: "PUT", key, id: career.id, body: { id: career.id, career, played: {}, updated: 1 } })
    const [p] = await sql`select id from players where name = 'Leaving Soon'`
    const [e] = await sql`insert into weekly_entries (player_id, week, course, total, to_par, scores, fingerprint, sim_version)
                          values (${p.id}, '2026-W10', 'gannet-head', 41, 5, ${[5, 4, 5, 4, 5, 4, 5, 4, 5]}, 'cafe', 1) returning id`
    await sql`insert into weekly_traces (entry_id, trace, expires_at) values (${e.id}, ${sql.json({ shots: [] })}, '2026-03-16')`

    const r = await call(account.DELETE as Handler, { method: "DELETE", key })
    expect(r).toEqual({ status: 200, j: { ok: true, deleted: { cards: 1, saves: 1, traces: 1 } } })
    expect((await call(account.GET as Handler, { key })).status).toBe(401)
    expect(await sql`select * from players where id = ${p.id}`).toHaveLength(0)
    expect(await sql`select * from cloud_saves where player_id = ${p.id}`).toHaveLength(0)
    expect(await sql`select * from weekly_entries where player_id = ${p.id}`).toHaveLength(0)
    expect(await sql`select * from weekly_traces where entry_id = ${e.id}`).toHaveLength(0)
  })

  it("checking a round still says it isn't posted", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    at(fx.date)
    const res = await verify(new Request("http://magnus.test/api/verify", { method: "POST", body: JSON.stringify(round()) }))
    const v = await res.json()
    expect(res.status).toBe(200)
    expect(v.leaderboard).toEqual({ saved: false, reason: expect.stringMatching(/player key/) })
  })
})
