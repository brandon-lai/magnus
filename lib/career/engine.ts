// The amateur career: a season of weeks, read from the ruleset file. Eligibility, fees,
// travel, school terms and the ways out all come from data/rulesets/*.json; this file
// only applies them. The field and every event run in the Rust sim (field.rs, event.rs).
//
// Modelling choices here, not measurements (each recorded in the README):
// - a golfer's handicap index is the score they average on a championship setup, less
//   the course rating (par + 1) and about one spread (best 8 of 20 sit that far below
//   the mean): index = skill − 1 − 0.97 · spread;
// - your simmed rounds come from your own index, so simming never improves it. Only
//   rounds you play move your handicap: your hands are the skill.

import r2026 from "@/data/rulesets/2026-classic.json"
import r2028 from "@/data/rulesets/2028.json"

export type RulesetId = "2028" | "2026-classic"
export type Travel = "home" | "region" | "national" | "abroad"
export type Mode = "all" | "pressure" | "sim"

export type Entry = {
  max_handicap?: number
  max_age?: number
  min_age?: number
  handicap_under?: number
  or_handicap_under?: number
  or_qualifier?: boolean
  ranking_top?: number
  invitation?: boolean
  college?: boolean
  selection?: string
  status_any?: string[]
  advanced_from?: string
}

export type RuleEvent = {
  id: string
  tier: string
  name: string
  weeks: number[]
  rounds: number
  field: number
  cut: number | null
  fee: number
  travel: Travel
  entry: Entry
  points: number
  deadline_weeks: number
  match_play_after?: number
  team?: boolean
  odd_years_only?: boolean
  advance?: number
  prize?: string
  fast_track_win?: number
  fast_track_selection?: number
  /** Local events: the share of the field that comes from the ranked golfers; club golfers fill the rest. */
  ranked_share?: number
}

export type Exit = { id: string; name: string; rule: string; threshold?: number; check: Record<string, unknown> }

export type Ruleset = {
  id: string
  version: string
  label: string
  about: string
  start: { age: number; handicap_index: number; money: number; bag: string }
  season: {
    weeks: number
    school_terms: [number, number][]
    summer: [number, number]
    fatigue: { per_event_round: number; rest_week_recovery: number }
    travel: Record<Travel, number>
  }
  tiers: { id: string; name: string; gives: string[] }[]
  events: RuleEvent[]
  ranking: { name: string; window_weeks: number; about: string }
  exits: Exit[]
}

export const RULESETS: Record<RulesetId, Ruleset> = {
  "2028": r2028 as unknown as Ruleset,
  "2026-classic": r2026 as unknown as Ruleset,
}

export type Golfer = {
  id: number
  first: string
  last: string
  country: string
  age: number
  /** "club": an unranked member of your own country's clubs, who plays only local events. */
  tier: "junior" | "college" | "elite" | "mid_am" | "club"
  skill: number
  spread: number
  speed: number
  tempo: number
  miss: string
  composure: number
}

export type Line = { id: number; rounds: number[]; total: number; to_par: number; pos: number; tied: boolean; made_cut: boolean; matches_won: number; points: number }
export type Board = { event: string; lines: Line[]; winner: number; cut_line: number | null; matches: { stage: number; a: number; b: number; winner: number }[]; strength: number }

export type Result = {
  season: number
  week: number
  event: string
  name: string
  mode: Mode
  pos: number
  tied: boolean
  field: number
  to_par: number
  rounds: number[]
  made_cut: boolean
  points: number
  /** The top of the leaderboard and your neighbours, for the results screen. */
  board: { id: number; pos: number; tied: boolean; to_par: number; made_cut: boolean }[]
}

export type Career = {
  v: 1
  id: string
  ruleset: RulesetId
  seed: number
  name: string
  country: string
  season: number
  week: number
  age: number
  handicap: number
  diffs: number[]
  money: number
  fatigue: number
  driverMph: number
  composure: number
  fitted: boolean
  team: { caddie: boolean; coach: boolean; trainer: boolean }
  path: "school" | "college" | "independent"
  collegeYear: number
  offer: boolean
  absences: Record<string, number>
  entries: { key: string; mode: Mode }[]
  plan: "rest" | "work"
  results: Result[]
  /** Every ranking result in the world: [golfer id, absolute week, points × 100]. */
  ledger: number[]
  meetings: Record<number, number>
  advanced: string[]
  honours: string[]
  fastTrack: { rank: number; wins: number; teams: number }
  pending: null | "path"
  exit: null | { id: string; name: string; detail: string; season: number; week: number }
  news: { season: number; week: number; text: string }[]
}

export const ME = 100_000
const SPREAD_BASE = 2.9
const PAR = 72

/** Strokes per round over a championship setup, by tier (ours: club setups play easier). */
const SETUP: Record<string, number> = { local: -1.0, junior: -0.5, college: 0, elite: 0.5, team: 0.5, midam: 0, open_q: 1.0 }

