"use client"

import * as React from "react"
import Link from "next/link"
import { useSyncExternalStore } from "react"
import {
  ArrowUpIcon, BookOpenIcon, ChevronLeftIcon, ChevronRightIcon, CircleHelpIcon, EyeIcon, FootprintsIcon, Loader2Icon, MenuIcon, MinusIcon,
  PlusIcon, RotateCcwIcon, ScanEyeIcon, SlidersHorizontalIcon, TriangleAlertIcon, WavesIcon,
} from "lucide-react"
import type { Difficulty, Game, GameState, HoleMeta } from "@/game/play"
import { SETUP_LIMITS, onGreen } from "@/game/play"
import type { ClubId, P2 } from "@/game/types"
import { BAG, CLUB_LABEL, CLUB_SHORT, LIE_LABEL } from "@/game/types"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { Toggle } from "@/components/ui/toggle"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { ft, mph, parText, rl, scoreName, toPar, windFrom, yd } from "./format"
import { ScoreMark } from "./score-mark"
import { Readout, outcomeLine } from "./readout"
import { Strobe } from "./strobe"
import { TRACE_CSS } from "@/game/layout"
import { YardageBook } from "./book"

export function useGame(game: Game) {
  return useSyncExternalStore(game.subscribe, game.get, game.get)
}

const DEG = 180 / Math.PI
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

/** The aim's offset from the line the caddie would take: the hole's aim point off the tee, else the pin. */
function aimOffset(s: GameState) {
  const hs = s.hole
  const pin = s.pin
  if (!hs || !pin) return 0
  const a = s.info?.spec.aim
  const t: P2 = hs.ball.lie === "Tee" && a ? a : pin
  return wrap(s.aim - Math.atan2(t[1] - hs.ball.p[1], t[0] - hs.ball.p[0])) * DEG
}

function toPin(s: GameState) {
  const hs = s.hole
  const pin = s.pin
  if (!hs || !pin) return null
  return Math.hypot(pin[0] - hs.ball.p[0], pin[1] - hs.ball.p[1])
}

// --- the score bug (top-left) ---------------------------------------------------------------

/** The holes pressure mode simmed for you before you take over on the 16th tee. */
export type Carry = { strokes: number; par: number; holes: number }

/** A career event's standings, ready to draw: the top of the board and your line. */
export type Leaders = { title: string; rows: { id: number; place: string; name: string; score: number; me: boolean }[]; foot: string }

