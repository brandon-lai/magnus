// Apply supabase/migrations/*.sql, in name order, to DATABASE_URL: `npm run db:migrate`.
// For local Postgres and the integration tests. On Supabase, `supabase db push` applies the
// same files and keeps its own record; don't run both against one database.
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import postgres from "postgres"

const DIR = join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations")

/** Apply every migration not yet recorded, each in its own transaction. Returns their names. */
export async function migrate(sql) {
  // Outside the public schema, so the Supabase API never exposes it.
  await sql`create schema if not exists magnus_meta`
  await sql`create table if not exists magnus_meta.migrations (name text primary key, applied_at timestamptz not null default now())`
  const done = new Set((await sql`select name from magnus_meta.migrations`).map((r) => r.name))
  const applied = []
  for (const name of readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(name)) continue
    await sql.begin(async (tx) => {
      await tx.unsafe(readFileSync(join(DIR, name), "utf8"))
      await tx`insert into magnus_meta.migrations (name) values (${name})`
    })
    applied.push(name)
  }
  return applied
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_URL
  if (!url) {
    console.error("Set DATABASE_URL to the database to migrate.")
    process.exit(1)
  }
  const sql = postgres(url, { prepare: false, onnotice: () => {} })
  try {
    const applied = await migrate(sql)
    console.log(applied.length ? `applied ${applied.join(", ")}` : "already up to date")
  } finally {
    await sql.end()
  }
}