/** What the team costs (ours: typical amateur prices, not from the PRD). */
export const TEAM = {
  caddie: { cost: "$150 an away event", label: "Caddie", gives: "A club and what it plays today, and green reads, on the course; about 0.3 a round in simmed rounds." },
  coach: { cost: "$60 a week", label: "Coach", gives: "Reads your miss after every played round; steadier simmed rounds." },
  trainer: { cost: "$45 a week", label: "Trainer", gives: "Club speed from fitness, and fatigue that clears faster." },
} as const
const CADDIE_PER_EVENT = 150
const COACH_PER_WEEK = 60
const TRAINER_PER_WEEK = 45
export const FITTING_COST = 1600
export const WORK_PAY = 350
export const SEASON_SUPPORT = 1500

export const indexOf = (g: Pick<Golfer, "skill" | "spread">) => g.skill - 1 - 0.97 * g.spread
const skillOf = (index: number, spread: number) => index + 1 + 0.97 * spread

export const absWeek = (season: number, week: number) => (season - 1) * 52 + week

// A small seeded hash for choices made outside the sim (who enters what).
function h32(...xs: number[]) {
  let h = 0x811c9dc5
  for (const x of xs) {
    h ^= x >>> 0
    h = Math.imul(h, 0x01000193) >>> 0
    h ^= h >>> 15
  }
  return h >>> 0
}
const unit = (...xs: number[]) => (h32(...xs) + 0.5) / 4294967296
const gauss = (...xs: number[]) => Math.sqrt(-2 * Math.log(unit(...xs, 1))) * Math.cos(2 * Math.PI * unit(...xs, 2))
const strHash = (s: string) => h32(...[...s].map((ch) => ch.charCodeAt(0)))

export const fmtIndex = (x: number) => (x < 0 ? `+${(-x).toFixed(1)}` : x.toFixed(1))
export const toPar = (x: number) => (x === 0 ? "E" : x > 0 ? `+${x}` : `\u2212${-x}`)
export const money = (x: number) => `$${Math.round(x).toLocaleString("en-US")}`

export function newCareer(o: { name: string; country: string; ruleset?: RulesetId; seed?: number; id?: string }): Career {
  const ruleset = o.ruleset ?? "2028"
  const r = RULESETS[ruleset]
  const seed = o.seed ?? Math.floor(Math.random() * 2 ** 31)
  return {
    v: 1,
    id: o.id ?? `career-${seed}`,
    ruleset,
    seed,
    name: o.name,
    country: o.country,
    season: 1,
    week: 1,
    age: r.start.age,
    handicap: r.start.handicap_index,
    diffs: Array(20).fill(r.start.handicap_index),
    money: r.start.money,
    fatigue: 0,
    driverMph: 104,
    composure: 0.3,
    fitted: r.start.bag !== "used",
    team: { caddie: false, coach: false, trainer: false },
    path: "school",
    collegeYear: 0,
    offer: false,
    absences: {},
    entries: [],
    plan: "rest",
    results: [],
    ledger: [],
    meetings: {},
    advanced: [],
    honours: [],
    fastTrack: { rank: 0, wins: 0, teams: 0 },
    pending: null,
    exit: null,
    news: [{ season: 1, week: 1, text: `Season one. You’re ${r.start.age}, in your last year of school, with a ${fmtIndex(r.start.handicap_index)} handicap, a used bag and no ranking.` }],
  }
}

export type Slot = { key: string; event: RuleEvent; week: number }

/** This season's events, week by week. */
export function calendar(c: Pick<Career, "ruleset" | "season">): Slot[] {
  const r = RULESETS[c.ruleset]
  const out: Slot[] = []
  for (const e of r.events) {
    if (e.odd_years_only && c.season % 2 === 0) continue
    for (const w of e.weeks) out.push({ key: `${e.id}@${w}`, event: e, week: w })
  }
  return out.sort((a, b) => a.week - b.week || b.event.points - a.event.points)
}

// Placeholder names in the ruleset, filled with invented places (ours, none real). Your home
// county, state and conference stay the same all career; schools and circuit stops vary.
const PLACES = {
  county: ["Harlan", "Ashby", "Marlow", "Redfield", "Easton", "Whitcombe"],
  state: ["Lakeland", "Bayshore", "Highland", "Prairie", "Tidewater", "Pinecrest"],
  conference: ["Lakeshore", "High Plains", "Tidewater", "Granite"],
  school: ["Halvorsen", "Ridgemont", "Calder Point", "Weyland", "Ostrander", "Penhallow", "Tamsin Bay", "Corriveau"],
  stop: ["Spring", "Midsummer", "Harvest", "Lowcountry", "Canyon", "Lakes", "Heartland", "Coastal"],
} as const
export const title = (e: RuleEvent, c: Pick<Career, "country" | "seed">, week = 0) =>
  e.name.replace(/\{(\w+)\}/g, (_, k: string) => {
    if (k === "club") return c.country === "United States" ? "Harrow Creek" : "Kestrel Park"
    const list = PLACES[k as keyof typeof PLACES]
    if (!list) return k
    const varies = k === "school" || k === "stop"
    return list[h32(c.seed, strHash(k), varies ? week : 0) % list.length]
  })

// ---------------------------------------------------------------- the ranking

