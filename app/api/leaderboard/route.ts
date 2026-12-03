import { hasDatabase, NO_DATABASE } from "@/lib/db"

// The weekly leaderboard lives in Postgres. Without one, both reading and writing refuse
// plainly: an empty board would read as "nobody played", which isn't true either.
function noDatabase() {
  return Response.json({ ok: false, error: NO_DATABASE }, { status: 503 })
}

export async function GET() {
  if (!hasDatabase) return noDatabase()
  return Response.json({ ok: false, error: "The leaderboard store isn't built into this version yet." }, { status: 501 })
}

export async function POST() {
  if (!hasDatabase) return noDatabase()
  return Response.json({ ok: false, error: "The leaderboard store isn't built into this version yet." }, { status: 501 })
}
