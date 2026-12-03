"use client"

import * as React from "react"
import { Game } from "@/game/play"
import { Hud, NoGpu } from "./hud"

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

  React.useEffect(() => {
    if (env.noGpu) return
    const g = new Game({ seed: env.seed, hole: env.hole })
    window.__magnus = { game: g, state: () => g.get(), m: () => g.measurements() }
    void g.start(canvas.current!, pad.current!, { forceWebGL: env.forceWebGL, lite: env.lite, reduced: env.reduced })
    const id = requestAnimationFrame(() => setGame(g))
    return () => {
      cancelAnimationFrame(id)
      g.dispose()
      if (window.__magnus?.game === g) delete window.__magnus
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
      {game && <Hud game={game} showStats={env.stats} />}
      {env.noGpu && <NoGpu />}
    </div>
  )
}