export function rankingPoints(ledger: number[], now: number): Map<number, number> {
  const pts = new Map<number, number>()
  for (let i = 0; i < ledger.length; i += 3) {
    const age = now - ledger[i + 1]
    if (age < 0 || age >= 104) continue
    // In full for a year, then fading to nothing over the second (the ruleset's rule).
    const w = age < 52 ? 1 : (104 - age) / 52
    pts.set(ledger[i], (pts.get(ledger[i]) ?? 0) + (ledger[i + 2] / 100) * w)
  }
  return pts
}

export function ranking(c: Pick<Career, "ledger" | "season" | "week">): { id: number; points: number }[] {
  const pts = rankingPoints(c.ledger, absWeek(c.season, c.week))
  return [...pts.entries()].filter(([, p]) => p > 0).map(([id, points]) => ({ id, points })).sort((a, b) => b.points - a.points || a.id - b.id)
}

export function myRank(c: Pick<Career, "ledger" | "season" | "week">): number | null {
  const i = ranking(c).findIndex((r) => r.id === ME)
  return i < 0 ? null : i + 1
}

// ---------------------------------------------------------------- eligibility

const ageNow = (g: Golfer, season: number) => g.age + season - 1
const isCollege = (g: Golfer, season: number) => g.tier === "college" && ageNow(g, season) <= 23
const awayInTerm = (c: Career, e: RuleEvent) => c.path !== "independent" && (e.travel === "national" || e.travel === "abroad") && !(c.path === "college" && e.tier === "college")

function termOf(r: Ruleset, week: number) {
  return r.season.school_terms.findIndex(([a, b]) => week >= a && week <= b)
}

export type Check = { ok: boolean; reasons: string[]; cost: number; via?: "qualifier" }

/** Can you enter this slot now? Every reason it's closed, in words. */
export function entryCheck(c: Career, slot: Slot): Check {
  const r = RULESETS[c.ruleset]
  const e = slot.event
  const en = e.entry
  const reasons: string[] = []
  const rank = myRank(c)
  const college = c.path === "college"
  const cost = (college && e.tier === "college" ? 0 : e.fee + r.season.travel[e.travel]) + (c.team.caddie && e.travel !== "home" ? CADDIE_PER_EVENT : 0)
  let via: Check["via"]
  if (c.exit) reasons.push("Your amateur career is over.")
  if (en.selection) reasons.push("By selection only: the selectors pick from the ranking.")
  if (slot.week < c.week) reasons.push("This week has passed.")
  else if (slot.week - c.week < e.deadline_weeks) reasons.push(`Entries closed ${e.deadline_weeks} week${e.deadline_weeks === 1 ? "" : "s"} before.`)
  if (c.entries.some((x) => x.key === slot.key)) reasons.push("You’re entered.")
  else if (c.entries.some((x) => Number(x.key.split("@")[1]) === slot.week)) reasons.push("You’re entered elsewhere that week.")
  if (en.max_age !== undefined && c.age > en.max_age) reasons.push(`For ${en.max_age} and under.`)
  if (en.min_age !== undefined && c.age < en.min_age) reasons.push(`For ${en.min_age} and over.`)
  if (en.college && !college) reasons.push("For college team players.")
  if (en.max_handicap !== undefined && c.handicap > en.max_handicap) reasons.push(`Needs a handicap of ${fmtIndex(en.max_handicap)} or better (yours: ${fmtIndex(c.handicap)}).`)
  const orHcp = en.or_handicap_under !== undefined && c.handicap < en.or_handicap_under
  if (en.handicap_under !== undefined && c.handicap >= en.handicap_under) {
    if (en.or_qualifier) via = "qualifier"
    else if (!orHcp) reasons.push(`Needs a handicap under ${fmtIndex(en.handicap_under)} (yours: ${fmtIndex(c.handicap)}).`)
  }
  if (en.ranking_top !== undefined && !orHcp && (rank === null || rank > en.ranking_top)) {
    reasons.push(`${en.invitation ? "By invitation, to the" : "Needs a"} top ${en.ranking_top} in the ranking (yours: ${rank ?? "unranked"}).`)
  }
  if (en.status_any) {
    const any = en.status_any.some((s) => {
      const [k, v] = s.split(":")
      if (k === "ranking_top") return rank !== null && rank <= Number(v)
      if (k === "handicap_under") return c.handicap < Number(v)
      if (k === "jgc_points") return c.results.some((x) => x.event === "jgc-open" && x.points > 0)
      return false
    })
    if (!any) reasons.push("Needs junior circuit points, a top-600 ranking or a handicap under 1.0.")
  }
  if (en.advanced_from && !c.advanced.includes(`${en.advanced_from}@${c.season}`)) reasons.push("Only for players who came through local qualifying.")
  if (cost > c.money) reasons.push(`Costs ${money(cost)} with travel; you have ${money(c.money)}.`)
  const term = termOf(r, slot.week)
  if (term >= 0 && awayInTerm(c, e) && (c.absences[`${c.season}:${term}`] ?? 0) >= 3) reasons.push("No school absences left this term (3 used).")
  return { ok: reasons.length === 0, reasons, cost, via }
}

// ---------------------------------------------------------------- your actions

