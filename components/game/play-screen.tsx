"use client"

import * as React from "react"
import { useSearchParams } from "next/navigation"
import { Game } from "@/game/play"
import { eventConditions, eventTeeTime } from "@/game/conditions"
import { GALLERY } from "@/game/audio"
import { Hud, NoGpu, type Carry, type Leaders } from "./hud"
import * as E from "@/lib/career/engine"
import { loadSave, writeSave } from "@/lib/career/store"
import { courseById } from "@/lib/courses"
import { fieldFor, loadSim } from "@/lib/sim/browser"
import { checkRound, fetchSetup, newRound, pruneRounds, saveRound } from "@/lib/weekly/client"
import { parText } from "./format"

declare global {
  interface Window {
    __magnus?: { game: Game; state: () => ReturnType<Game["get"]>; m: () => ReturnType<Game["measurements"]> }
  }
}

const TO_CAREER = { href: "/career", label: "Your careers" }
const TO_WEEKLY = { href: "/weekly", label: "The weekly medal" }
const TO_HOME = { href: "/", label: "Magnus" }

/** Keys that belong to a focused control, never to the game. */
function ownedByControl(t: EventTarget | null) {
  if (!(t instanceof HTMLElement)) return false
  return !!t.closest(
    'input, textarea, select, button, a[href], [contenteditable="true"], [role="slider"], [role="menu"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="listbox"], [role="option"], [role="dialog"]',
  )
}

// Client-only (loaded with ssr: false), so the environment can be read during the first render.
// The query comes from the router, never window.location: after a client-side navigation the
// address bar still shows the previous page while this first render runs, so a second visit to
// /play in one session would otherwise boot free play instead of a career round or the weekly.
function readEnv(q: Pick<URLSearchParams, "get" | "has">) {
  return {
    stats: q.has("stats"),
    seed: q.has("seed") ? Number(q.get("seed")) : undefined,
    hole: q.has("hole") ? Number(q.get("hole")) : undefined,
    course: q.get("course"),
    career: q.get("career"),
    weekly: q.has("weekly"),
    event: q.get("event"),
    round: Number(q.get("round") ?? 1),
    forceWebGL: q.get("renderer") === "webgl2",
    noGpu: Game.gpuSupport() === "none",
    lite: matchMedia("(pointer: coarse)").matches || window.innerWidth < 700,
    reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
  }
}

