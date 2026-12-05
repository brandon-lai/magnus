import { readFileSync } from "node:fs"
import { join } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { Sim } from "@/lib/sim/wasm"
import {
  advance, calendar, COURSE_NAME, entryCheck, enter, ME, newCareer, PARS, rankingPoints, RULESETS, simmedPar, standings, turnPro, venue,
  type Career, type CourseId, type Golfer,
} from "@/lib/career/engine"
import { BLOCKED_NAMES } from "./fixtures/blocked-sample"

let sim: Sim
let field: Golfer[]

beforeAll(async () => {
  sim = await Sim.load(readFileSync(join(__dirname, "../public/sim/magnus_sim.wasm")))
  field = sim.call<Golfer[]>({ cmd: "field", seed: 2028, country: "United States" })
})

/** Sim a season: enter whatever is open on the way, in sim mode, and play nothing. */
function season(c: Career, pick: (c: Career) => Career = (x) => x) {
  const start = c.season
  let guard = 0
  while (c.season === start && !c.exit && guard++ < 60) {
    c = pick(c)
    const out = advance(c, sim, field)
    expect(out.needsPlay).toBeUndefined()
    c = out.career
  }
  return c
}

const enterOpen = (c: Career) => {
  for (const s of calendar(c)) {
    if (s.week < c.week || s.week > c.week + 10) continue
    if (entryCheck(c, s).ok) c = enter(c, s.key, "sim")
  }
  return c
}