export function enter(c: Career, key: string, mode: Mode): Career {
  const slot = calendar(c).find((s) => s.key === key)
  if (!slot) throw new Error("No such event this season.")
  const chk = entryCheck(c, slot)
  if (!chk.ok) throw new Error(chk.reasons[0])
  const r = RULESETS[c.ruleset]
  const next = structuredClone(c)
  next.money -= chk.cost
  next.entries.push({ key, mode })
  const term = termOf(r, slot.week)
  if (term >= 0 && awayInTerm(c, slot.event)) next.absences[`${c.season}:${term}`] = (next.absences[`${c.season}:${term}`] ?? 0) + 1
  next.news.push({ season: c.season, week: c.week, text: `Entered the ${title(slot.event, c, slot.week)}, week ${slot.week}${chk.via === "qualifier" ? ", through sectional qualifying" : ""}. ${money(chk.cost)} paid.` })
  return next
}

/** Withdraw before the deadline and the fee comes back; travel doesn't. */
export function withdraw(c: Career, key: string): Career {
  const slot = calendar(c).find((s) => s.key === key)
  const next = structuredClone(c)
  next.entries = next.entries.filter((x) => x.key !== key)
  if (slot && slot.week - c.week >= slot.event.deadline_weeks) next.money += slot.event.fee
  return next
}

export function setMode(c: Career, key: string, mode: Mode): Career {
  const next = structuredClone(c)
  for (const x of next.entries) if (x.key === key) x.mode = mode
  return next
}

export function setPlan(c: Career, plan: Career["plan"]): Career {
  return { ...c, plan }
}

export function hire(c: Career, who: keyof Career["team"], on: boolean): Career {
  const next = structuredClone(c)
  next.team[who] = on
  return next
}

export function buyFitting(c: Career): Career {
  if (c.fitted) return c
  if (c.money < FITTING_COST) throw new Error(`A fitting costs ${money(FITTING_COST)}.`)
  const next = structuredClone(c)
  next.money -= FITTING_COST
  next.fitted = true
  next.news.push({ season: c.season, week: c.week, text: "Fitted for a new bag: heads and shafts matched to your speed. Off-centre strikes lose less." })
  return next
}

export function choosePath(c: Career, path: "college" | "independent"): Career {
  const next = structuredClone(c)
  next.path = path === "college" && c.offer ? "college" : "independent"
  next.collegeYear = next.path === "college" ? 1 : 0
  next.pending = null
  next.news.push({ season: c.season, week: c.week, text: next.path === "college" ? "You’ve signed with a college team: college events are free, and the Varsity Route opens." : "You’re playing on your own. The Global Amateur Pathway is your road." })
  return next
}

/** The sim player you swing as: what fitness, fitting and experience give. Never the hands. */
export function player(c: Career) {
  return { body: { driver_mph: c.driverMph, composure: c.composure, fatigue: c.fatigue }, kit: { fit: c.fitted ? 1 : 0 }, left_handed: false }
}

// ---------------------------------------------------------------- the week

export type Sim = { call<T>(cmd: { cmd: string } & Record<string, unknown>): T }
export type Played = Record<string, (number | null)[]>
export type WeekOut = { career: Career; boards: { slot: Slot; board: Board }[]; needsPlay?: { key: string; mode: Mode; rounds: number } }

export function specOf(e: RuleEvent) {
  const match = e.match_play_after !== undefined
  return {
    id: e.id,
    rounds: match ? e.match_play_after! : e.rounds,
    par: PAR,
    difficulty: SETUP[e.tier] ?? 0,
    cut: match ? null : e.cut,
    cut_after: 2,
    match_play: match,
    bracket: match ? (e.cut ?? 64) : 64,
    points: e.points,
  }
}