export default function PlayScreen() {
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const pad = React.useRef<HTMLDivElement>(null)
  const query = useSearchParams()
  const [env] = React.useState(() => readEnv(query))
  // One Game per mount; Strict Mode's remount gets a fresh one, because a disposed Game can't restart.
  const [game, setGame] = React.useState<Game | null>(null)
  const [back, setBack] = React.useState<{ href: string; label: string; note: string } | undefined>(undefined)
  const [carry, setCarry] = React.useState<Carry | undefined>(undefined)
  const [boards, setBoards] = React.useState<{ tee?: Leaders; end?: Leaders }>({})
  const [bootErr, setBootErr] = React.useState<{ text: string; href: string; label: string } | null>(null)

  React.useEffect(() => {
    if (env.noGpu) return
    let g: Game | null = null
    let dead = false
    let id = 0
    const boot = async () => {
      let opts: ConstructorParameters<typeof Game>[0] = { seed: env.seed, hole: env.hole, course: courseById(env.course) }
      if (env.career && env.event) {
        // A career round: your golfer's body and kit, the holes your play mode gives you, and
        // the score written back into the save when the round ends.
        const save = await loadSave(env.career)
        const entry = save?.career.entries.find((x) => x.key === env.event)
        if (!save || !entry || entry.mode === "sim") {
          setBootErr({ text: "This career round isn’t waiting to be played. Go back to your career and pick it from there.", ...TO_CAREER })
          return
        }
        const c = save.career
        const key = env.event
        const round = Math.max(1, env.round)
        const slot = E.calendar(c).find((s) => s.key === key)
        const course = slot && courseById(E.venue(slot))
        if (!slot || !course) {
          setBootErr({ text: "This event isn’t on your career’s calendar any more. Go back to your career and pick it from there.", ...TO_CAREER })
          return
        }
        const href = `/career?id=${encodeURIComponent(c.id)}`
        setBack({ href, label: "Back to your career", note: `Round ${round} of the ${E.title(slot.event, c, slot.week)}, at ${course.name}.` })
        // The event's week sets the weather, the pin sheet and your tee time; in pressure mode you
        // reach the 16th tee about three and three-quarter hours after you teed off.
        const seed = E.eventSeed(c, slot)
        const pressure = entry.mode === "pressure"
        const base = pressure ? E.pressureBase(c, key, round) : 0
        const teeTime = eventTeeTime(seed, round) + (pressure ? 3.75 : 0)
        if (pressure) setCarry({ strokes: base, par: E.simmedPar(E.venue(slot)), holes: 15 })
        // The leaderboard graphic: the event's standings after a given round, top five and you.
        const short = (name: string) => {
          const [first, ...rest] = name.trim().split(/\s+/)
          return rest.length ? `${first[0]}. ${rest.join(" ")}` : first
        }
        const leaders = async (played: E.Played, after: number): Promise<Leaders | undefined> => {
          const sim = await loadSim()
          const field = fieldFor(sim, c.seed, c.country)
          const st = E.standings(c, sim, field, played, key, after)
          if (!st) return undefined
          const top = st.rows.slice(0, 5)
          const me = st.rows.find((r) => r.id === E.ME)
          const foot = [`${st.rows.length} players`]
          if (st.qualify !== null) foot.push(`top ${st.qualify} reach match play`)
          else if (st.cut !== null) foot.push(`cut at ${parText(st.cut)}`)
          return {
            title: st.final ? "Final leaderboard" : st.qualify !== null ? `Stroke play after round ${after}` : `Leaderboard after round ${after}`,
            rows: (me && !top.includes(me) ? [...top, me] : top).map((r) => ({
              id: r.id,
              place: `${r.tied ? "T" : ""}${r.pos}`,
              name: r.id === E.ME ? short(c.name) : field[r.id] ? `${field[r.id].first[0]}. ${field[r.id].last}` : `Golfer ${r.id}`,
              score: r.to_par,
              me: r.id === E.ME,
            })),
            foot: foot.join(", "),
          }
        }
        if (round > 1) {
          void leaders(save.played, round - 1)
            .then((tee) => !dead && tee && setBoards((b) => ({ ...b, tee })))
            .catch(() => {})
        }
        opts = {
          kind: "career",
          course,
          tee: E.eventTee(slot),
          seed: (seed ^ Math.imul(round, 0x9e3779b1)) >>> 0,
          conditions: eventConditions(course, seed, round, teeTime),
          teeTime,
          // Bigger events draw bigger galleries, and more of them come out for the last round.
          gallery: Math.round((GALLERY[slot.event.tier] ?? 0) * (round >= slot.event.rounds ? 1.5 : 1)),
          date: E.eventDate(c, slot.week, round),
          player: E.player(c),
          caddie: c.team.caddie,
          holes: E.holesFor(entry.mode),
          onRoundOver: (card) => {
            const strokes = card.scores.reduce((a, b) => a + b, 0)
            const score = base + strokes
            const played = { ...save.played, [key]: [...(save.played[key] ?? [])] }
            played[key][round - 1] = score
            void writeSave(c, played)
              .then(() => {
                setBack({ href, label: "Back to your career", note: `Saved: ${score} for the round${entry.mode === "pressure" ? ` (${strokes} on 16 to 18)` : ""}.` })
                return leaders(played, round).then((end) => !dead && end && setBoards((b) => ({ ...b, end })))
              })
              .catch((e) => setBack({ href, label: "Back to your career", note: `Couldn’t save the round: ${e instanceof Error ? e.message : String(e)}` }))
          },
        }
      }
      if (env.weekly) {
        // The weekly medal: the server's setup for this ISO week, played exactly as it says, so
        // the server can replay the swings and get the same score.
        // Rounds from weeks that can no longer be posted are deleted here too (the privacy page says so).
        void pruneRounds().catch(() => {})
        const setup = await fetchSetup()
        const course = courseById(setup.course)
        if (!course) {
          setBootErr({ text: "This week’s course isn’t in this version of Magnus. Reload the page to get the latest.", ...TO_WEEKLY })
          return
        }
        const leave = { href: "/weekly", label: "Back to the weekly medal" }
        setBack({ ...leave, note: `${setup.week}: nine holes at ${course.name}. When you finish, the server replays your swings to check the score.` })
        // The sun follows the pin sheet's day (Thursday to Sunday of the ISO week).
        const day = new Date(setup.opens_ms + (3 + setup.conditions.day) * 86_400_000)
        opts = {
          kind: "weekly",
          course,
          tee: setup.tee,
          seed: setup.seed,
          conditions: setup.conditions,
          player: setup.player,
          holes: setup.holes,
          date: [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()],
          onRoundOver: () => {
            void (async () => {
              const rt = await g?.roundTrace()
              if (!rt) return
              const round = newRound(setup, rt)
              const strokes = rt.card.scores.reduce((a, b) => a + b, 0)
              const mine = `${strokes} (${parText(strokes - rt.card.pars.reduce((a, b) => a + b, 0))})`
              try {
                await saveRound(round)
              } catch (e) {
                setBack({ ...leave, note: `You shot ${mine}, but this browser couldn’t keep the round: ${e instanceof Error ? e.message : String(e)}` })
                return
              }
              setBack({ ...leave, note: `You shot ${mine}. Checking it with the server…` })
              round.check = await checkRound(round)
              await saveRound(round).catch(() => {})
              const c = round.check
              const note =
                "error" in c
                  ? `You shot ${mine}. The server couldn’t check it yet (${c.error}). Your round is kept; check it again from the weekly page.`
                  : c.ok
                    ? `Checked: the server replayed your swings and got ${c.total} (${parText(c.to_par)}). Post it from the weekly page.`
                    : `The server didn’t accept this round: ${c.reasons.join(" ")}`
              setBack({ ...leave, note })
            })()
          },
        }
      }
      if (dead) return
      g = new Game(opts)
      window.__magnus = { game: g, state: () => g!.get(), m: () => g!.measurements() }
      void g.start(canvas.current!, pad.current!, { forceWebGL: env.forceWebGL, lite: env.lite, reduced: env.reduced })
      const made = g
      id = requestAnimationFrame(() => setGame(made))
    }
    void boot().catch((e) => setBootErr({ text: e instanceof Error ? e.message : String(e), ...(env.weekly ? TO_WEEKLY : env.career ? TO_CAREER : TO_HOME) }))
    return () => {
      dead = true
      cancelAnimationFrame(id)
      g?.dispose()
      if (g && window.__magnus?.game === g) delete window.__magnus
    }
  }, [env])

  React.useEffect(() => {
    if (!game) return
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || ownedByControl(e.target)) return
      const s = game.get()
      const at = s.phase === "address"
      switch (e.key) {
        case "ArrowLeft":
        case "ArrowRight":
          if (!at) return
          game.nudgeAim((e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 5 : 1))
          break
        case "[":
        case "]":
          if (!at) return
          game.cycleClub(e.key === "[" ? -1 : 1)
          break
        case "p":
        case "P":
          if (!at) return
          game.setPractice(!s.practice)
          break
        case "l":
        case "L":
          if (!at) return
          game.setLook("lie")
          break
        case "c":
        case "C":
          if (!at) return
          game.setLook("crouch")
          break
        case "w":
        case "W":
          if (!at) return
          game.setLook("line")
          break
        case "b":
        case "B":
          if (!at || s.swinging) return
          game.setBook(!s.book)
          break
        case "f":
        case "F":
          game.setFirstPerson(!s.firstPerson)
          break
        case "Enter":
          if (s.phase !== "overview" && s.phase !== "result" && s.phase !== "holed") return
          void game.next()
          break
        default:
          return
      }
      e.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [game])

  return (
    <div className="fixed inset-0 overflow-hidden bg-background">
      <canvas ref={canvas} className="absolute inset-0 block size-full" aria-hidden />
      {/* The swing pad: the whole picture on wider screens, the lower half on phones. */}
      <div ref={pad} data-swing-pad className="absolute inset-x-0 top-0 bottom-0 touch-none max-sm:top-1/2" aria-hidden />
      {game && <Hud game={game} showStats={env.stats} back={back} carry={carry} boards={boards} />}
      {bootErr && (
        <div className="absolute inset-0 grid place-items-center bg-background p-4">
          <div role="alert" className="plate grid max-w-md gap-3 p-4 text-sm">
            <p>{bootErr.text}</p>
            <a className="underline underline-offset-4" href={bootErr.href}>
              {bootErr.label}
            </a>
          </div>
        </div>
      )}
      {env.noGpu && <NoGpu />}
    </div>
  )
}