function Leaderboard({ board, className }: { board: Leaders; className?: string }) {
  return (
    <table className={cn("w-full text-sm", className)}>
      <caption className="wide px-3 pt-2 pb-1 text-left text-xs font-bold">{board.title}</caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">Position</th>
          <th scope="col">Player</th>
          <th scope="col">To par</th>
        </tr>
      </thead>
      <tbody>
        {board.rows.map((r) => (
          <tr key={r.id} className={cn("border-t", r.me && "bg-secondary font-bold")}>
            <td className="nums w-px py-1 pr-3 pl-3 whitespace-nowrap text-muted-foreground">{r.place}</td>
            {/* max-w-0 with w-full lets a long name take the spare width and truncate. */}
            <th scope="row" className={cn("w-full max-w-0 truncate py-1 pr-2 text-left", r.me ? "font-bold" : "font-normal")}>
              {r.name}
            </th>
            <td className={cn("wide nums w-px py-1 pr-3 text-right whitespace-nowrap", r.score < 0 && "text-score-under")}>{parText(r.score)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="border-t">
          <td colSpan={3} className="px-3 py-1.5 text-xs text-muted-foreground">
            {board.foot}
          </td>
        </tr>
      </tfoot>
    </table>
  )
}

function ScoreBug({ s, meta, carry }: { s: GameState; meta: HoleMeta | null; carry?: Carry }) {
  const hs = s.hole
  if (!hs) return null
  const n = toPar(s.card) + (carry ? carry.strokes - carry.par : 0)
  const played = (s.card?.scores.length ?? 0) + (carry?.holes ?? 0)
  return (
    <section aria-label="Score" className="plate pointer-events-auto flex items-stretch overflow-hidden">
      <div className="grid min-w-14 place-items-center bg-hud-raised px-3 py-2">
        <span className="sr-only">Hole</span>
        <span className="wide nums text-2xl leading-none font-bold">{hs.number}</span>
      </div>
      <div className="grid content-center gap-0.5 px-3 py-2">
        <p className="wide nums text-sm leading-none font-bold">
          Par {hs.par}
          {meta && <span className="font-normal text-muted-foreground"> · {yd(meta.length_m)} yd</span>}
        </p>
        <p className="text-xs leading-none text-muted-foreground">{meta?.name ?? s.course.name}</p>
      </div>
      <div className="grid min-w-16 content-center justify-items-end gap-0.5 border-l px-3 py-2">
        <span className="sr-only">Score to par</span>
        <span className={cn("wide nums text-xl leading-none font-bold", n < 0 && "text-score-under")}>{parText(n)}</span>
        <span className="nums text-xs leading-none text-muted-foreground">
          {hs.holed || hs.picked_up ? `thru ${played}` : `shot ${hs.strokes + 1}`}
        </span>
      </div>
    </section>
  )
}

// --- the shot plate (bottom-left) ------------------------------------------------------------

function WindArrow({ s }: { s: GameState }) {
  const c = s.caddie
  const speed = c ? c.wind_ms : s.conditions.wind.speed10
  // Screen-up is the aim line; the arrow points where the wind is going.
  const ang = c ? Math.atan2(c.cross_ms, -c.head_ms) : wrap(s.conditions.wind.toward - s.aim)
  const calm = speed < 0.8
  const label = calm
    ? "Wind calm"
    : `Wind ${mph(speed)} mph from the ${windFrom(s.conditions.wind.toward)}${c ? `, ${c.head_ms > 0.6 ? "into you" : c.head_ms < -0.6 ? "helping" : "across"}` : ""}`
  return (
    <div className="flex items-center gap-2" role="img" aria-label={label}>
      <span className="grid size-8 place-items-center rounded-full bg-hud-raised">
        {calm ? (
          <WavesIcon aria-hidden className="size-4 text-muted-foreground" />
        ) : (
          <ArrowUpIcon aria-hidden className="size-4" style={{ rotate: `${ang * DEG}deg` }} />
        )}
      </span>
      <span className="wide nums text-sm font-bold">{calm ? "Calm" : `${mph(speed)} mph`}</span>
    </div>
  )
}

function ClubPicker({ s, game, className }: { s: GameState; game: Game; className?: string }) {
  // Everyone knows their own stock carries; only a caddie adds what today's air and wind do.
  const read = s.caddie?.clubs
  return (
    <Select<ClubId>
      value={s.setup.club}
      onValueChange={(v) => v && game.setClub(v)}
      disabled={s.phase !== "address"}
      items={BAG.map((c) => ({ value: c, label: CLUB_LABEL[c] }))}
    >
      <SelectTrigger aria-label="Club" className={cn("min-w-36 bg-hud-raised font-bold", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {BAG.map((c) => {
          const r = read?.find((x) => x.club === c)
          return (
            <SelectItem key={c} value={c}>
              <span className="min-w-28">{CLUB_LABEL[c]}</span>
              {r && c !== "Putter" && (
                <span className="nums text-muted-foreground">{yd(s.caddieSpeaks ? r.today_m ?? r.still_m : r.still_m)} yd</span>
              )}
            </SelectItem>
          )
        })}
      </SelectContent>
    </Select>
  )
}

function ShotFacts({ s }: { s: GameState }) {
  const hs = s.hole
  const d = toPin(s)
  if (!hs || d === null) return null
  const putting = s.setup.club === "Putter" && onGreen(hs.ball)
  const feet = hs.ball.surface === "Green" || putting
  const c = s.caddieSpeaks ? s.caddie : null
  const pr = s.caddieSpeaks && putting ? s.puttRead : null
  return (
    <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-sm">
      <dt className="text-muted-foreground">Lie</dt>
      <dd className="font-bold">{LIE_LABEL[hs.ball.lie]}</dd>
      <dt className="text-muted-foreground">To the pin</dt>
      <dd className="wide nums font-bold">{feet ? `${ft(d)} ft` : `${yd(d)} yd`}</dd>
      {c && !feet && (
        <>
          <dt className="text-muted-foreground">Plays like</dt>
          <dd className="wide nums font-bold">{yd(c.plays_like_m)} yd</dd>
        </>
      )}
      {pr && (
        <>
          <dt className="text-muted-foreground">Plays like</dt>
          <dd className="wide nums font-bold">{ft(pr.plays_like_m)} ft</dd>
        </>
      )}
    </dl>
  )
}

// --- setup ------------------------------------------------------------------------------------

type SetupKey = keyof typeof SETUP_LIMITS
const SETUP_ROWS: { key: SetupKey; label: string; less: string; more: string; fmt: (v: number) => string }[] = [
  { key: "face_deg", label: "Clubface", less: "Close the face 1°", more: "Open the face 1°", fmt: (v) => (v === 0 ? "Square" : rl(v, 0)) },
  { key: "body_deg", label: "Body line", less: "Aim your body 1° left", more: "Aim your body 1° right", fmt: (v) => (v === 0 ? "Square" : rl(v, 0)) },
  {
    key: "ball_pos", label: "Ball position", less: "Move the ball back", more: "Move the ball forward",
    fmt: (v) => (v === 0 ? "Standard" : `${Math.abs(v * 6).toFixed(0)} cm ${v > 0 ? "forward" : "back"}`),
  },
  {
    key: "stance_width", label: "Stance width", less: "Narrow the stance", more: "Widen the stance",
    fmt: (v) => (["Very narrow", "Narrow", "Standard", "Wide", "Very wide"][v + 2] ?? String(v)),
  },
  {
    key: "stance_open_deg", label: "Stance", less: "Close the stance 2°", more: "Open the stance 2°",
    fmt: (v) => (v === 0 ? "Square" : `${Math.abs(v)}° ${v > 0 ? "open" : "closed"}`),
  },
  {
    key: "weight", label: "Weight", less: "Weight back", more: "Weight forward",
    fmt: (v) => (v === 0 ? "Centred" : `${Math.round(Math.abs(v) * 100)}% ${v > 0 ? "forward" : "back"}`),
  },
  {
    key: "grip_down_in", label: "Grip down", less: "Grip up the club", more: "Grip down the club",
    fmt: (v) => (v === 0 ? "Full length" : `${v} in`),
  },
]

function Stepper({
  label, value, less, more, onLess, onMore, disabled, lessDisabled, moreDisabled,
}: {
  label: string; value: string; less: string; more: string; onLess: () => void; onMore: () => void
  disabled: boolean; lessDisabled: boolean; moreDisabled: boolean
}) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-3">
      <div className="grid gap-0.5">
        <span className="text-xs text-muted-foreground">{label}</span>
        <output className="wide nums text-sm font-bold" aria-live="off">{value}</output>
      </div>
      <div className="flex gap-1">
        <Button variant="secondary" size="icon" aria-label={less} onClick={onLess} disabled={disabled || lessDisabled}>
          <MinusIcon aria-hidden />
        </Button>
        <Button variant="secondary" size="icon" aria-label={more} onClick={onMore} disabled={disabled || moreDisabled}>
          <PlusIcon aria-hidden />
        </Button>
      </div>
    </div>
  )
}

function SetupControls({ s, game }: { s: GameState; game: Game }) {
  const off = aimOffset(s)
  const dis = s.phase !== "address"
  const setup = s.setup
  const putt = setup.club === "Putter"
  const changed = SETUP_ROWS.some((r) => setup[r.key] !== 0)
  return (
    <div className="grid gap-3">
      <Stepper
        label="Aim"
        value={Math.abs(off) < 0.5 ? "At the target" : `${rl(off, 0)} of the target`}
        less="Aim 1° left"
        more="Aim 1° right"
        onLess={() => game.nudgeAim(-1)}
        onMore={() => game.nudgeAim(1)}
        disabled={dis}
        lessDisabled={false}
        moreDisabled={false}
      />
      {SETUP_ROWS.filter((r) => !putt || r.key === "face_deg" || r.key === "ball_pos").map((r) => {
        const [lo, hi, step] = SETUP_LIMITS[r.key]
        const v = setup[r.key] as number
        return (
          <Stepper
            key={r.key}
            label={r.label}
            value={r.fmt(v)}
            less={r.less}
            more={r.more}
            onLess={() => game.setSetup(r.key, v - step)}
            onMore={() => game.setSetup(r.key, v + step)}
            disabled={dis}
            lessDisabled={v <= lo}
            moreDisabled={v >= hi}
          />
        )
      })}
      <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => game.resetSetup()} disabled={dis || !changed}>
        <RotateCcwIcon aria-hidden data-icon="inline-start" />
        Standard setup
      </Button>
    </div>
  )
}

// --- the strobe plate (bottom-centre) ----------------------------------------------------------

function tempoLine(a: { tempo: number; back_ms: number; down_ms: number }) {
  return `${a.tempo.toFixed(1)} : 1, ${timesLine(a)}`
}

function timesLine(a: { back_ms: number; down_ms: number }) {
  return `${(a.back_ms / 1000).toFixed(2)} s back, ${(a.down_ms / 1000).toFixed(2)} s down`
}

function StrobePlate({ s }: { s: GameState }) {
  const shot = s.lastShot
  const practice = s.practice ? s.practiceSwings[0] ?? null : null
  const showLive = s.swinging || (s.phase === "address" && s.live.length > 1 && !practice)
  const samples = showLive ? s.live : practice ? practice.trace.samples : shot ? shot.trace.samples : []
  if (samples.length < 2) return null
  const analysis = showLive ? null : practice ? practice.analysis : shot ? shot.prepared.analysis : null
  const face = showLive ? null : practice ? practice.delivered?.delivery.face_deg ?? null : shot?.prepared.delivered?.delivery.face_deg ?? null
  const title = s.swinging ? "Swinging" : practice ? "Practice swing" : "Your swing"
  const timed = analysis && analysis.fault === null ? analysis : null
  // The trace's height and the camera's framing come from one rule (game/layout.ts); the
  // caption is always two lines so the plate's band never changes height.
  return (
    <figure className="plate pointer-events-none grid w-48 gap-1 p-2" aria-label={title}>
      <Strobe
        samples={samples}
        analysis={analysis}
        faceDeg={face}
        className="w-full"
        style={{ height: TRACE_CSS }}
        label={analysis ? `Swing trace: ${tempoLine(analysis)}` : "Swing trace, live"}
      />
      <figcaption className="nums grid text-center text-xs">
        <span className="font-bold">{timed ? `${timed.tempo.toFixed(1)} : 1` : title}</span>
        <span className="text-muted-foreground">{timed ? timesLine(timed) : "\u00a0"}</span>
      </figcaption>
    </figure>
  )
}

function PracticeList({ s }: { s: GameState }) {
  if (!s.practice || s.practiceSwings.length === 0) return null
  const max = Math.max(...s.practiceSwings.map((p) => p.analysis.back_ms + p.analysis.down_ms), 1)
  return (
    <section aria-label="Practice swings" className="plate pointer-events-auto grid gap-2 p-3">
      <h2 className="text-xs text-muted-foreground">Practice swings, newest first</h2>
      <ol className="grid gap-2">
        {s.practiceSwings.map((p, i) => {
          const a = p.analysis
          const ok = a.fault === null
          return (
            <li key={i} className="grid gap-1">
              <div className="flex h-2 overflow-hidden rounded-xs bg-hud-raised" aria-hidden>
                <span className="bg-muted-foreground" style={{ width: `${(a.back_ms / max) * 100}%` }} />
                <span className="bg-foreground" style={{ width: `${(a.down_ms / max) * 100}%` }} />
              </div>
              {/* Columns, so tempo, speed and path line up down the list; the hidden commas are for
                  screen readers, which would otherwise run the figures together. */}
              <p className="nums grid grid-cols-[4.5rem_4.5rem_1fr] gap-x-2 text-xs">
                {ok ? (
                  <>
                    <span className="font-bold">{a.tempo.toFixed(1)} : 1</span>
                    {p.pace_m !== null ? (
                      <span className="col-span-2 text-muted-foreground">
                        <span className="sr-only">, </span>pace {ft(p.pace_m)} ft
                      </span>
                    ) : (
                      p.delivered && (
                        <>
                          <span className="text-muted-foreground">
                            <span className="sr-only">, </span>
                            {mph(p.delivered.delivery.speed)} mph
                          </span>
                          <span className="text-muted-foreground">
                            <span className="sr-only">, </span>path {rl(p.delivered.delivery.path_deg, 0)}
                          </span>
                        </>
                      )
                    )}
                  </>
                ) : (
                  <span className="col-span-3 text-muted-foreground">Not a full swing</span>
                )}
              </p>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

// --- help -------------------------------------------------------------------------------------

export function HowToSwing() {
  return (
    <div className="grid gap-4 text-sm">
      <section className="grid gap-1">
        <h3 className="font-bold">Mouse or trackpad</h3>
        <p>
          Press anywhere on the course, pull back (down the screen) to take the club back, then push up through where you
          started. How fast you push is club speed. Which way you push is the path. How you turn at the top sets tempo and
          the face. There is no meter: the stroke is the swing.
        </p>
      </section>
      <section className="grid gap-1">
        <h3 className="font-bold">Touch</h3>
        <p>The same stroke with a finger, on the lower half of the screen.</p>
      </section>
      <section className="grid gap-1">
        <h3 className="font-bold">Gamepad</h3>
        <p>
          Pull the left stick back, then push it through. Hold the left trigger to hold the face open, the right trigger to
          close it, for shaped shots.
        </p>
      </section>
      <section className="grid gap-1">
        <h3 className="font-bold">Keyboard</h3>
        <p>
          Hold <Kbd>Space</Kbd> to swing back and release to swing through: a smooth, repeatable swing for players who
          can&rsquo;t drag. It is a stock swing, so it never counts in ranked play.
        </p>
        <ul className="grid gap-x-4 gap-y-1 text-muted-foreground sm:grid-cols-2">
          <li><Kbd>←</Kbd> <Kbd>→</Kbd> aim (hold <Kbd>Shift</Kbd> for 5°)</li>
          <li><Kbd>[</Kbd> <Kbd>]</Kbd> change club</li>
          <li><Kbd>P</Kbd> practice swings</li>
          <li><Kbd>L</Kbd> look at the lie</li>
          <li><Kbd>B</Kbd> yardage book</li>
          <li><Kbd>F</Kbd> first person</li>
          <li><Kbd>C</Kbd> crouch behind the ball, on the green</li>
          <li><Kbd>W</Kbd> walk the line, on the green</li>
          <li><Kbd>Enter</Kbd> walk on</li>
        </ul>
      </section>
    </div>
  )
}

// --- the menu (top-right) --------------------------------------------------------------------

const DIFFICULTY: { v: Difficulty; label: string; hint: string }[] = [
  { v: "learn", label: "Learn", hint: "Amateur’s help, plus aim line, path trail and putt preview" },
  { v: "amateur", label: "Amateur", hint: "Caddie’s club, yardages and green read; slope grid" },
  { v: "tour", label: "Tour", hint: "No help on screen" },
]

const TEE_TIMES: [number, string][] = [
  [7 + 40 / 60, "07:40"],
  [11 + 20 / 60, "11:20"],
  [14, "14:00"],
  [16 + 20 / 60, "16:20"],
  [18 + 40 / 60, "18:40"],
]

function GameMenu({ s, game, onHelp }: { s: GameState; game: Game; onHelp: () => void }) {
  const tee = TEE_TIMES.reduce((a, b) => (Math.abs(b[0] - s.teeTime) < Math.abs(a[0] - s.teeTime) ? b : a))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="secondary" size="icon" aria-label="Menu" className="pointer-events-auto bg-hud shadow-border" />}>
        <MenuIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuItem onClick={onHelp}>
          <CircleHelpIcon aria-hidden />
          How to swing
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            Help on screen
            {game.kind === "weekly" && <span className="block font-normal">Everyone plays the weekly medal with Amateur help.</span>}
            {!game.hasCaddie && <span className="block font-normal">The caddie&rsquo;s help needs a caddie on your team.</span>}
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup value={s.difficulty} onValueChange={(v) => game.setDifficulty(v as Difficulty)}>
            {DIFFICULTY.map((d) => (
              <DropdownMenuRadioItem key={d.v} value={d.v} disabled={game.kind === "weekly" && d.v !== s.difficulty}>
                <span className="grid">
                  <span>{d.label}</span>
                  <span className="text-xs text-muted-foreground">{d.hint}</span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Camera</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={s.camStyle} onValueChange={(v) => game.setCamStyle(v as GameState["camStyle"])}>
            <DropdownMenuRadioItem value="broadcast">Broadcast: cut to the landing</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="follow">Follow the ball</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuCheckboxItem checked={s.firstPerson} onCheckedChange={(v) => game.setFirstPerson(!!v)}>
            First person at address
          </DropdownMenuCheckboxItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Sound</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={s.sound} onValueChange={(v) => game.setSound(v as GameState["sound"])}>
            <DropdownMenuRadioItem value="full">On</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="low">Quiet</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="off">Off</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        {/* Career and weekly rounds keep the event’s tee time, and a hole can’t be played twice. */}
        {game.kind === "free" && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Tee time (sets the sun)</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={String(tee[0])} onValueChange={(v) => game.setTeeTime(Number(v))}>
                {TEE_TIMES.map(([h, l]) => (
                  <DropdownMenuRadioItem key={l} value={String(h)}>
                    <span className="nums">{l}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </>
        )}
        <DropdownMenuSeparator />
        {game.kind === "free" && (
          <DropdownMenuItem onClick={() => void game.replay()}>
            <RotateCcwIcon aria-hidden />
            Play the hole again
          </DropdownMenuItem>
        )}
        <DropdownMenuItem render={<Link href="/" />}>
          <ChevronLeftIcon aria-hidden />
          Back to the title
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// --- the card ----------------------------------------------------------------------------------

/** The round so far against par, with any simmed holes; a one-hole round is that hole. */
function roundToPar(s: GameState, carry?: Carry) {
  const c = s.card
  if (!c) return 0
  return c.scores.reduce((a, b) => a + b, 0) + (carry?.strokes ?? 0) - c.pars.slice(0, c.scores.length).reduce((a, b) => a + b, 0) - (carry?.par ?? 0)
}

/** The round's card, printed like a paper one: every hole of the round from the first tee,
 *  scores filling in as you go. A round on both nines splits into Out (holes 1 to 9) and In
 *  (10 to 18) with their subtotals, so 18 holes fit a phone without scrolling sideways. */
function Card({ s, carry }: { s: GameState; carry?: Carry }) {
  const c = s.card
  if (!c || c.scores.length === 0) return null
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
  const total = sum(c.scores) + (carry?.strokes ?? 0)
  const par = sum(c.pars.slice(0, c.scores.length)) + (carry?.par ?? 0)
  const all = c.holes.map((_, i) => i)
  const front = all.filter((i) => c.holes[i] <= 9)
  const back = all.filter((i) => c.holes[i] > 9)
  const nines = front.length && back.length ? [front, back] : [all]
  const split = nines.length > 1
  // Hole columns are a fixed width, so the two nines line up and blank holes hold their place.
  const col = "w-6.5 sm:w-8.5"
  return (
    <div className="grid gap-2">
      {nines.map((ix, k) => {
        const lead = k === 0 && carry
        const played = ix.filter((i) => i < c.scores.length)
        return (
          <table key={k} className="w-full text-xs sm:text-sm">
            <caption className="sr-only">{split ? (k === 0 ? "Scorecard, out" : "Scorecard, in") : "Scorecard"}</caption>
            <thead>
              <tr className="border-b text-muted-foreground">
                <th scope="row" className="py-1 pr-2 text-left font-normal">
                  Hole
                </th>
                {lead && (
                  <th scope="col" className="nums w-12 py-1 font-normal">
                    1 to {carry.holes}
                  </th>
                )}
                {ix.map((i) => (
                  <th key={i} scope="col" className={cn("nums py-1 font-normal", col)}>
                    {c.holes[i]}
                  </th>
                ))}
                {split && (
                  <th scope="col" className="w-8 py-1 text-right font-normal sm:w-10">
                    {k === 0 ? "Out" : "In"}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              <tr className="border-b text-muted-foreground">
                <th scope="row" className="py-1 pr-2 text-left font-normal">
                  Par
                </th>
                {lead && <td className="nums py-1 text-center">{carry.par}</td>}
                {ix.map((i) => (
                  <td key={i} className="nums py-1 text-center">
                    {c.pars[i]}
                  </td>
                ))}
                {split && <td className="nums py-1 text-right">{sum(ix.map((i) => c.pars[i]))}</td>}
              </tr>
              <tr>
                <th scope="row" className="py-1.5 pr-2 text-left font-normal text-muted-foreground">
                  Score
                </th>
                {lead && <td className="nums py-1.5 text-center">{carry.strokes}</td>}
                {ix.map((i) => (
                  <td key={i} className="py-1.5 text-center">
                    {i < c.scores.length ? <ScoreMark score={c.scores[i]} par={c.pars[i]} /> : null}
                  </td>
                ))}
                {split && <td className="wide nums py-1.5 text-right font-bold">{played.length ? sum(played.map((i) => c.scores[i])) : null}</td>}
              </tr>
            </tbody>
          </table>
        )
      })}
      <p className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-muted-foreground">Total</span>
        <span className={cn("wide nums text-lg font-bold", total < par && "text-score-under")}>
          {total} <span className="text-sm font-normal">({parText(total - par)})</span>
        </span>
      </p>
      {carry && <p className="text-xs text-muted-foreground">Holes 1 to {carry.holes} were simmed from your form.</p>}
    </div>
  )
}

// --- the HUD ------------------------------------------------------------------------------------

function CenterBottom({ children }: { children: React.ReactNode }) {
  return <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-2 sm:bottom-6">{children}</div>
}

function continueLabel(s: GameState) {
  const f = s.lastShot?.finish
  if (!f) return "Walk on"
  if (f.hole.holed || f.hole.picked_up) return "Finish the hole"
  return "Walk to the ball"
}

export function Hud({
  game,
  showStats,
  back,
  carry,
  boards,
}: {
  game: Game
  showStats: boolean
  back?: { href: string; label: string; note: string }
  carry?: Carry
  /** A career round's leaderboards: before this round (shown on each tee) and after it. */
  boards?: { tee?: Leaders; end?: Leaders }
}) {
  const s = useGame(game)
  const [help, setHelp] = React.useState(false)
  const [setupOpen, setSetupOpen] = React.useState(false)
  // The phone's club-and-setup sheet closes when the book opens over it: two modals stacked
  // as siblings would both take the same Escape.
  const [sheet, setSheet] = React.useState(false)
  const meta = s.holes.find((h) => h.number === s.hole?.number) ?? null
  const address = s.phase === "address"
  // A sheet left open never comes back by itself at the next address.
  if (!address && sheet) setSheet(false)
  const hs = s.hole
  const club = s.setup.club

  if (s.phase === "no-gpu") return <NoGpu />

  const toggleItems = (
    <>
      <Toggle size="sm" variant="outline" pressed={s.practice} onPressedChange={(p) => game.setPractice(p)} disabled={!address}>
        Practice swing
      </Toggle>
      <Toggle size="sm" variant="outline" pressed={s.look === "lie"} onPressedChange={() => game.setLook("lie")} disabled={!address}>
        <EyeIcon aria-hidden data-icon="inline-start" />
        Look at the lie
      </Toggle>
      <Button
        size="sm"
        variant="outline"
        className="h-12 gap-1 text-[0.8rem] has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5"
        aria-haspopup="dialog"
        disabled={!address || s.swinging}
        onClick={() => {
          setSheet(false)
          game.setBook(true)
        }}
      >
        <BookOpenIcon aria-hidden data-icon="inline-start" />
        Yardage book
      </Button>
      {hs && onGreen(hs.ball) && (
        <>
          <Toggle size="sm" variant="outline" pressed={s.look === "crouch"} onPressedChange={() => game.setLook("crouch")} disabled={!address}>
            <ScanEyeIcon aria-hidden data-icon="inline-start" />
            Crouch behind it
          </Toggle>
          <Toggle size="sm" variant="outline" pressed={s.look === "line"} onPressedChange={() => game.setLook("line")} disabled={!address}>
            <FootprintsIcon aria-hidden data-icon="inline-start" />
            Walk the line
          </Toggle>
        </>
      )}
    </>
  )
  const toggles = <div className="flex flex-wrap gap-1">{toggleItems}</div>

  const shotPlate = (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-3">
        <ClubPicker s={s} game={game} />
        <WindArrow s={s} />
      </div>
      <ShotFacts s={s} />
      {s.caddieSpeaks && (club === "Putter" ? s.puttRead : s.caddie) && (
        <p className="border-t pt-2 text-sm">
          <span className="sr-only">Caddie: </span>
          {club === "Putter" ? s.puttRead?.line : s.caddie?.line}
        </p>
      )}
      {s.practice && (
        <p className="border-t pt-2 text-sm text-muted-foreground">Practice swings don&rsquo;t count. Turn practice off to hit the shot.</p>
      )}
    </div>
  )

  return (
    <div className="pointer-events-none absolute inset-0 z-10 select-none">
      <h1 className="sr-only">
        {s.course.name}
        {hs ? `, hole ${hs.number}` : ""}
      </h1>

      {/* top-left: the score bug */}
      <div className="absolute top-2 left-2 flex max-w-[calc(100%-4.5rem)] flex-col items-start gap-2 sm:top-4 sm:left-4">
        {hs && s.phase !== "loading" && <ScoreBug s={s} meta={meta} carry={carry} />}
        {/* On each tee, the broadcast’s leaderboard graphic; phones get it at the end of the round. */}
        {address && hs && hs.strokes === 0 && boards?.tee && (
          <section aria-label="Leaderboard" className="plate pointer-events-auto hidden w-64 overflow-hidden sm:block">
            <Leaderboard board={boards.tee} />
          </section>
        )}
        {/* phones: the shot plate and setup live in a bottom sheet */}
        {address && (
          <Sheet open={sheet} onOpenChange={setSheet}>
            <SheetTrigger
              render={
                <Button variant="secondary" className="pointer-events-auto bg-hud shadow-border sm:hidden">
                  <SlidersHorizontalIcon aria-hidden data-icon="inline-start" />
                  <span className="font-bold">{CLUB_SHORT[club]}</span>
                  <span className="nums text-muted-foreground">
                    {(() => {
                      const d = toPin(s)
                      return d === null ? "" : hs?.ball.surface === "Green" ? `${ft(d)} ft` : `${yd(d)} yd`
                    })()}
                  </span>
                  <span>Club and setup</span>
                </Button>
              }
            />
            <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto overscroll-contain bg-hud p-4">
              <SheetTitle>Club and setup</SheetTitle>
              <SheetDescription className="sr-only">Choose a club, read the shot and set up to the ball.</SheetDescription>
              {shotPlate}
              {toggles}
              <SetupControls s={s} game={game} />
            </SheetContent>
          </Sheet>
        )}
        <div className="sm:hidden">
          <PracticeList s={s} />
        </div>
      </div>

      {/* top-right: the menu */}
      <div className="absolute top-2 right-2 flex gap-2 sm:top-4 sm:right-4">
        <GameMenu s={s} game={game} onHelp={() => setHelp(true)} />
      </div>

      {/* faults and the walk-the-line read: empty live regions until there is something to say */}
      <div className="absolute inset-x-0 top-20 grid px-2 sm:top-24">
        <div role="status" className="flex justify-center">
          {s.fault && (
            <p className="plate pointer-events-auto mb-2 flex max-w-md items-start gap-2 p-3 text-sm">
              <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
              {s.fault}
            </p>
          )}
        </div>
        <div role="status" className="flex justify-center">
          {s.look === "line" && s.lineRead && (
            <p className="plate pointer-events-auto flex max-w-md items-start gap-2 p-3 text-sm">
              <FootprintsIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>
                <span className="sr-only">Walking the line: </span>
                {s.lineRead.words.join(". ")}.
              </span>
            </p>
          )}
        </div>
      </div>

      {/* bottom-left (wider screens): the shot plate, scrolling rather than running under the
          score bug when the screen is short (a phone on its side) */}
      {address && (
        <div className="absolute bottom-4 left-4 hidden max-h-[calc(100%-6.5rem)] w-80 gap-2 overflow-y-auto overscroll-contain sm:grid">
          <PracticeList s={s} />
          <section aria-label="Shot" className="plate pointer-events-auto grid gap-3 p-3">
            {shotPlate}
            {/* one even grid, so the buttons read as rows of two rather than a ragged wrap */}
            <div className="grid grid-cols-2 gap-1">
              {toggleItems}
              <Toggle size="sm" variant="outline" pressed={setupOpen} onPressedChange={setSetupOpen}>
                <SlidersHorizontalIcon aria-hidden data-icon="inline-start" />
                Setup
              </Toggle>
            </div>
          </section>
        </div>
      )}

      {/* right (wider screens): setup at address */}
      {address && setupOpen && (
        <section aria-label="Setup" className="plate pointer-events-auto absolute top-16 right-4 hidden max-h-[calc(100%-5rem)] w-80 overflow-y-auto overscroll-contain p-3 sm:block">
          <h2 className="mb-3 text-sm font-bold">Setup for the {CLUB_LABEL[club].toLowerCase()}</h2>
          <SetupControls s={s} game={game} />
        </section>
      )}

      {/* the swing prompt, before the first swing of the round */}
      {address && !s.swinging && s.shots.length === 0 && s.live.length < 2 && s.practiceSwings.length === 0 && (
        <CenterBottom>
          <p className="plate max-w-sm p-3 text-center text-sm">
            <span className="max-sm:hidden">Press and pull back to take the club back, then push up through the ball. </span>
            <span className="sm:hidden">Swing on the lower half: drag down, then push up through the ball. </span>
            <span className="text-muted-foreground max-sm:hidden">
              Or hold <Kbd>Space</Kbd> and release.
            </span>
          </p>
        </CenterBottom>
      )}

      {/* bottom-centre: the strobe trace, in a corner on a short screen (game/layout.ts). Where
          the readout opens over it (a phone, a short screen) the readout carries the tempo. */}
      {(address || s.phase === "flight" || s.phase === "result") && (
        <div
          className={cn(
            "pointer-events-none absolute bottom-3 flex justify-center max-sm:inset-x-0 sm:right-4 sm:bottom-4 sm:left-[22rem] lg:inset-x-0",
            "[@media(max-height:559px)]:inset-x-auto [@media(max-height:559px)]:right-2 [@media(max-height:559px)]:bottom-2",
            s.phase === "result" && "max-sm:hidden [@media(max-height:559px)]:hidden",
          )}
        >
          <StrobePlate s={s} />
        </div>
      )}

      {/* right: the readout after a shot */}
      {s.phase === "result" && s.lastShot && (
        <section
          aria-label="Shot result"
          className="plate-raised pointer-events-auto absolute inset-x-2 bottom-2 grid max-h-[62dvh] gap-4 overflow-y-auto overscroll-contain p-4 sm:inset-x-auto sm:top-16 sm:right-4 sm:bottom-auto sm:max-h-[calc(100%-5rem)] sm:w-[22rem]"
        >
          <p className="enter text-base font-bold">{outcomeLine(s.lastShot, s.pin)}</p>
          <Readout shot={s.lastShot} leftHanded={s.setup.left_handed} />
          <Button autoFocus className="enter" style={{ "--stagger": 3 } as React.CSSProperties} onClick={() => void game.next()}>
            {continueLabel(s)}
            <ChevronRightIcon aria-hidden data-icon="inline-end" />
          </Button>
        </section>
      )}

      {/* the hole from above, before the walk to the tee */}
      {s.phase === "overview" && hs && (
        <CenterBottom>
          <section aria-labelledby="overview-title" className="plate-raised enter pointer-events-auto grid w-full max-w-md grid-cols-1 gap-3 p-6">
            <p className="text-sm text-muted-foreground">{s.course.name}</p>
            <h2 id="overview-title" className="wide text-3xl leading-tight font-bold">
              Hole {hs.number}
              {meta ? `, ${meta.name}` : ""}
            </h2>
            <p className="wide nums text-sm">
              Par {hs.par}
              {meta ? `, ${yd(meta.length_m)} yd` : ""}. Greens at {s.conditions.stimp.toFixed(1)}.
            </p>
            <WindArrow s={s} />
            <Button autoFocus onClick={() => void game.next()}>
              Walk to the tee
              <ChevronRightIcon aria-hidden data-icon="inline-end" />
            </Button>
          </section>
        </CenterBottom>
      )}

      {/* holed */}
      {s.phase === "holed" && hs && (
        <CenterBottom>
          <section aria-labelledby="holed-title" className="plate-raised enter pointer-events-auto grid w-full max-w-md grid-cols-1 gap-3 p-6">
            <h2 id="holed-title" className={cn("wide text-3xl font-bold", hs.strokes < hs.par && "text-score-under")}>
              {scoreName(hs.strokes, hs.par)}
            </h2>
            <p className="nums text-sm text-muted-foreground">
              {hs.strokes} {hs.strokes === 1 ? "stroke" : "strokes"}, {hs.putts} {hs.putts === 1 ? "putt" : "putts"}
              {hs.penalties ? `, ${hs.penalties} penalty ${hs.penalties === 1 ? "stroke" : "strokes"}` : ""}
            </p>
            <Card s={s} carry={carry} />
            <Button autoFocus onClick={() => void game.next()}>
              Next hole
              <ChevronRightIcon aria-hidden data-icon="inline-end" />
            </Button>
          </section>
        </CenterBottom>
      )}

      {/* round over */}
      {s.phase === "round-over" && hs && (
        <CenterBottom>
          <section
            aria-labelledby="over-title"
            className="plate-raised enter pointer-events-auto grid max-h-[calc(100dvh-1.5rem)] w-full max-w-lg grid-cols-1 gap-4 overflow-y-auto overscroll-contain p-6 sm:max-h-[calc(100dvh-3rem)]"
          >
            <h2 id="over-title" className={cn("wide text-3xl font-bold", roundToPar(s, carry) < 0 && "text-score-under")}>
              {s.card && s.card.scores.length === 1 ? scoreName(hs.strokes, hs.par) : "Round complete"}
            </h2>
            <Card s={s} carry={carry} />
            {boards?.end && <Leaderboard board={boards.end} className="-mx-3 w-[calc(100%+1.5rem)]" />}
            {back ? (
              <div className="grid gap-3">
                <p role="status" className="text-sm text-muted-foreground">
                  {back.note}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button autoFocus render={<Link href={back.href} />} nativeButton={false}>
                    {back.label}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button autoFocus onClick={() => void game.replay()}>
                  <RotateCcwIcon aria-hidden data-icon="inline-start" />
                  Play it again
                </Button>
                <Button variant="secondary" render={<Link href="/" />} nativeButton={false}>
                  Back to the title
                </Button>
              </div>
            )}
          </section>
        </CenterBottom>
      )}

      {/* loading */}
      {s.phase === "loading" && (
        <div className="pointer-events-auto absolute inset-0 grid place-items-center bg-background">
          <div role="status" className="plate flex items-center gap-3 p-4 text-sm">
            <Loader2Icon aria-hidden className="size-4 motion-safe:animate-spin" />
            {s.stage || "Loading"}
          </div>
        </div>
      )}

      {/* errors */}
      {s.phase === "error" && (
        <div className="pointer-events-auto absolute inset-0 grid place-items-center bg-background p-4">
          <section aria-labelledby="error-title" className="plate-raised grid max-w-md gap-3 p-6">
            <h2 id="error-title" className="flex items-center gap-2 text-xl font-bold">
              <TriangleAlertIcon aria-hidden className="size-5" />
              The course didn&rsquo;t load
            </h2>
            <p className="text-sm">Something failed while setting up the hole. Reloading usually fixes it.</p>
            <p className="font-mono text-xs break-words text-muted-foreground">{s.error}</p>
            <Button onClick={() => window.location.reload()}>Reload</Button>
          </section>
        </div>
      )}

      {showStats && <StatsPlate s={s} />}

      <YardageBook game={game} s={s} />

      <Dialog open={help} onOpenChange={setHelp}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto overscroll-contain">
          <DialogHeader>
            <DialogTitle>How to swing</DialogTitle>
            <DialogDescription>Your hands are the skill. Every number comes from the stroke you make.</DialogDescription>
          </DialogHeader>
          <HowToSwing />
        </DialogContent>
      </Dialog>
    </div>
  )
}

function StatsPlate({ s }: { s: GameState }) {
  const st = s.stats
  return (
    <dl className="plate nums pointer-events-none absolute right-2 bottom-2 grid grid-cols-[auto_auto] gap-x-3 p-2 text-xs max-sm:top-16 max-sm:bottom-auto">
      <dt className="text-muted-foreground">Renderer</dt>
      <dd>{st.backend ?? "–"}</dd>
      <dt className="text-muted-foreground">Frame</dt>
      <dd>{st.frameMs} ms</dd>
      <dt className="text-muted-foreground">Frame rate</dt>
      <dd>{st.fps} fps</dd>
      <dt className="text-muted-foreground">GPU</dt>
      <dd>{st.gpuMs === null ? "not timed" : `${st.gpuMs} ms`}</dd>
      <dt className="text-muted-foreground">Resolution</dt>
      <dd>{Math.round(st.ratio * 100)}%</dd>
      <dt className="text-muted-foreground">Physics</dt>
      <dd>
        {st.physicsMs} ms (max {st.physicsMax})
      </dd>
      <dt className="text-muted-foreground">Input to launch</dt>
      <dd>{st.latencyMs === null ? "–" : `${Math.round(st.latencyMs)} ms`}</dd>
    </dl>
  )
}

export function NoGpu() {
  return (
    <main className="pointer-events-auto absolute inset-0 grid place-items-center overflow-y-auto bg-background p-4">
      <section aria-labelledby="nogpu-title" className="plate-raised grid max-w-lg gap-4 p-6">
        <h1 id="nogpu-title" className="wide text-2xl font-bold">
          This browser can&rsquo;t draw the course
        </h1>
        <p>
          Magnus draws the course with WebGPU or WebGL2, and this browser has neither switched on. Hardware acceleration may
          be turned off in its settings, or the device may be too old.
        </p>
        <p className="text-sm text-muted-foreground">
          Chrome, Edge, Safari and Firefox from the last few years all work. Nothing was saved or sent. Your career works
          without the course: you can enter events and sim them.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button render={<Link href="/" />} nativeButton={false}>
            Back to the title
          </Button>
          <Button variant="secondary" render={<Link href="/career" />} nativeButton={false}>
            Your career
          </Button>
        </div>
      </section>
    </main>
  )
}
