import { db, hasDatabase, noDatabase } from "@/lib/db"
import { playerFrom, unauthorized } from "@/lib/server/players"

/** Your career backups: which careers, how far along, and when each was last backed up. */
export async function GET(req: Request) {
  if (!hasDatabase()) return noDatabase("Careers are still saved in this browser.")
  const me = await playerFrom(req)
  if (!me) return unauthorized()
  const rows = await db()<{ id: string; name: string | null; season: number | null; week: number | null; updated_at: Date; bytes: number }[]>`
    select career_id as id, save #>> '{career,name}' as name, (save #>> '{career,season}')::int as season,
           (save #>> '{career,week}')::int as week, updated_at, octet_length(save::text) as bytes
    from cloud_saves where player_id = ${me.id} order by updated_at desc`
  return Response.json({ ok: true, saves: rows.map((r) => ({ ...r, updated: r.updated_at.toISOString(), updated_at: undefined })) })
}
