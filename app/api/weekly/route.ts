import { COURSES } from "@/lib/courses"
import { serverSim, today } from "@/lib/sim/server"

/** This week's event: course, nine holes, tee, weather and seed, from the ISO week's seed. */
export async function GET() {
  const sim = await serverSim()
  const setup = sim.call({ cmd: "weekly", courses: COURSES, days: today() })
  return Response.json(setup, { headers: { "cache-control": "public, max-age=60" } })
}