function entrantsFor(c: Career, slot: Slot, field: Golfer[], busy: Set<number>, ranks: Map<number, number>, advanced: Map<string, number[]>): Golfer[] {
  const e = slot.event
  const en = e.entry
  const season = c.season
  const local = e.tier === "local"
  const pool = field.filter((g) => {
    if (busy.has(g.id)) return false
    if (g.tier === "club" && !local) return false
    const a = ageNow(g, season)
    if (en.max_age !== undefined && a > en.max_age) return false
    if (en.min_age !== undefined && a < en.min_age) return false
    if (en.college && !isCollege(g, season)) return false
    if (en.advanced_from) return (advanced.get(`${en.advanced_from}@${season}`) ?? []).includes(g.id)
    const hcp = indexOf(g)
    const rank = ranks.get(g.id) ?? Infinity
    const orHcp = en.or_handicap_under !== undefined && hcp < en.or_handicap_under
    if (en.max_handicap !== undefined && hcp > en.max_handicap) return false
    // Qualifiers let in golfers a little above the line; nobody far above it.
    if (en.handicap_under !== undefined && hcp >= en.handicap_under + (en.or_qualifier ? 1.5 : 0) && !orHcp) return false
    if (en.ranking_top !== undefined && rank > en.ranking_top && !orHcp) return false
    if (en.status_any && !(rank <= 600 || hcp < 1.0 || g.tier === "junior")) return false
    return true
  })
  if (en.selection) {
    const [kind, n, scope] = en.selection.split(":")
    const per = Number(n)
    const eligible = pool.filter((g) => kind !== "varsity_top" || isCollege(g, season))
    const byRank = eligible.sort((a, b) => (ranks.get(a.id) ?? 1e9) - (ranks.get(b.id) ?? 1e9) || a.skill - b.skill)
    if (scope === "nation") {
      const taken = new Map<string, number>()
      return byRank
        .filter((g) => {
          const k = taken.get(g.country) ?? 0
          if (k >= per) return false
          taken.set(g.country, k + 1)
          return true
        })
        .slice(0, e.field)
    }
    return byRank.slice(0, Math.min(e.field, per * 2))
  }
  // Who enters: a seeded draw for each golfer's schedule. Away from home it leans toward
  // better and better-ranked golfers, who chase the bigger events.
  const eh = strHash(e.id)
  const noise = (g: Golfer) => 2.5 * gauss(c.seed, g.id, season, slot.week, eh)
  const key = new Map(pool.map((g) => [g.id, local ? noise(g) : 0.5 * g.skill - (ranks.has(g.id) ? (3000 - Math.min(ranks.get(g.id)!, 3000)) / 1500 : 0) + noise(g)]))
  const byKey = (a: Golfer, b: Golfer) => key.get(a.id)! - key.get(b.id)!
  if (!local) return pool.sort(byKey).slice(0, e.field)
  // Local events are mostly club golfers, as real ones are, and whoever is free that week
  // within the entry limits: the best amateurs are away at bigger events. A field drawn from
  // the ranked golfers alone, leaning to the best of them, was a national field, and put a
  // new 1.8 golfer last at their own club. The rest are ranked golfers from your region,
  // your own country's first. When either group runs short, the other fills the field.
  const region = h32(c.seed, 5) % 6
  const near = pool.filter((g) => g.tier !== "club" && h32(g.id, 99) % 6 === region).sort(byKey)
  const ranked = [...near.filter((g) => g.country === c.country), ...near.filter((g) => g.country !== c.country)]
  const club = pool.filter((g) => g.tier === "club").sort(byKey)
  const fromClub = club.slice(0, e.field - Math.min(ranked.length, Math.round((e.ranked_share ?? 0.25) * e.field)))
  return [...fromClub, ...ranked.slice(0, e.field - fromClub.length)].sort(byKey)
}

const formOf = (c: Career, g: Golfer) => 0.6 * gauss(c.seed, g.id, c.season, 7)

/** You, as an entrant: skill from your handicap, steadier with a coach, a caddie's strokes, fitting, fatigue. */
function meAsEntrant(c: Career, played: (number | null)[]) {
  const spread = (SPREAD_BASE - (c.team.coach ? 0.2 : 0)) * (1 + 0.5 * c.fatigue)
  const skill = skillOf(c.handicap, SPREAD_BASE) - (c.team.caddie ? 0.3 : 0) - (c.fitted ? 0.3 : 0)
  return { id: ME, skill, spread, composure: c.composure, form: 0, played }
}

/** Selected for a team event? Selectors read the ranking. */
function selected(c: Career, slot: Slot, field: Golfer[], ranks: Map<number, number>): boolean {
  const sel = slot.event.entry.selection
  if (!sel) return false
  const [kind, n, scope] = sel.split(":")
  if (kind === "varsity_top" && c.path !== "college") return false
  const mine = ranks.get(ME)
  if (mine === undefined) return false
  const ahead = field.filter((g) => (scope === "nation" ? g.country === c.country : kind !== "varsity_top" || isCollege(g, c.season)) && (ranks.get(g.id) ?? 1e9) < mine).length
  return ahead < Number(n)
}

const rankMap = (ledger: number[], now: number) => {
  const order = [...rankingPoints(ledger, now).entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])
  return new Map(order.map(([id], i) => [id, i + 1]))
}