describe("career", () => {
  it("starts where the PRD says: 17, a handicap, a used bag, no ranking", () => {
    const c = newCareer({ name: "Test Player", country: "United States", seed: 1 })
    expect(c.age).toBe(17)
    expect(c.fitted).toBe(false)
    expect(c.handicap).toBe(RULESETS["2028"].start.handicap_index)
    expect(c.ledger).toEqual([])
  })

  it("the field is 3,000+ named golfers and none is a real professional", () => {
    expect(field.length).toBeGreaterThanOrEqual(3000)
    const names = new Set(field.map((g) => `${g.first} ${g.last}`.toLowerCase()))
    for (const n of BLOCKED_NAMES) expect(names.has(n)).toBe(false)
  })

  it("closes events for the reasons the ruleset gives, in words", () => {
    const c = newCareer({ name: "Test Player", country: "United States", seed: 1 })
    const nat = calendar(c).find((s) => s.event.id === "nat-am")!
    expect(entryCheck(c, nat).via).toBe("qualifier")
    const harbour = calendar(c).find((s) => s.event.id === "harbour-am")!
    expect(entryCheck(c, harbour).reasons.join(" ")).toMatch(/invitation/i)
    const college = calendar(c).find((s) => s.event.id === "college-event")!
    expect(entryCheck(c, college).reasons).toContain("For college team players.")
    const broke = { ...c, money: 10 }
    expect(entryCheck(broke, calendar(c).find((s) => s.event.id === "state-am")!).reasons.join(" ")).toMatch(/Costs \$/)
  })

  it("a scripted season runs to its end: results, a ranking, money spent, a new season", () => {
    let c = newCareer({ name: "Test Player", country: "United States", seed: 7 })
    const t0 = performance.now()
    c = season(c, enterOpen)
    const ms = performance.now() - t0
    expect(c.season).toBe(2)
    expect(c.age).toBe(18)
    expect(c.results.length).toBeGreaterThan(3)
    expect(c.results.every((r) => r.field >= 2 && r.pos >= 1)).toBe(true)
    // The world ranking is built from every simulated event, not only yours.
    const ranked = rankingPoints(c.ledger, 52)
    expect(ranked.size).toBeGreaterThan(400)
    // Simming holds your handicap: only played rounds move it.
    expect(Math.abs(c.handicap - 1.8)).toBeLessThan(0.05)
    expect(c.news.some((n) => /Season 1 is over/.test(n.text))).toBe(true)
    expect(ms).toBeLessThan(20000)
  })

  it("a played event waits for your rounds, and your scores count as played", () => {
    let c = newCareer({ name: "Test Player", country: "United States", seed: 3 })
    const club = calendar(c).find((s) => s.event.id === "club-champ")!
    c = enter(c, club.key, "all")
    while (c.week < club.week) c = advance(c, sim, field).career
    const wait = advance(c, sim, field)
    expect(wait.needsPlay).toEqual({ key: club.key, mode: "all", rounds: 3 })
    const out = advance(c, sim, field, { [club.key]: [66, 67, 65] })
    const r = out.career.results.at(-1)!
    expect(r.rounds).toEqual([66, 67, 65])
    expect(r.mode).toBe("all")
    expect(r.pos).toBeLessThanOrEqual(5)
    // Played rounds well under your index pull it down.
    expect(out.career.handicap).toBeLessThan(c.handicap)
    expect(out.career.fatigue).toBeGreaterThan(c.fatigue)
  })

  // Canada has short name lists that the ranked field nearly uses up, so its club golfers
  // need CLUB_NAMES; without them a Canadian's club had seven members.
  it.each(["United States", "Canada"])("a new golfer's club championship is a club field, not a national one (%s)", (country) => {
    // Drawn from the ranked amateurs alone, leaning to the best, a new 1.8 golfer simmed
    // last at their own club, behind winners six under a round.
    const field = sim.call<Golfer[]>({ cmd: "field", seed: 2028, country })
    const finish: number[] = []
    const winner: number[] = []
    for (let seed = 1; seed <= 8; seed++) {
      let c = newCareer({ name: "Test Player", country, seed })
      const club = calendar(c).find((s) => s.event.id === "club-champ")!
      c = enter(c, club.key, "sim")
      while (c.week <= club.week) {
        const out = advance(c, sim, field)
        const lines = out.boards.find((b) => b.slot.key === club.key)?.board.lines
        if (lines) {
          finish.push(lines.find((l) => l.id === ME)!.pos / lines.length)
          const w = lines.find((l) => l.pos === 1)!
          winner.push(w.to_par / w.rounds.length)
          const others = lines.filter((l) => l.id !== ME).map((l) => field[l.id])
          expect(others.filter((g) => g.tier === "club").length).toBeGreaterThan(others.length / 2)
          expect(others.every((g) => g.country === country)).toBe(true)
        }
        c = out.career
      }
    }
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]
    expect(finish.length).toBe(8)
    expect(median(finish)).toBeGreaterThan(0.1)
    expect(median(finish)).toBeLessThan(0.6)
    expect(median(winner)).toBeGreaterThan(-3)
    expect(median(winner)).toBeLessThan(1)
  })

  it("club golfers play local events and nothing else", () => {
    expect(field.every((g, i) => g.id === i)).toBe(true)
    const isClub = (id: number) => id !== ME && field[id].tier === "club"
    let c = newCareer({ name: "Test Player", country: "United States", seed: 7 })
    let local = 0
    while (c.season === 1) {
      const out = advance(c, sim, field)
      for (const { slot, board } of out.boards) {
        const n = board.lines.filter((l) => isClub(l.id)).length
        if (slot.event.tier === "local") local += n
        else expect(n, slot.event.name).toBe(0)
      }
      c = out.career
    }
    expect(local).toBeGreaterThan(300)
  })

  it("the leaderboard mid-event shows the scores the final board will", () => {
    let c = newCareer({ name: "Test Player", country: "United States", seed: 3 })
    const club = calendar(c).find((s) => s.event.id === "club-champ")!
    c = enter(c, club.key, "all")
    while (c.week < club.week) c = advance(c, sim, field).career
    const st = standings(c, sim, field, { [club.key]: [66] }, club.key, 1)!
    const final = advance(c, sim, field, { [club.key]: [66, 67, 65] }).boards.find((b) => b.slot.key === club.key)!.board
    expect(st.rows.length).toBe(final.lines.length)
    expect(st.rows.find((r) => r.id === ME)!.to_par).toBe(66 - 72)
    for (const r of st.rows) {
      expect(r.to_par).toBe(final.lines.find((l) => l.id === r.id)!.rounds[0] - 72)
      expect(r.pos).toBe(1 + st.rows.filter((u) => u.to_par < r.to_par).length)
    }
    expect(standings(c, sim, field, {}, "no-such-event@1", 1)).toBeNull()
    expect(st.final).toBe(false)
    expect(standings(c, sim, field, { [club.key]: [66, 67, 65] }, club.key, 3)!.final).toBe(true)
  })

  it("turning pro ends the amateur career with the stage you earned", () => {
    const c = turnPro(newCareer({ name: "Test Player", country: "United States", seed: 1 }))
    expect(c.exit?.id).toBe("card_school")
    expect(c.exit?.detail).toMatch(/pre-qualifying/)
    expect(advance(c, sim, field).career).toBe(c)
  })

  it("you are never in the generated field", () => {
    expect(field.some((g) => g.id === ME)).toBe(false)
  })

  it("every event is played on a real course, whose pars the engine knows", () => {
    for (const [id, pars] of Object.entries(PARS)) {
      const spec = JSON.parse(readFileSync(join(__dirname, `../data/courses/${id}.json`), "utf8"))
      expect(spec.holes.map((h: { par: number }) => h.par)).toEqual(pars)
      expect(spec.name).toBe(COURSE_NAME[id as CourseId])
    }
    const slots = calendar(newCareer({ name: "Test Player", country: "United States", seed: 5 }))
    expect(new Set(slots.map((s) => venue(s)))).toEqual(new Set(Object.keys(PARS)))
    // Pressure mode sims holes 1 to 15 against that course's par for them, not a flat 60.
    expect(Object.keys(PARS).map((id) => simmedPar(id as CourseId))).toEqual([60, 59, 61])
  })
})
