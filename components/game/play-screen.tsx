"use client"

import * as React from "react"
import { Game } from "@/game/play"
import { Hud, NoGpu } from "./hud"
import * as E from "@/lib/career/engine"
import { loadSave, writeSave } from "@/lib/career/store"

declare global {
  interface Window {
    __magnus?: { game: Game; state: () => ReturnType<Game["get"]>; m: () => ReturnType<Game["measurements"]> }
  }
}

/** Keys that belong to a focused control, never to the game. */
function ownedByControl(t: EventTarget | null) {
  if (!(t instanceof HTMLElement)) return false
  return !!t.closest(
    'input, textarea, select, button, a[href], [contenteditable="true"], [role="slider"], [role="menu"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="listbox"], [role="option"], [role="dialog"]',
  )
}

// Client-only (loaded with ssr: false), so the environment can be read during the first render.
function readEnv() {
  const q = new URLSearchParams(window.location.search)
  return {
    stats: q.has("stats"),
    seed: q.has("seed") ? Number(q.get("seed")) : undefined,
    hole: q.has("hole") ? Number(q.get("hole")) : undefined,
    career: q.get("career"),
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
  const [env] = React.useState(readEnv)
  // One Game per mount; Strict Mode's remount gets a fresh one, because a disposed Game can't restart.
  const [game, setGame] = React.useState<Game | null>(null)
  const [back, setBack] = React.useState<{ href: string; label: string; note: string } | undefined>(undefined)
  const [careerErr, setCareerErr] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (env.noGpu) return
    let g: Game | null = null
    let dead = false
    let id = 0
    const boot = async () => {
      let opts: ConstructorParameters<typeof Game>[0] = { seed: env.seed, hole: env.hole }
      if (env.career && env.event) {
        // A career round: your golfer's body and kit, the holes your play mode gives you, and
        // the score written back into the save when the round ends.
        const save = await loadSave(env.career)
        const entry = save?.career.entries.find((x) => x.key === env.event)
        if (!save || !entry || entry.mode === "sim") {
          setCareerErr("This career round isn't waiting to be played. Go back to your career and pick it from there.")
          return
        }
        const c = save.career
        const key = env.event
        const round = Math.max(1, env.round)
        const href = `/career?id=${encodeURIComponent(c.id)}`
        setBack({ href, label: "Back to your career", note: `Round ${round} of the ${E.title(E.calendar(c).find((s) => s.key === key)!.event, c, Number(key.split("@")[1]))}.` })
        opts = {
          seed: E.pressureBase(c, key, round) * 7919 + round,
          player: E.player(c),
          holes: E.holesFor(entry.mode),
          onRoundOver: (card) => {
            const strokes = card.scores.reduce((a, b) => a + b, 0)
            const score = entry.mode === "pressure" ? E.pressureBase(c, key, round) + strokes : strokes
            const played = { ...save.played, [key]: [...(save.played[key] ?? [])] }
            played[key][round - 1] = score
            void writeSave(c, played)
              .then(() => setBack({ href, label: "Back to your career", note: `Saved: ${score} for the round${entry.mode === "pressure" ? ` (${strokes} on 16 to 18)` : ""}.` }))
              .catch((e) => setBack({ href, label: "Back to your career", note: `Couldn't save the round: ${e instanceof Error ? e.message : String(e)}` }))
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
    void boot().catch((e) => setCareerErr(e instanceof Error ? e.message : String(e)))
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
          game.setLieView(!s.lieView)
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
      {game && <Hud game={game} showStats={env.stats} back={back} />}
      {careerErr && (
        <div className="absolute inset-0 grid place-items-center bg-background p-4">
          <div role="alert" className="plate grid max-w-md gap-3 p-4 text-sm">
            <p>{careerErr}</p>
            <a className="underline underline-offset-4" href="/career">
              Your careers
            </a>
          </div>
        </div>
      )}
      {env.noGpu && <NoGpu />}
    </div>
  )
}