export function advance(c: Career, sim: Sim, field: Golfer[], played: Played = {}): WeekOut {
  if (c.exit) return { career: c, boards: [] }
  if (c.pending) throw new Error("Choose your path for next season first.")
  const r = RULESETS[c.ruleset]
  const now = absWeek(c.season, c.week)
  const mine = c.entries.find((x) => Number(x.key.split("@")[1]) === c.week)
  if (mine && mine.mode !== "sim") {
    const slot = calendar(c).find((s) => s.key === mine.key)!
    const n = specOf(slot.event).rounds
    const have = played[mine.key] ?? []
    if (have.length < n) return { career: c, boards: [], needsPlay: { key: mine.key, mode: mine.mode, rounds: n } }
  }
  const next = structuredClone(c)
  const ranks = rankMap(c.ledger, now)
  const advanced = new Map<string, number[]>()
  const boards: WeekOut["boards"] = []
  const busy = new Set<number>()
  const week = calendar(c).filter((s) => s.week === c.week).sort((a, b) => b.event.points - a.event.points)
  let roundsPlayed = 0
  for (const slot of week) {
    const e = slot.event
    const golfers = entrantsFor(c, slot, field, busy, ranks, advanced)
    const isMine = mine?.key === slot.key || (!mine && e.entry.selection !== undefined && selected(c, slot, field, ranks))
    const list = isMine ? golfers.slice(0, Math.max(1, e.field - 1)) : golfers
    if (list.length + (isMine ? 1 : 0) < 2) continue
    for (const g of list) busy.add(g.id)
    const entrants = list.map((g) => ({ id: g.id, skill: g.skill, spread: g.spread, composure: g.composure, form: formOf(c, g), played: [] as (number | null)[] }))
    const mePlayed = (played[slot.key] ?? []).map((x) => (x === undefined ? null : x))
    if (isMine) entrants.push(meAsEntrant(next, mePlayed))
    const board = sim.call<Board>({ cmd: "event", spec: specOf(e), entrants, seed: h32(c.seed, c.season, slot.week, strHash(e.id)) })
    boards.push({ slot, board })
    for (const l of board.lines) if (l.points > 0) next.ledger.push(l.id, now, Math.round(l.points * 100))
    if (e.id === "open-local") {
      // Local qualifying sends about the top tenth on to the final stage.
      const ids = board.lines.slice(0, Math.max(6, Math.round(board.lines.length / 10))).map((l) => l.id)
      advanced.set(`open-local@${c.season}`, ids)
      if (ids.includes(ME)) next.advanced.push(`open-local@${c.season}`)
    }
    if (!isMine) continue
    const me = board.lines.find((l) => l.id === ME)!
    const mode: Mode = mine?.key === slot.key ? mine.mode : "sim"
    roundsPlayed += me.rounds.length + board.matches.filter((m) => m.a === ME || m.b === ME).length
    for (const l of board.lines) if (l.id !== ME && Math.abs(l.pos - me.pos) <= 5) next.meetings[l.id] = (next.meetings[l.id] ?? 0) + 1
    const shown = board.lines.filter((l) => l.pos <= 10 || Math.abs(l.pos - me.pos) <= 2)
    next.results.push({
      season: c.season, week: c.week, event: e.id, name: title(e, c, slot.week), mode, pos: me.pos, tied: me.tied, field: board.lines.length,
      to_par: me.to_par, rounds: me.rounds, made_cut: me.made_cut, points: me.points,
      board: shown.map((l) => ({ id: l.id, pos: l.pos, tied: l.tied, to_par: l.to_par, made_cut: l.made_cut })),
    })
    if (e.advance && me.pos <= e.advance) next.honours.push(`${title(e, c, slot.week)}: ${e.prize ?? "advanced"}`)
    // Handicap: rounds you played are differentials against the setup's rating; rounds
    // you simmed come from your index and hold it, never move it.
    const rating = PAR + 1 + (SETUP[e.tier] ?? 0)
    me.rounds.forEach((s, i) => next.diffs.push(mePlayed[i] != null ? s - rating : c.handicap))
    next.diffs = next.diffs.slice(-20)
    const best = [...next.diffs].sort((a, b) => a - b).slice(0, 8)
    next.handicap = Math.round((best.reduce((a, b) => a + b, 0) / best.length) * 10) / 10
    // Experience in contention: a final round started within three of the lead.
    const before = (l: Line) => l.total - l.rounds[l.rounds.length - 1]
    const lead = Math.min(...board.lines.filter((l) => l.made_cut && l.rounds.length === me.rounds.length).map(before))
    if (me.made_cut && before(me) - lead <= 3) next.composure = Math.min(0.95, next.composure + 0.03)
    const place = `${me.tied ? "T" : ""}${me.pos}`
    next.news.push({
      season: c.season, week: c.week,
      text: me.pos === 1 ? `You won the ${title(e, c, slot.week)}${me.matches_won ? `, ${me.matches_won} matches unbeaten` : ` at ${toPar(me.to_par)}`}.` : me.made_cut ? `${place} at the ${title(e, c, slot.week)}, ${toPar(me.to_par)}: ${me.points.toFixed(1)} ranking points.` : `Missed the cut at the ${title(e, c, slot.week)} (${toPar(me.to_par)}).`,
    })
    if (me.pos === 1) {
      if (e.prize && !e.advance) next.honours.push(`${title(e, c, slot.week)} champion: ${e.prize}`)
      else if (!e.prize) next.honours.push(`${title(e, c, slot.week)} champion, season ${c.season}`)
      if (e.fast_track_win) next.fastTrack.wins += e.fast_track_win
    }
    if (e.team) {
      next.fastTrack.teams += e.fast_track_selection ?? 0
      next.honours.push(`Selected for the ${title(e, c, slot.week)}, season ${c.season}`)
    }
  }
  // Your week off the course.
  const f = r.season.fatigue
  if (roundsPlayed > 0) next.fatigue = Math.min(1, next.fatigue + f.per_event_round * roundsPlayed)
  else if (c.plan === "work") {
    next.money += WORK_PAY
    next.fatigue = Math.max(0, next.fatigue - f.rest_week_recovery * 0.45)
  } else next.fatigue = Math.max(0, next.fatigue - f.rest_week_recovery * (c.team.trainer ? 1.3 : 1))
  next.money -= (c.team.coach ? COACH_PER_WEEK : 0) + (c.team.trainer ? TRAINER_PER_WEEK : 0)
  if (next.money < 0) {
    next.team = { caddie: false, coach: false, trainer: false }
    next.money = 0
    next.news.push({ season: c.season, week: c.week, text: "Out of money: the coach and trainer have gone. Work some weeks to rebuild." })
  }
  next.driverMph = Math.min(c.team.trainer ? 118 : 112, next.driverMph + (next.age < 21 ? 0.03 : 0) + (c.team.trainer ? 0.12 : 0))
  next.entries = next.entries.filter((x) => x.key !== mine?.key)
  // Fast-Track points for the best ranking band you reached (counted once).
  const rankNow = rankMap(next.ledger, now + 1).get(ME) ?? 0
  if (rankNow > 0) next.fastTrack.rank = Math.max(next.fastTrack.rank, rankNow === 1 ? 5 : rankNow <= 5 ? 4 : rankNow <= 10 ? 3 : rankNow <= 25 ? 2 : 0)
  const ft = r.exits.find((x) => x.id === "fast_track")
  const ftTotal = next.fastTrack.rank + next.fastTrack.wins + next.fastTrack.teams
  if (ft && next.path === "college" && next.collegeYear < 4 && ftTotal >= (ft.threshold ?? 20)) {
    next.exit = { id: "fast_track", name: ft.name, detail: `${ftTotal} Fast-Track points: a card straight away.`, season: c.season, week: c.week }
  }
  if (c.season === 1 && c.week === 45 && ((rankNow > 0 && rankNow <= 800) || next.handicap <= 0.5)) {
    next.offer = true
    next.news.push({ season: c.season, week: c.week, text: "A college coach has offered you a place on the team for next season." })
  }
  next.week += 1
  if (next.week > r.season.weeks && !next.exit) seasonEnd(next, rankNow || null, field)
  return { career: next, boards }
}

