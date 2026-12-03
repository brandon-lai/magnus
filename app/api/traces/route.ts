import { db, hasDatabase, noDatabase } from "@/lib/db"
import { playerFrom, unauthorized } from "@/lib/server/players"

/**
 * Delete every swing trace the server holds for you. Your posted scores stay on the board:
 * they were checked when you posted them, and the trace is only kept to check them again.
 */
export async function DELETE(req: Request) {
  if (!hasDatabase()) return noDatabase("It has never kept a swing trace, so there's nothing on the server to delete.")
  const me = await playerFrom(req)
  if (!me) return unauthorized()
  const gone = await db()`
    delete from weekly_traces t using weekly_entries e
    where e.id = t.entry_id and e.player_id = ${me.id}`
  return Response.json({ ok: true, deleted: gone.count })
}
