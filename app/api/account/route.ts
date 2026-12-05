import { db, hasDatabase, noDatabase } from "@/lib/db"
import { cleanName, hashKey, newKey, playerFrom, readJson, unauthorized } from "@/lib/server/players"

// A player key is the account: make one, look yourself up with it, rename, or delete the lot.

async function summary(id: string) {
  const [s] = await db()<{ cards: number; saves: number; traces: number }[]>`
    select
      (select count(*)::int from weekly_entries where player_id = ${id}) as cards,
      (select count(*)::int from cloud_saves where player_id = ${id}) as saves,
      (select count(*)::int from weekly_traces t join weekly_entries e on e.id = t.entry_id where e.player_id = ${id}) as traces`
  return s
}

/** Make a player: { name } → { key }. The key is shown once; the server keeps only its hash. */
export async function POST(req: Request) {
  if (!hasDatabase()) return noDatabase("Everything that works without an account still works.")
  const read = await readJson<{ name?: unknown }>(req, 4_096)
  if ("error" in read) return Response.json({ ok: false, error: read.error }, { status: read.status })
  const name = await cleanName(read.body?.name)
  if ("error" in name) return Response.json({ ok: false, error: name.error }, { status: 400 })
  const key = newKey()
  const [p] = await db()<{ id: string; created_at: Date }[]>`
    insert into players (key_hash, name) values (${hashKey(key)}, ${name.name}) returning id::text, created_at`
  return Response.json({ ok: true, key, player: { name: name.name, created: p.created_at.toISOString() } }, { status: 201 })
}

export async function GET(req: Request) {
  if (!hasDatabase()) return noDatabase()
  const me = await playerFrom(req)
  if (!me) return unauthorized()
  return Response.json({ ok: true, player: { name: me.name, created: me.created_at.toISOString() }, holds: await summary(me.id) })
}

/** Rename: { name }. Cards you've already posted show the new name. */
export async function PATCH(req: Request) {
  if (!hasDatabase()) return noDatabase()
  const me = await playerFrom(req)
  if (!me) return unauthorized()
  const read = await readJson<{ name?: unknown }>(req, 4_096)
  if ("error" in read) return Response.json({ ok: false, error: read.error }, { status: read.status })
  const name = await cleanName(read.body?.name)
  if ("error" in name) return Response.json({ ok: false, error: name.error }, { status: 400 })
  await db()`update players set name = ${name.name} where id = ${me.id}`
  return Response.json({ ok: true, player: { name: name.name, created: me.created_at.toISOString() } })
}

/** Delete the player and everything under it: cards, swing traces and cloud saves. */
export async function DELETE(req: Request) {
  if (!hasDatabase()) return noDatabase("It never kept an account, so there’s nothing on the server to delete.")
  const me = await playerFrom(req)
  if (!me) return unauthorized()
  const removed = await summary(me.id)
  await db()`delete from players where id = ${me.id}`
  return Response.json({ ok: true, deleted: removed })
}