function seasonEnd(c: Career, rank: number | null, field: Golfer[]) {
  const r = RULESETS[c.ruleset]
  const pts = rankingPoints(c.ledger, absWeek(c.season, 52))
  const varsity = r.exits.find((x) => x.id === "varsity")
  if (varsity && c.path === "college" && c.collegeYear >= 4) {
    const college = new Set(field.filter((g) => isCollege(g, c.season)).map((g) => g.id))
    college.add(ME)
    const v = [...pts.entries()].filter(([id]) => college.has(id)).sort((a, b) => b[1] - a[1] || a[0] - b[0])
    const vr = v.findIndex(([id]) => id === ME) + 1
    if (vr > 0 && vr <= 10) {
      const where = vr === 1 ? "the Premier Series" : vr <= 5 ? "the Contender Series" : "the Development Tour, from mid-season"
      c.exit = { id: "varsity", name: varsity.name, detail: `No. ${vr} in the Varsity Ranking: a place on ${where}.`, season: c.season, week: 52 }
      return
    }
  }
  const gp = r.exits.find((x) => x.id === "global_pathway")
  if (gp && c.path !== "college" && rank !== null && rank <= 20) {
    const mine = pts.get(ME) ?? 0
    const ahead = [...pts.entries()].filter(([id, p]) => id !== ME && p > mine && field[id] && !isCollege(field[id], c.season)).length
    if (ahead === 0) {
      c.exit = { id: "global_pathway", name: gp.name, detail: `The highest-ranked eligible amateur, at No. ${rank}: a Global Tour card.`, season: c.season, week: 52 }
      return
    }
  }
  c.news.push({ season: c.season, week: 52, text: `Season ${c.season} is over: ${rank ? `No. ${rank} in the ${r.ranking.name}` : "no ranking yet"}, handicap ${fmtIndex(c.handicap)}.` })
  c.season += 1
  c.week = 1
  c.age += 1
  c.entries = []
  c.absences = {}
  c.money += SEASON_SUPPORT
  if (c.path === "college") c.collegeYear += 1
  if (c.path === "college" && c.collegeYear > 4) c.path = "independent"
  if (c.path === "school") {
    if (c.offer) c.pending = "path"
    else c.path = "independent"
  }
}

/** Turn professional now and go to Card School, starting at the stage your ranking earns. */
export function turnPro(c: Career): Career {
  const x = RULESETS[c.ruleset].exits.find((e) => e.id === "card_school")!
  const rank = myRank(c)
  const stage = rank !== null && rank <= 10 ? "the final stage" : rank !== null && rank <= 50 ? "the second stage" : rank !== null && rank <= 250 ? "the first stage" : "pre-qualifying"
  const next = structuredClone(c)
  next.exit = { id: "card_school", name: x.name, detail: `Turned professional${rank ? ` at No. ${rank}` : ""}: Card School from ${stage}.`, season: c.season, week: c.week }
  return next
}

export function stayAmateur(c: Career): Career {
  const x = RULESETS[c.ruleset].exits.find((e) => e.id === "stay_amateur")!
  if (c.age < 25) throw new Error("The mid-amateur ending opens at 25.")
  const next = structuredClone(c)
  next.exit = { id: "stay_amateur", name: x.name, detail: "Amateur for life: a day job, the mid-am game, and the honours you won.", season: c.season, week: c.week }
  return next
}

/** Rivals: the golfers you keep finishing next to. */
export function rivals(c: Career, field: Golfer[], n = 5) {
  return Object.entries(c.meetings)
    .map(([id, k]) => ({ g: field[Number(id)], k }))
    .filter((x) => x.g && x.k >= 2)
    .sort((a, b) => b.k - a.k || a.g.id - b.g.id)
    .slice(0, n)
}

