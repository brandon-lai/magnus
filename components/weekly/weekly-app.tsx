"use client"

import * as React from "react"
import Link from "next/link"
import { getKey } from "@/lib/account/client"
import { COURSE_NAME, type CourseId } from "@/lib/career/engine"
import {
  checkRound,
  deleteAllRounds,
  deleteRound,
  fetchBoard,
  fetchSetup,
  listRounds,
  postRound,
  pruneRounds,
  saveRound,
  type BoardEntry,
  type LocalRound,
  type WeeklySetup,
} from "@/lib/weekly/client"
import { mph, parText, windFrom } from "@/components/game/format"
import { ScoreMark } from "@/components/game/score-mark"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
const courseName = (id: string) => COURSE_NAME[id as CourseId] ?? id
const DAYS = ["Thursday", "Friday", "Saturday", "Sunday"]
const firmness = (f: number) => (f < 0.4 ? "Soft" : f < 0.55 ? "Medium" : f < 0.68 ? "Firm" : "Very firm")
const gusts = (g: number) => (g < 0.22 ? "steady" : g < 0.32 ? "with gusts" : "gusty")
const nine = (holes: number[]) => (holes[0] === 1 ? "front nine" : holes[0] === 10 ? "back nine" : `holes ${holes[0]} to ${holes.at(-1)}`)
const when = (ms: number) =>
  new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(ms)
const finishedAt = (ms: number) => new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(ms)

type Board = { entries: BoardEntry[] } | { error: string }

