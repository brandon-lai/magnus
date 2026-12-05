// One flag, checked at every entry point that would store something. Without a database
// the game, the career and local saves still work; anything that would write to the
// server refuses with this message instead of pretending.
import postgres from "postgres"

export const hasDatabase = () => Boolean(process.env.DATABASE_URL)

export const NO_DATABASE =
  "This copy of Magnus has no database yet, so it doesn’t keep weekly scores, player keys or cloud saves."

export function noDatabase(extra?: string) {
  return Response.json({ ok: false, error: extra ? `${NO_DATABASE} ${extra}` : NO_DATABASE }, { status: 503 })
}

type Sql = ReturnType<typeof postgres>
const g = globalThis as unknown as { __magnusSql?: { url: string; sql: Sql } }

/**
 * The connection, made on first use so a missing DATABASE_URL never breaks an import, and
 * cached on globalThis so dev reloads don't open a new pool each time. Prepared statements
 * are off because Supabase's transaction pooler (port 6543) can't hold them.
 */
export function db(): Sql {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error(NO_DATABASE)
  if (g.__magnusSql?.url !== url) {
    void g.__magnusSql?.sql.end({ timeout: 1 })
    g.__magnusSql = { url, sql: postgres(url, { prepare: false, max: 5, idle_timeout: 20, onnotice: () => {} }) }
  }
  return g.__magnusSql.sql
}
