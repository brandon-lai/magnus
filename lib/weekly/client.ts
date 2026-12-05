// The weekly event in the browser: this week's setup, the rounds you've finished (kept in
// IndexedDB until a day after their week closes), and the calls that check a round, post it
// and read the board. Every server answer is shown as the server gave it.
import type { Card, Conditions, Player } from "@/game/types"
import { ask } from "@/lib/account/client"
import { STORES, tx } from "@/lib/idb"

export type WeeklySetup = {
  week: string
  year: number
  number: number
  seed: number
  course: string
  holes: number[]
  tee: string
  conditions: Conditions
  player: Player
  opens_ms: number
  closes_ms: number
}

export type Check =
  | { ok: boolean; total: number; to_par: number; reasons: string[]; at: number }
  | { error: string; at: number }

export type LocalRound = {
  id: string
  week: string
  course: string
  finished: number
  /** When this round can no longer be posted: a day after its week closes. */
  keepUntil: number
  card: Card
  fingerprint: string
  /** The swings, which the server needs to check and post the round. Deleted with the round. */
  trace: unknown
  check?: Check
  posted?: { at: number; rank: number }
}

export type BoardEntry = { rank: number; tied: boolean; name: string; total: number; to_par: number; scores: number[]; posted: string; you: boolean }

/** A day's grace, the same the server gives a round finished just after Monday 00:00 UTC. */
const GRACE_MS = 86_400_000

export async function fetchSetup(): Promise<WeeklySetup> {
  const r = await ask<WeeklySetup>("/api/weekly")
  if (!r.ok) throw new Error(`Couldn’t load this week’s event. ${r.error}`)
  return r.body
}

type VerdictBody = { ok: boolean; total: number; to_par: number; reasons: string[]; week: string }

/** Ask the server to check a round. A 422 is still an answer: the reasons say what failed. */
export async function checkRound(r: LocalRound): Promise<Check> {
  const a = await ask<VerdictBody>("/api/verify", { method: "POST", body: JSON.stringify({ trace: r.trace, claimed: r.card.scores, fingerprint: r.fingerprint }) })
  const at = Date.now()
  const v = (a.ok ? a.body : a.body) as Partial<VerdictBody> | undefined
  if (v && typeof v.ok === "boolean" && Array.isArray(v.reasons)) {
    return { ok: v.ok, total: Number(v.total), to_par: Number(v.to_par), reasons: v.reasons, at }
  }
  return { error: a.ok ? "The server’s answer didn’t say whether the round checked out." : a.error, at }
}

export async function postRound(r: LocalRound, key: string) {
  return ask<VerdictBody & { rank: number; posted: true }>("/api/leaderboard", {
    method: "POST",
    key,
    body: JSON.stringify({ trace: r.trace, claimed: r.card.scores, fingerprint: r.fingerprint }),
  })
}

export async function fetchBoard(week: string, key: string | null) {
  return ask<{ week: string; closes: string; entries: BoardEntry[] }>(`/api/leaderboard?week=${encodeURIComponent(week)}`, { key })
}

// --- local rounds -------------------------------------------------------------------------

export const listRounds = async () => ((await tx(STORES.weekly, "readonly", (s) => s.getAll())) as LocalRound[]).sort((a, b) => b.finished - a.finished)
export const saveRound = (r: LocalRound) => tx(STORES.weekly, "readwrite", (s) => s.put(r))
export const deleteRound = (id: string) => tx(STORES.weekly, "readwrite", (s) => s.delete(id))
export const deleteAllRounds = () => tx(STORES.weekly, "readwrite", (s) => s.clear())

/** Delete rounds that can't be posted any more: what ranked play no longer needs isn't kept. */
export async function pruneRounds(now = Date.now()) {
  const old = (await listRounds()).filter((r) => r.keepUntil < now)
  for (const r of old) await deleteRound(r.id)
  return old.length
}

export function newRound(setup: WeeklySetup, rt: { trace: unknown; card: Card; fingerprint: string }): LocalRound {
  const finished = Date.now()
  return {
    id: `${setup.week}:${finished}`,
    week: setup.week,
    course: setup.course,
    finished,
    keepUntil: setup.closes_ms + GRACE_MS,
    card: rt.card,
    fingerprint: rt.fingerprint,
    trace: rt.trace,
  }
}