export function WeeklyApp() {
  const [setup, setSetup] = React.useState<WeeklySetup | null>(null)
  const [setupErr, setSetupErr] = React.useState<string | null>(null)
  const [rounds, setRounds] = React.useState<LocalRound[] | null>(null)
  const [roundsErr, setRoundsErr] = React.useState<string | null>(null)
  const [board, setBoard] = React.useState<Board | null>(null)
  const [key, setKeyState] = React.useState<string | null>(null)

  const loadBoard = React.useCallback(async (week: string, k: string | null) => {
    const b = await fetchBoard(week, k)
    setBoard(b.ok ? { entries: b.body.entries } : { error: b.error })
  }, [])
  const loadRounds = React.useCallback(async () => {
    try {
      await pruneRounds()
      setRounds(await listRounds())
    } catch (e) {
      setRoundsErr(msg(e))
      setRounds([])
    }
  }, [])

  React.useEffect(() => {
    // The key and the rounds live in the browser and the week comes from the server, so all
    // three load after the first paint.
    const id = requestAnimationFrame(() => {
      const k = getKey()
      setKeyState(k)
      void loadRounds()
      fetchSetup().then(
        (s) => {
          setSetup(s)
          void loadBoard(s.week, k)
        },
        (e) => setSetupErr(msg(e)),
      )
    })
    return () => cancelAnimationFrame(id)
  }, [loadBoard, loadRounds])

  const refresh = () => {
    void loadRounds()
    if (setup) void loadBoard(setup.week, key)
  }

  return (
    <main id="main" className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-6 p-4 sm:p-8">
      <header className="grid gap-2">
        <Link href="/" className="w-fit text-sm text-muted-foreground underline-offset-4 hover:underline">
          Magnus
        </Link>
        <h1 className="wide text-4xl font-bold">Weekly medal</h1>
        <p className="text-muted-foreground">
          One nine a week, the same for everyone: the course, pins, wind and greens all come from the week&rsquo;s seed. Play it as
          often as you like. When you post a round, the server replays every swing to check the score before it goes on the board.
        </p>
      </header>

      <section aria-labelledby="week-title" className="plate grid gap-4 p-4">
        <h2 id="week-title" className="semiwide text-lg font-semibold">
          {setup ? (
            <>
              <span className="nums">{setup.week}</span>: {courseName(setup.course)}, {nine(setup.holes)}
            </>
          ) : (
            "This week"
          )}
        </h2>
        {setupErr ? (
          <p role="alert">{setupErr}</p>
        ) : !setup ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner /> Reading this week&rsquo;s setup
          </p>
        ) : (
          <>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
              <dt className="text-muted-foreground">Tees and pins</dt>
              <dd>Medal tees, {DAYS[setup.conditions.day] ?? "Thursday"}&rsquo;s pin sheet</dd>
              <dt className="text-muted-foreground">Wind</dt>
              <dd className="nums">
                {mph(setup.conditions.wind.speed10)} mph from the {windFrom(setup.conditions.wind.toward)}, {gusts(setup.conditions.wind.gustiness)}
              </dd>
              <dt className="text-muted-foreground">Air</dt>
              <dd className="nums">
                {Math.round((setup.conditions.weather.temp_c * 9) / 5 + 32)}°F, {Math.round(setup.conditions.weather.humidity * 100)}% humidity
              </dd>
              <dt className="text-muted-foreground">Ground</dt>
              <dd className="nums">
                {firmness(setup.conditions.firm)}; greens at {setup.conditions.stimp.toFixed(1)} on the Stimpmeter
              </dd>
              <dt className="text-muted-foreground">Help on screen</dt>
              <dd>Amateur, for everyone</dd>
              <dt className="text-muted-foreground">Closes</dt>
              <dd>{when(setup.closes_ms)}</dd>
            </dl>
            <Link href="/play?weekly=1" className={cn(buttonVariants({ size: "lg" }), "w-full sm:w-fit")}>
              Play this week&rsquo;s nine
            </Link>
          </>
        )}
      </section>

      <section aria-labelledby="rounds-title" className="grid gap-3">
        <h2 id="rounds-title" className="semiwide text-lg font-semibold">
          Your rounds
        </h2>
        {roundsErr && (
          <p role="alert" className="plate p-4 text-sm">
            {roundsErr}
          </p>
        )}
        {rounds === null ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner /> Reading your rounds
          </p>
        ) : rounds.length === 0 ? (
          !roundsErr && <p className="text-sm text-muted-foreground">No rounds yet. Finish the nine and it appears here, checked by the server.</p>
        ) : (
          <ul className="grid gap-3">
            {rounds.map((r) => (
              <RoundItem key={r.id} round={r} current={setup?.week ?? null} playerKey={key} onChange={refresh} />
            ))}
          </ul>
        )}
        <p className="text-sm text-muted-foreground">
          Rounds stay in this browser until a day after their week closes, then they&rsquo;re deleted. A posted round&rsquo;s swings
          are kept on the server until a week after the board closes.{" "}
          <Link href="/privacy" className="underline underline-offset-4">
            What&rsquo;s kept, and where
          </Link>
        </p>
        {rounds && rounds.length > 0 && (
          <Button
            variant="secondary"
            className="w-fit"
            onClick={async () => {
              if (!window.confirm("Delete every weekly round kept in this browser? Posted scores stay on the board.")) return
              try {
                await deleteAllRounds()
              } catch (e) {
                setRoundsErr(msg(e))
              }
              void loadRounds()
            }}
          >
            Delete my rounds from this browser
          </Button>
        )}
      </section>

      <section aria-labelledby="board-title" className="grid gap-3">
        <h2 id="board-title" className="semiwide text-lg font-semibold">
          The board
        </h2>
        {!board ? (
          setupErr ? (
            <p className="text-sm text-muted-foreground">The board needs this week&rsquo;s setup first.</p>
          ) : (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner /> Reading the board
            </p>
          )
        ) : "error" in board ? (
          <p className="plate p-4 text-sm">{board.error}</p>
        ) : board.entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">No cards on the board yet this week.</p>
        ) : (
          <Table>
            <TableCaption>Every card was checked by replaying its swings.{key ? " Yours is marked." : ""}</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead className="w-14">Pos</TableHead>
                <TableHead>Player</TableHead>
                <TableHead className="text-right">Score</TableHead>
                <TableHead className="text-right">To par</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {board.entries.map((e, i) => (
                <TableRow key={i} data-state={e.you ? "selected" : undefined} className={cn(e.you && "font-semibold")}>
                  <TableCell className="nums">{`${e.tied ? "T" : ""}${e.rank}`}</TableCell>
                  <TableCell>
                    {e.name}
                    {e.you && <span className="sr-only"> (you)</span>}
                  </TableCell>
                  <TableCell className="nums text-right">{e.total}</TableCell>
                  <TableCell className="nums text-right">{parText(e.to_par)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
    </main>
  )
}

function RoundItem({ round: r, current, playerKey, onChange }: { round: LocalRound; current: string | null; playerKey: string | null; onChange: () => void }) {
  const [busy, setBusy] = React.useState<null | "check" | "post" | "delete">(null)
  const [err, setErr] = React.useState<{ text: string; needsKey: boolean } | null>(null)
  const strokes = sum(r.card.scores)
  const par = sum(r.card.pars)
  const c = r.check
  const checked = !!c && !("error" in c) && c.ok
  const late = current !== null && r.week !== current

  const check = async () => {
    setBusy("check")
    setErr(null)
    await saveRound({ ...r, check: await checkRound(r) }).catch((e) => setErr({ text: msg(e), needsKey: false }))
    setBusy(null)
    onChange()
  }
  const post = async () => {
    setBusy("post")
    setErr(null)
    // Without a key the server still answers: 503 when there's no database, 401 when there is.
    const a = await postRound(r, playerKey ?? "")
    if (a.ok) {
      await saveRound({ ...r, posted: { at: Date.now(), rank: a.body.rank } }).catch(() => {})
      setBusy(null)
      onChange()
      return
    }
    setErr({ text: a.error, needsKey: a.status === 401 })
    setBusy(null)
  }
  const remove = async () => {
    if (!window.confirm("Delete this round from this browser? If you posted it, it stays on the board.")) return
    setBusy("delete")
    try {
      await deleteRound(r.id)
      onChange()
    } catch (e) {
      setErr({ text: msg(e), needsKey: false })
      setBusy(null)
    }
  }

  const status =
    busy === "check"
      ? "Checking with the server…"
      : busy === "post"
        ? "Posting…"
        : r.posted
          ? `On the board in position ${r.posted.rank} when you posted it.`
          : !c
            ? "Not checked by the server yet."
            : "error" in c
              ? `Not checked yet: ${c.error}`
              : c.ok
                ? `The server replayed your swings and got ${c.total} (${parText(c.to_par)}).`
                : `The server didn’t accept this round. ${c.reasons.join(" ")}`

  return (
    <li className="plate grid gap-3 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">
          <span className="nums">
            {strokes} ({parText(strokes - par)})
          </span>{" "}
          <span className="font-normal text-muted-foreground">
            at {courseName(r.course)}, finished {finishedAt(r.finished)}
            {late ? `, for ${r.week}` : ""}
          </span>
        </p>
        {r.posted ? (
          <Badge>Posted</Badge>
        ) : checked ? (
          <Badge variant="secondary">Checked</Badge>
        ) : c && !("error" in c) ? (
          <Badge variant="outline">Not accepted</Badge>
        ) : (
          <Badge variant="outline">Not checked</Badge>
        )}
      </div>
      <div className="overflow-x-auto overscroll-x-contain">
        <table className="text-sm">
          <caption className="sr-only">Scorecard</caption>
          <tbody>
            <tr className="text-xs text-muted-foreground">
              <th scope="row" className="pr-3 text-left font-normal">
                Hole
              </th>
              {r.card.holes.map((h) => (
                <td key={h} className="nums w-6.5 text-center sm:w-8.5">
                  {h}
                </td>
              ))}
            </tr>
            <tr>
              <th scope="row" className="pr-3 text-left text-xs font-normal text-muted-foreground">
                Score
              </th>
              {r.card.scores.map((s, i) => (
                <td key={i} className="text-center">
                  <ScoreMark score={s} par={r.card.pars[i]} />
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-sm" role="status">
        {status}
      </p>
      {err && (
        <p role="alert" className="text-sm">
          {err.text}{" "}
          {err.needsKey && (
            <Link href="/account" className="underline underline-offset-4">
              Your player key
            </Link>
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {checked && !r.posted && (
          <Button onClick={post} disabled={busy !== null}>
            {busy === "post" && <Spinner />}
            Post to the board
          </Button>
        )}
        {(!c || "error" in c) && (
          <Button variant="secondary" onClick={check} disabled={busy !== null}>
            {busy === "check" && <Spinner />}
            {c ? "Check again" : "Check it"}
          </Button>
        )}
        <Button variant="ghost" onClick={remove} disabled={busy !== null}>
          Delete
        </Button>
      </div>
      {checked && !r.posted && (
        <p className="text-xs text-muted-foreground">
          Posting sends this round&rsquo;s swings to the server and shows your score under your player name. The swings are deleted a
          week after the board closes.
        </p>
      )}
    </li>
  )
}
