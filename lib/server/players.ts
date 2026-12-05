// Player keys: the whole account. A key is 24 random bytes the browser keeps; the server
// stores only its SHA-256, so a leaked table can't sign anyone in. There's no email and no
// password, because the only things an account holds are a name on the weekly board, the
// cards posted under it and career backups.
import { createHash, randomBytes } from "node:crypto"
import { db } from "@/lib/db"
import { serverSim } from "@/lib/sim/server"

export type Player = { id: string; name: string; created_at: Date }

export const newKey = () => `mgk_${randomBytes(24).toString("base64url")}`
export const hashKey = (key: string) => createHash("sha256").update(key).digest("hex")

const KEY = /^mgk_[A-Za-z0-9_-]{32}$/

/** The key from `Authorization: Bearer <key>`, or null when it isn't one of ours. */
export function bearer(req: Request): string | null {
  const m = /^Bearer\s+(\S+)$/.exec((req.headers.get("authorization") ?? "").trim())
  return m && KEY.test(m[1]) ? m[1] : null
}

export async function playerFrom(req: Request): Promise<Player | null> {
  const key = bearer(req)
  if (!key) return null
  const [p] = await db()<Player[]>`select id, name, created_at from players where key_hash = ${hashKey(key)}`
  return p ?? null
}

export function unauthorized() {
  return Response.json(
    { ok: false, error: "That needs your player key, sent as Authorization: Bearer <key>. Make one or add yours on the account page." },
    { status: 401 },
  )
}

/**
 * A name for the weekly board: 1 to 32 letters, numbers, spaces, apostrophes, dots and
 * hyphens, starting with a letter or number. Real professionals' names are refused, the
 * same list the generated field is checked against.
 */
export async function cleanName(raw: unknown): Promise<{ name: string } | { error: string }> {
  const name = typeof raw === "string" ? raw.normalize("NFC").trim().replace(/\s+/g, " ") : ""
  if (!name) return { error: "Give the name you want on the weekly board." }
  if (name.length > 32) return { error: "Keep the name to 32 characters." }
  // Phones type an apostrophe as ’ (smart punctuation), so both count. The blocklist compares
  // letters and digits only, so O’Meara and O'Meara are the same name to it.
  if (!/^[\p{L}\p{N}][\p{L}\p{N} '’.\-]*$/u.test(name)) return { error: "Use letters, numbers, spaces, apostrophes, dots and hyphens." }
  const sim = await serverSim()
  if (sim.call<{ blocked: boolean }>({ cmd: "blocked", name }).blocked) {
    return { error: "That’s a real professional’s name. Magnus doesn’t show real players; pick your own." }
  }
  return { name }
}

/** Read a JSON body, refusing anything over `max` bytes before parsing it. */
export async function readJson<T>(req: Request, max: number): Promise<{ body: T } | { status: number; error: string }> {
  if (Number(req.headers.get("content-length") ?? 0) > max) return { status: 413, error: "That’s too large." }
  const text = await req.text()
  if (text.length > max) return { status: 413, error: "That’s too large." }
  try {
    return { body: JSON.parse(text) as T }
  } catch {
    return { status: 400, error: "Send a JSON body." }
  }
}
