import { db, hasDatabase, noDatabase } from "@/lib/db"
import { playerFrom, readJson, unauthorized, type Player } from "@/lib/server/players"

// One career backup. A save is the career and this week's scores: about 45 KB a season,
// 290 KB after eight, so 1 MB is room to spare and still refuses anything that isn't one.
const MAX_SAVE_BYTES = 1_000_000
const ID = /^[A-Za-z0-9_-]{1,64}$/

type Ctx = { params: Promise<{ id: string }> }
type Save = { id?: unknown; career?: { id?: unknown; v?: unknown }; played?: unknown; updated?: unknown }

type Gate = { ok: false; res: Response } | { ok: true; id: string; me: Player }

async function gate(req: Request, ctx: Ctx): Promise<Gate> {
  if (!hasDatabase()) return { ok: false, res: noDatabase("Careers are still saved in this browser.") }
  const { id } = await ctx.params
  if (!ID.test(id)) return { ok: false, res: Response.json({ ok: false, error: "That isn't a career id." }, { status: 400 }) }
  const me = await playerFrom(req)
  if (!me) return { ok: false, res: unauthorized() }
  return { ok: true, id, me }
}

export async function GET(req: Request, ctx: Ctx) {
  const g = await gate(req, ctx)
  if (!g.ok) return g.res
  const [row] = await db()<{ save: unknown; updated_at: Date }[]>`
    select save, updated_at from cloud_saves where player_id = ${g.me.id} and career_id = ${g.id}`
  if (!row) return Response.json({ ok: false, error: "There's no backup of that career." }, { status: 404 })
  return Response.json({ ok: true, save: row.save, updated: row.updated_at.toISOString() })
}

/** Back up a career: the same { id, career, played, updated } record the browser keeps. */
export async function PUT(req: Request, ctx: Ctx) {
  const g = await gate(req, ctx)
  if (!g.ok) return g.res
  const read = await readJson<Save>(req, MAX_SAVE_BYTES)
  if ("error" in read) {
    const error = read.status === 413 ? "That's larger than any career save; it wasn't kept." : read.error
    return Response.json({ ok: false, error }, { status: read.status })
  }
  const s = read.body
  if (!s || typeof s !== "object" || s.id !== g.id || s.career?.id !== g.id || s.career?.v !== 1 || typeof s.played !== "object") {
    return Response.json({ ok: false, error: "Send the career's save record, with the same id as the address." }, { status: 400 })
  }
  const [row] = await db()<{ updated_at: Date }[]>`
    insert into cloud_saves (player_id, career_id, save) values (${g.me.id}, ${g.id}, ${db().json(s as never)})
    on conflict (player_id, career_id) do update set save = excluded.save, updated_at = now()
    returning updated_at`
  return Response.json({ ok: true, updated: row.updated_at.toISOString() })
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = await gate(req, ctx)
  if (!g.ok) return g.res
  const gone = await db()`delete from cloud_saves where player_id = ${g.me.id} and career_id = ${g.id}`
  return Response.json({ ok: true, deleted: gone.count })
}