/** Pressure mode: holes 1–15 of a round come from your form, seeded; 16–18 from your hands.
 * The round's score is this plus the strokes you actually took on the last three. */
export function pressureBase(c: Career, key: string, round: number) {
  const slot = calendar(c).find((s) => s.key === key)
  if (!slot) throw new Error("That event isn’t on this season’s calendar.")
  const me = meAsEntrant(c, [])
  const over = me.skill + (SETUP[slot.event.tier] ?? 0) + me.spread * gauss(c.seed, ME, c.season, slot.week, strHash(slot.event.id), round)
  return simmedPar(venue(slot)) + Math.round((15 / 18) * over)
}

/** Par of the holes pressure mode sims for you (1 to 15) at a course. */
export const simmedPar = (id: CourseId) => PARS[id].slice(0, 15).reduce((a, b) => a + b, 0)

export type Standing = { id: number; pos: number; tied: boolean; to_par: number }
/** `final`: the event's last stroke-play round is in; `qualify`: how many reach match play. */
export type Standings = { after: number; rows: Standing[]; cut: number | null; final: boolean; qualify: number | null }

/**
 * Your event's leaderboard after `after` rounds, for the broadcast graphic in a career round.
 * Your unplayed rounds go to the sim as None, and the sim draws the field's numbers the same
 * either way (event.rs), so these are the scores the event's final board will show. Null when
 * the event isn't this week's or the sim can't run it.
 */
export function standings(c: Career, sim: Sim, field: Golfer[], played: Played, key: string, after: number): Standings | null {
  const slot = calendar(c).find((s) => s.key === key)
  if (!slot || slot.week !== c.week) return null
  const spec = specOf(slot.event)
  if (after < 1 || after > spec.rounds) return null
  const mine = Array.from({ length: spec.rounds }, (_, i) => played[key]?.[i] ?? null)
  let board: Board | undefined
  try {
    board = advance(c, sim, field, { ...played, [key]: mine }).boards.find((b) => b.slot.key === key)?.board
  } catch {
    return null
  }
  if (!board) return null
  // Players who missed an earlier cut have no score for the later rounds and drop off.
  const totals = board.lines
    .filter((l) => l.rounds.length >= after)
    .map((l) => ({ id: l.id, to_par: l.rounds.slice(0, after).reduce((a, b) => a + b, 0) - spec.par * after }))
  const rows = totals
    .map((t) => ({ ...t, pos: 1 + totals.filter((u) => u.to_par < t.to_par).length, tied: totals.filter((u) => u.to_par === t.to_par).length > 1 }))
    .sort((a, b) => a.pos - b.pos || a.id - b.id)
  return {
    after,
    rows,
    cut: after >= spec.cut_after ? board.cut_line : null,
    final: after === spec.rounds && !spec.match_play,
    qualify: spec.match_play ? spec.bracket : null,
  }
}

/** The holes you play for one round of an event in a given mode. */
export const holesFor = (mode: Mode) => (mode === "pressure" ? [16, 17, 18] : Array.from({ length: 18 }, (_, i) => i + 1))

// ---------------------------------------------------------------- where and when

export type CourseId = "gannet-head" | "ling-common" | "caliche-wash"

/** Each course's par, hole by hole. The career screens use it without loading the courses;
 *  a test holds it to the course files. */
export const PARS: Record<CourseId, number[]> = {
  "gannet-head": [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 5, 4],
  "ling-common": [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4],
  "caliche-wash": [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 5, 3, 4, 4, 5, 3, 4, 4],
}

export const COURSE_NAME: Record<CourseId, string> = {
  "gannet-head": "Gannet Head",
  "ling-common": "Ling Common",
  "caliche-wash": "Caliche Wash",
}

/** Where an event is played (ours): the desert through winter and early spring, the heath in
 *  late spring and autumn, the links in high summer, and the links championship always on
 *  the links. Every course is par 72, so the field sim's par holds at all three. */
export function venue(slot: Pick<Slot, "event" | "week">): CourseId {
  if (slot.event.id === "links-am") return "gannet-head"
  const w = slot.week
  if (w <= 16 || w >= 43) return "caliche-wash"
  if (w >= 23 && w <= 35) return "gannet-head"
  return "ling-common"
}

/** The tees an event plays: the medal tees for local and junior events, the back tees for
 *  everything from college golf up (about 6,500 against 7,000 yards). */
export const eventTee = (slot: Pick<Slot, "event">) => (slot.event.tier === "local" || slot.event.tier === "junior" ? "medal" : "back")

/** The seed of an event week: its weather, its draw and its simmed field all come from it. */
export const eventSeed = (c: Pick<Career, "seed" | "season">, slot: Pick<Slot, "event" | "week">) => h32(c.seed, c.season, slot.week, strHash(slot.event.id))

/** The calendar day of a round (week 1 starts on 1 January; season one is the ruleset's
 *  year), so the sun stands where it would that day. */
export function eventDate(c: Pick<Career, "ruleset" | "season">, week: number, round: number): [number, number, number] {
  const year = (c.ruleset === "2026-classic" ? 2026 : 2028) + c.season - 1
  const d = new Date(Date.UTC(year, 0, 1 + (week - 1) * 7 + 3 + Math.max(0, round - 1)))
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]
}
