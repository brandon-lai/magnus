"use client"

import * as React from "react"
import Link from "next/link"
import { loadSim, fieldFor } from "@/lib/sim/browser"
import type { Sim } from "@/lib/sim/wasm"
import * as E from "@/lib/career/engine"
import { deleteSave, listSaves, loadSave, putSave, writeSave, type Save } from "@/lib/career/store"
import { backUp, deleteBackup, fetchBackup, getKey, listBackups, type Backup } from "@/lib/account/client"
import { Button, buttonVariants } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Switch } from "@/components/ui/switch"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

const COUNTRIES = ["United States", "England", "Scotland", "Ireland", "Australia", "Japan", "Korea", "Sweden", "Spain", "Canada", "Argentina", "Germany", "Denmark"]
const MODES: { id: E.Mode; name: string }[] = [
  { id: "all", name: "Play every hole" },
  { id: "pressure", name: "Pressure holes" },
  { id: "sim", name: "Sim the event" },
]

const rounds = (n: number) => `${n} ${n === 1 ? "round" : "rounds"}`
const TRAVEL: Record<E.Travel, string> = { home: "Near home.", region: "A drive away.", national: "A flight away.", abroad: "Abroad." }

const nameOf = (c: E.Career, field: E.Golfer[], id: number) => (id === E.ME ? c.name : field[id] ? `${field[id].first} ${field[id].last}` : `Golfer ${id}`)
const place = (pos: number, tied: boolean) => `${tied ? "T" : ""}${pos}`
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

function setUrl(id: string | null) {
  const u = new URL(window.location.href)
  if (id) u.searchParams.set("id", id)
  else u.searchParams.delete("id")
  window.history.replaceState(null, "", u)
}

export function CareerApp() {
  const [saves, setSaves] = React.useState<Save[] | null>(null)
  const [active, setActive] = React.useState<Save | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  const refresh = React.useCallback(async () => {
    try {
      setSaves(await listSaves())
      const id = new URLSearchParams(window.location.search).get("id")
      if (id) setActive((await loadSave(id)) ?? null)
    } catch (e) {
      setError(msg(e))
      setSaves([])
    }
  }, [])
  React.useEffect(() => {
    // IndexedDB only exists in the browser, so saves load after the first paint.
    const id = requestAnimationFrame(() => void refresh())
    return () => cancelAnimationFrame(id)
  }, [refresh])

  if (active) {
    return (
      <Hub
        key={active.id}
        initial={active}
        onLeave={() => {
          setUrl(null)
          setActive(null)
          void refresh()
        }}
      />
    )
  }
  return (
    <main id="main" className="mx-auto grid w-full grid-cols-[minmax(0,1fr)] max-w-3xl gap-6 p-4 sm:p-8">
      <header className="grid gap-2">
        <Link href="/" className="w-fit text-sm text-muted-foreground underline-offset-4 hover:underline">
          Magnus
        </Link>
        <h1 className="wide text-4xl font-bold">Career</h1>
        <p className="text-muted-foreground">
          Seventeen, a handicap index, a used bag and no ranking. Pick your events week by week and earn your way out of the amateur game.
        </p>
      </header>
      {error && (
        <p role="alert" className="plate p-4 text-sm">
          {error}
        </p>
      )}
      {saves === null ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> Reading your saves
        </p>
      ) : (
        <>
          {saves.length > 0 && (
            <section aria-labelledby="saves-title" className="plate grid gap-3 p-4">
              <h2 id="saves-title" className="semiwide text-lg font-semibold">
                Your careers
              </h2>
              <ul className="grid gap-3">
                {saves.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-medium">{s.career.name}</p>
                      <p className="nums text-sm text-muted-foreground">
                        Season {s.career.season}, week {s.career.week}, index {E.fmtIndex(s.career.handicap)}
                      </p>
                      {s.career.exit && <p className="text-sm text-muted-foreground">{s.career.exit.name}</p>}
                    </div>
                    <div className="flex gap-2">
                      <Button
                        onClick={() => {
                          setUrl(s.id)
                          setActive(s)
                        }}
                      >
                        Continue
                      </Button>
                      <Button
                        variant="outline"
                        aria-label={`Delete ${s.career.name}’s career`}
                        onClick={async () => {
                          if (!window.confirm(`Delete ${s.career.name}’s career? This can’t be undone.`)) return
                          await deleteSave(s.id)
                          void refresh()
                        }}
                      >
                        Delete
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <NewCareer
            onCreate={async (c) => {
              await writeSave(c)
              setUrl(c.id)
              setActive({ id: c.id, career: c, played: {}, updated: Date.now() })
            }}
          />
          <Backups saves={saves} onRestored={refresh} />
        </>
      )}
    </main>
  )
}

const stamp = (ms: number) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(ms)

/** Career backups under your player key: back up from this browser, restore to it. */
function Backups({ saves, onRestored }: { saves: Save[]; onRestored: () => Promise<void> }) {
  const [key, setKey] = React.useState<string | null | undefined>(undefined)
  const [backups, setBackups] = React.useState<Backup[] | null>(null)
  const [note, setNote] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState<string | null>(null)

  const load = React.useCallback(async (k: string) => {
    const a = await listBackups(k)
    if (a.ok) setBackups(a.body.saves)
    else setNote(a.error)
  }, [])
  React.useEffect(() => {
    const id = requestAnimationFrame(() => {
      const k = getKey()
      setKey(k)
      if (k) void load(k)
    })
    return () => cancelAnimationFrame(id)
  }, [load])

  if (key === undefined) return null
  const ids = [...new Set([...saves.map((s) => s.id), ...(backups ?? []).map((b) => b.id)])]
  const run = async (id: string, work: () => Promise<string | null>) => {
    setBusy(id)
    setNote(null)
    try {
      setNote(await work())
    } catch (e) {
      setNote(msg(e))
    }
    setBusy(null)
  }

  return (
    <section aria-labelledby="backups-title" className="grid gap-3">
      <h2 id="backups-title" className="semiwide text-lg font-semibold">
        Backups
      </h2>
      {!key ? (
        <p className="text-sm text-muted-foreground">
          Careers are saved in this browser only. A{" "}
          <Link href="/account" className="underline underline-offset-4">
            player key
          </Link>{" "}
          backs them up to the server, so you can carry on on another device.
        </p>
      ) : (
        <>
          {backups === null && !note && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner /> Asking the server
            </p>
          )}
          {backups !== null && ids.length === 0 && <p className="text-sm text-muted-foreground">No careers here or on the server yet.</p>}
          {backups !== null && ids.length > 0 && (
            <ul className="grid gap-3">
              {ids.map((id) => {
                const local = saves.find((s) => s.id === id)
                const remote = backups.find((b) => b.id === id)
                const name = local?.career.name ?? remote?.name ?? "A career"
                const current = !!local && !!remote && Date.parse(remote.updated) >= local.updated
                return (
                  <li key={id} className="plate flex flex-wrap items-center justify-between gap-3 p-4">
                    <div>
                      <p className="font-medium">{name}</p>
                      <p className="nums text-sm text-muted-foreground">
                        {local ? `Here: season ${local.career.season}, week ${local.career.week}` : "Not in this browser"}
                      </p>
                      <p className="nums text-sm text-muted-foreground">
                        {remote ? `Backed up ${stamp(Date.parse(remote.updated))}` : "Not backed up"}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {local && !current && (
                        <Button
                          variant="secondary"
                          disabled={busy !== null}
                          onClick={() =>
                            run(id, async () => {
                              const a = await backUp(key, local)
                              if (!a.ok) return a.error
                              await load(key)
                              return `Backed up ${name}.`
                            })
                          }
                        >
                          {busy === id && <Spinner data-icon="inline-start" />}
                          Back up
                        </Button>
                      )}
                      {remote && !current && (
                        <Button
                          variant="secondary"
                          disabled={busy !== null}
                          onClick={() =>
                            run(id, async () => {
                              if (local && !window.confirm(`Replace ${name}’s career in this browser with the backup from ${stamp(Date.parse(remote.updated))}?`)) return null
                              const a = await fetchBackup(key, id)
                              if (!a.ok) return a.error
                              await putSave(a.body.save)
                              await onRestored()
                              return `Restored ${name} to this browser.`
                            })
                          }
                        >
                          Restore here
                        </Button>
                      )}
                      {remote && (
                        <Button
                          variant="outline"
                          aria-label={`Delete ${name}’s backup`}
                          disabled={busy !== null}
                          onClick={() =>
                            run(id, async () => {
                              if (!window.confirm(`Delete ${name}’s backup from the server? The career in this browser stays.`)) return null
                              const a = await deleteBackup(key, id)
                              if (!a.ok) return a.error
                              await load(key)
                              return `Deleted ${name}’s backup.`
                            })
                          }
                        >
                          Delete backup
                        </Button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          <p role="status" className="text-sm">
            {note}
          </p>
        </>
      )}
    </section>
  )
}

function NewCareer({ onCreate }: { onCreate: (c: E.Career) => Promise<void> }) {
  const [name, setName] = React.useState("")
  const [country, setCountry] = React.useState("United States")
  const [ruleset, setRuleset] = React.useState<E.RulesetId>("2028")
  const [err, setErr] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  return (
    <form
      aria-labelledby="new-title"
      className="plate grid gap-4 p-4"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault()
        const n = name.trim()
        if (n.length < 2) {
          setErr("Give your golfer a name of at least two letters.")
          document.getElementById("golfer-name")?.focus()
          return
        }
        setBusy(true)
        try {
          await onCreate(E.newCareer({ name: n, country, ruleset }))
        } catch (x) {
          setErr(msg(x))
          setBusy(false)
        }
      }}
    >
      <h2 id="new-title" className="semiwide text-lg font-semibold">
        New career
      </h2>
      <Field data-invalid={!!err || undefined}>
        <FieldLabel htmlFor="golfer-name">Your golfer&rsquo;s name</FieldLabel>
        <Input
          id="golfer-name"
          name="golfer-name"
          autoComplete="off"
          value={name}
          aria-invalid={!!err || undefined}
          aria-describedby={err ? "golfer-name-error" : undefined}
          onChange={(e) => {
            setName(e.target.value)
            setErr(null)
          }}
        />
        {err && (
          <p id="golfer-name-error" className="text-sm text-destructive">
            {err}
          </p>
        )}
      </Field>
      <Field>
        <FieldLabel htmlFor="golfer-country">Country</FieldLabel>
        <Select value={country} onValueChange={(v) => setCountry(String(v))}>
          <SelectTrigger id="golfer-country" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {COUNTRIES.map((x) => (
              <SelectItem key={x} value={x}>
                {x}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription>Team selection and national events follow your country.</FieldDescription>
      </Field>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Rules</legend>
        <RadioGroup value={ruleset} onValueChange={(v) => setRuleset(v as E.RulesetId)}>
          {(Object.keys(E.RULESETS) as E.RulesetId[]).map((id) => (
            <label key={id} className="flex cursor-pointer items-start gap-3 py-1">
              <RadioGroupItem value={id} className="mt-1" />
              <span>
                <span className="font-medium">{E.RULESETS[id].label}</span>
                <span className="block text-sm text-muted-foreground">{E.RULESETS[id].about}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
      </fieldset>
      <div>
        <Button type="submit" size="lg" disabled={busy}>
          {busy && <Spinner data-icon="inline-start" />}
          Start the career
        </Button>
      </div>
    </form>
  )
}

/** What this week still needs from your hands, if anything. */
function owed(c: E.Career, played: E.Played) {
  const mine = c.entries.find((x) => Number(x.key.split("@")[1]) === c.week)
  if (!mine || mine.mode === "sim") return null
  const slot = E.calendar(c).find((s) => s.key === mine.key)
  if (!slot) return null
  const n = E.specOf(slot.event).rounds
  const have = (played[mine.key] ?? []).filter((x) => x != null).length
  return have < n ? { slot, mode: mine.mode, round: have + 1, rounds: n } : null
}

function Hub({ initial, onLeave }: { initial: Save; onLeave: () => void }) {
  const [save, setSave] = React.useState(initial)
  const [sim, setSim] = React.useState<Sim | null>(null)
  const [err, setErr] = React.useState<string | null>(null)
  const [status, setStatus] = React.useState("")
  const [board, setBoard] = React.useState<E.Result | null>(null)
  const c = save.career
  const field = React.useMemo(() => (sim ? fieldFor(sim, c.seed, c.country) : null), [sim, c.seed, c.country])

  React.useEffect(() => {
    let live = true
    loadSim()
      .then((s) => live && setSim(s))
      .catch((e) => live && setErr(msg(e)))
    return () => {
      live = false
    }
  }, [])

  const commit = React.useCallback(
    async (career: E.Career, played: E.Played = save.played) => {
      setSave({ ...save, career, played, updated: Date.now() })
      try {
        await writeSave(career, played)
      } catch (e) {
        setErr(`Couldn’t save: ${msg(e)}`)
      }
    },
    [save],
  )

  const act = (f: (c: E.Career) => E.Career) => {
    try {
      void commit(f(c))
    } catch (e) {
      setStatus(msg(e))
    }
  }

  const need = owed(c, save.played)
  // With nothing entered from this week on, a skip has no event to stop at and plays out the
  // season, so the button says that instead.
  const entryAhead = c.entries.some((x) => Number(x.key.split("@")[1]) >= c.week)

  const step = async (toNextEntry: boolean) => {
    if (!sim || !field) return
    let cur = c
    let played = save.played
    let weeks = 0
    try {
      for (;;) {
        const out = E.advance(cur, sim, field, played)
        if (out.needsPlay) break
        const r = out.career.results.at(-1)
        // A finished event ends the skip too, so every board is seen and the weeks after it are
        // still yours to plan.
        const finished = !!r && r.season === cur.season && r.week === cur.week && r !== cur.results.at(-1)
        if (finished) {
          setBoard(r)
          played = {}
        }
        cur = out.career
        weeks++
        if (finished || !toNextEntry || cur.exit || cur.pending || cur.season !== c.season || weeks > 52) break
        if (cur.entries.some((x) => Number(x.key.split("@")[1]) === cur.week)) break
      }
    } catch (e) {
      setStatus(msg(e))
    }
    await commit(cur, played)
    if (weeks) setStatus(`Played out ${weeks} week${weeks === 1 ? "" : "s"}. Now season ${cur.season}, week ${cur.week}.`)
  }

  const rank = E.myRank(c)
  const r = E.RULESETS[c.ruleset]

  if (c.exit) return <Ending c={c} field={field} onLeave={onLeave} />

  return (
    <main id="main" className="mx-auto grid w-full grid-cols-[minmax(0,1fr)] max-w-5xl gap-4 p-4 sm:p-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-1">
          <button type="button" onClick={onLeave} className="hit-44 w-fit text-left text-sm text-muted-foreground underline-offset-4 hover:underline">
            All careers
          </button>
          <h1 className="wide text-3xl font-bold">{c.name}</h1>
          <p className="nums text-sm text-muted-foreground">
            Age {c.age}, {c.country}. Season {c.season}, week {c.week} of {r.season.weeks}, {r.label}.
          </p>
        </div>
        <dl className="nums grid grid-flow-col grid-rows-2 gap-x-6 gap-y-1 text-right">
          <dt className="text-xs text-muted-foreground">Index</dt>
          <dd className="semiwide text-xl font-semibold">{E.fmtIndex(c.handicap)}</dd>
          <dt className="text-xs text-muted-foreground">Ranking</dt>
          <dd className="semiwide text-xl font-semibold">{rank ?? "None"}</dd>
          <dt className="text-xs text-muted-foreground">Money</dt>
          <dd className="semiwide text-xl font-semibold">{E.money(c.money)}</dd>
          <dt className="text-xs text-muted-foreground">Fatigue</dt>
          <dd className="semiwide text-xl font-semibold">{Math.round(c.fatigue * 100)}%</dd>
        </dl>
      </header>

      {err && (
        <p role="alert" className="plate p-4 text-sm">
          {err}
        </p>
      )}
      <p role="status" className="min-h-5 text-sm text-muted-foreground">
        {status}
      </p>

      {c.pending === "path" && !board ? (
        <Offer onChoose={(path) => act((x) => E.choosePath(x, path))} />
      ) : need ? (
        <section aria-labelledby="owed-title" className="plate-raised grid gap-3 p-4">
          <h2 id="owed-title" className="semiwide text-lg font-semibold">
            {E.title(need.slot.event, c, need.slot.week)}: round {need.round} of {need.rounds}
          </h2>
          <p className="text-sm text-muted-foreground">
            At {E.COURSE_NAME[E.venue(need.slot)]}, from the {E.eventTee(need.slot)} tees.{" "}
            {need.mode === "pressure" ? "Holes 16, 17 and 18 are yours. The rest of the round comes from your form." : "Every hole is yours. Your score is your round."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Link
              className={buttonVariants({ size: "lg" })}
              href={`/play?career=${encodeURIComponent(c.id)}&event=${encodeURIComponent(need.slot.key)}&round=${need.round}`}
            >
              Play round {need.round}
            </Link>
            <Button variant="outline" size="lg" onClick={() => act((x) => E.setMode(x, need.slot.key, "sim"))}>
              Sim the rest
            </Button>
          </div>
        </section>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="lg" disabled={!sim} onClick={() => void step(false)}>
            {!sim && <Spinner data-icon="inline-start" />}
            Play out week {c.week}
          </Button>
          <Button size="lg" variant="secondary" disabled={!sim} onClick={() => void step(true)}>
            {entryAhead ? "Skip to your next event" : "Play out the season"}
          </Button>
        </div>
      )}

      <Tabs defaultValue="schedule" className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <TabsList aria-label="Career">
          <TabsTrigger value="schedule">Schedule</TabsTrigger>
          <TabsTrigger value="results">Results</TabsTrigger>
          <TabsTrigger value="ranking">Ranking</TabsTrigger>
          <TabsTrigger value="team">Team</TabsTrigger>
          <TabsTrigger value="news">News</TabsTrigger>
        </TabsList>
        <TabsContent value="schedule">
          <Schedule c={c} onChange={(x) => void commit(x)} onError={setStatus} />
        </TabsContent>
        <TabsContent value="results">
          <Results c={c} onOpen={setBoard} />
        </TabsContent>
        <TabsContent value="ranking">
          {field ? (
            <Ranking c={c} field={field} />
          ) : (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner /> Loading the field
            </p>
          )}
        </TabsContent>
        <TabsContent value="team">
          <Team c={c} act={act} />
        </TabsContent>
        <TabsContent value="news">
          <ol className="plate grid gap-2 p-4" aria-label="News, newest first">
            {[...c.news]
              .reverse()
              .slice(0, 30)
              .map((n, i) => (
                <li key={i} className="grid gap-x-3 text-sm sm:grid-cols-[9rem_1fr]">
                  <span className="nums text-muted-foreground">
                    Season {n.season}, week {n.week}
                  </span>
                  <span>{n.text}</span>
                </li>
              ))}
          </ol>
        </TabsContent>
      </Tabs>

      <Dialog open={!!board} onOpenChange={(o) => !o && setBoard(null)}>
        <DialogContent className="sm:max-w-lg">
          {board && (
            <>
              <DialogHeader>
                <DialogTitle>{board.name}</DialogTitle>
                <DialogDescription>
                  Season {board.season}, week {board.week}. You finished {board.made_cut ? place(board.pos, board.tied) : "outside the cut"} of {board.field}, {E.toPar(board.to_par)}.
                </DialogDescription>
              </DialogHeader>
              {/* The board opens at the top, so the winner shows. The column header stays put while it
                  scrolls, and your own row is held at the bottom edge until you reach it. Sticky
                  needs this div to be the scroller, so the table's own wrapper doesn't clip. */}
              <div className="max-h-[60dvh] overflow-y-auto overscroll-contain [&>[data-slot=table-container]]:overflow-visible">
                <Table>
                  <TableCaption className="sr-only">Leaderboard</TableCaption>
                  <TableHeader className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-popover [&_th]:shadow-[inset_0_-1px_0_var(--border)] [&_tr]:border-b-0">
                    <TableRow>
                      <TableHead className="w-14">Pos</TableHead>
                      <TableHead>Player</TableHead>
                      <TableHead className="text-right">To par</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {board.board.map((l) => (
                      <TableRow
                        key={l.id}
                        data-state={l.id === E.ME ? "selected" : undefined}
                        className={cn(l.id === E.ME && "font-semibold [&>td]:sticky [&>td]:bottom-0 [&>td]:bg-secondary [&>td]:shadow-[inset_0_1px_0_var(--border)]")}
                      >
                        <TableCell className="nums">{l.made_cut ? place(l.pos, l.tied) : "MC"}</TableCell>
                        <TableCell>{field ? nameOf(c, field, l.id) : l.id === E.ME ? c.name : "…"}</TableCell>
                        <TableCell className="nums text-right">{E.toPar(l.to_par)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <DialogFooter>
                <Button onClick={() => setBoard(null)}>Done</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

    </main>
  )
}

/**
 * The season's-end choice, in the page rather than a dialog, so the season's results, ranking
 * and news stay open to read before you decide. It waits until the last event's board is
 * closed. Focus goes to its heading, not a choice, so no stray Enter decides a career.
 */
function Offer({ onChoose }: { onChoose: (path: "college" | "independent") => void }) {
  const title = React.useRef<HTMLHeadingElement>(null)
  React.useEffect(() => title.current?.focus(), [])
  return (
    <section aria-labelledby="offer-title" className="plate-raised grid gap-3 p-4">
      <h2 id="offer-title" ref={title} tabIndex={-1} className="semiwide w-fit text-lg font-semibold">
        Next season
      </h2>
      <p className="text-sm text-muted-foreground">A college team has offered you a place. Take it, or play the amateur circuit on your own. Your season stays in the tabs below while you decide.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="lg" onClick={() => onChoose("college")}>
          Go to college
        </Button>
        <Button size="lg" variant="outline" onClick={() => onChoose("independent")}>
          Play independent
        </Button>
      </div>
    </section>
  )
}

function Schedule({ c, onChange, onError }: { c: E.Career; onChange: (c: E.Career) => void; onError: (m: string) => void }) {
  const slots = E.calendar(c).filter((s) => s.week >= c.week)
  const entered = new Map(c.entries.map((x) => [x.key, x.mode]))
  const run = (f: () => E.Career) => {
    try {
      onChange(f())
    } catch (e) {
      onError(msg(e))
    }
  }
  return (
    <div className="plate overflow-x-auto p-2">
      <Table>
        <TableCaption>The rest of season {c.season}. A closed event says why.</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead className="w-14">Week</TableHead>
            <TableHead>Event</TableHead>
            <TableHead className="text-right">Cost</TableHead>
            <TableHead>Entry</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {slots.map((s) => {
            const mode = entered.get(s.key)
            const chk = E.entryCheck(c, s)
            const name = E.title(s.event, c, s.week)
            return (
              <TableRow key={s.key} data-state={mode ? "selected" : undefined}>
                <TableCell className="nums align-top">{s.week}</TableCell>
                <TableCell className="align-top whitespace-normal">
                  <p className="font-medium">{name}</p>
                  <p className="text-xs text-muted-foreground">
                    {rounds(E.specOf(s.event).rounds)}
                    {s.event.match_play_after ? " of stroke play, then match play," : ""} at {E.COURSE_NAME[E.venue(s)]}, with a field
                    of {s.event.field}. {TRAVEL[s.event.travel]}
                    {s.event.team ? " A team event." : ""}
                  </p>
                  {!mode && !chk.ok && <p className="text-xs text-muted-foreground">{chk.reasons.join(" ")}</p>}
                </TableCell>
                <TableCell className="nums text-right align-top">{E.money(chk.cost)}</TableCell>
                <TableCell className="align-top">
                  {mode ? (
                    <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                      <Select value={mode} onValueChange={(v) => run(() => E.setMode(c, s.key, v as E.Mode))}>
                        <SelectTrigger size="sm" aria-label={`How you play the ${name}`}>
                          <SelectValue>{MODES.find((m) => m.id === mode)?.name}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {MODES.map((m) => (
                            <SelectItem key={m.id} value={m.id}>
                              {m.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button size="sm" variant="ghost" aria-label={`Withdraw from the ${name}`} onClick={() => run(() => E.withdraw(c, s.key))}>
                        Withdraw
                      </Button>
                    </div>
                  ) : chk.ok ? (
                    <Button size="sm" variant="secondary" aria-label={`Enter the ${name}`} onClick={() => run(() => E.enter(c, s.key, "pressure"))}>
                      {chk.via === "qualifier" ? "Enter qualifying" : "Enter"}
                    </Button>
                  ) : (
                    <Badge variant="outline">Closed</Badge>
                  )}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

function Results({ c, onOpen }: { c: E.Career; onOpen: (r: E.Result) => void }) {
  if (!c.results.length) return <p className="plate p-4 text-sm text-muted-foreground">No results yet. Enter an event on the schedule and play out its week.</p>
  return (
    <div className="plate overflow-x-auto p-2">
      <Table>
        <TableCaption>Every event you&rsquo;ve played, newest first.</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>When</TableHead>
            <TableHead>Event</TableHead>
            <TableHead>Finish</TableHead>
            <TableHead className="text-right">To par</TableHead>
            <TableHead className="text-right">Points</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...c.results].reverse().map((r, i) => (
            <TableRow key={i}>
              <TableCell className="nums">
                Season {r.season}, week {r.week}
              </TableCell>
              <TableCell>
                <Button variant="link" className="h-auto p-0" onClick={() => onOpen(r)}>
                  {r.name}
                </Button>
                <span className="block text-xs text-muted-foreground">{MODES.find((m) => m.id === r.mode)?.name}</span>
              </TableCell>
              <TableCell className="nums">
                {r.made_cut ? place(r.pos, r.tied) : "MC"} of {r.field}
              </TableCell>
              <TableCell className="nums text-right">{E.toPar(r.to_par)}</TableCell>
              <TableCell className="nums text-right">{r.points.toFixed(1)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

function Ranking({ c, field }: { c: E.Career; field: E.Golfer[] }) {
  const list = E.ranking(c)
  const mine = list.findIndex((x) => x.id === E.ME)
  const shown = list.map((x, i) => ({ ...x, n: i + 1 })).filter((x) => x.n <= 25 || (mine >= 25 && Math.abs(x.n - 1 - mine) <= 2))
  const rv = E.rivals(c, field)
  return (
    <div className="grid gap-4 md:grid-cols-[2fr_1fr]">
      <div className="plate overflow-x-auto p-2">
        <Table>
          <TableCaption>{E.RULESETS[c.ruleset].ranking.about}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead className="w-14">Rank</TableHead>
              <TableHead>Player</TableHead>
              <TableHead>Country</TableHead>
              <TableHead className="text-right">Points</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((x) => (
              <TableRow key={x.id} data-state={x.id === E.ME ? "selected" : undefined} className={cn(x.id === E.ME && "font-semibold")}>
                <TableCell className="nums">{x.n}</TableCell>
                <TableCell>{nameOf(c, field, x.id)}</TableCell>
                <TableCell>{x.id === E.ME ? c.country : field[x.id]?.country}</TableCell>
                <TableCell className="nums text-right">{x.points.toFixed(1)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {!list.length && <p className="p-2 text-sm text-muted-foreground">No ranking events have been played yet.</p>}
      </div>
      <section aria-labelledby="rivals-title" className="plate grid content-start gap-2 p-4">
        <h2 id="rivals-title" className="semiwide font-semibold">
          Rivals
        </h2>
        {rv.length ? (
          <ul className="grid gap-1 text-sm">
            {rv.map(({ g, k }) => (
              <li key={g.id} className="flex justify-between gap-2">
                <span>
                  {g.first} {g.last}
                </span>
                <span className="nums text-muted-foreground">met {k} times</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            {c.results.length
              ? "Rivals are the golfers you keep finishing near. None has finished within five places of you twice yet."
              : "Rivals are the golfers you keep finishing near. Play a few events."}
          </p>
        )}
        <p className="text-xs text-muted-foreground">Every golfer here is generated. None is a real player.</p>
      </section>
    </div>
  )
}

function Team({ c, act }: { c: E.Career; act: (f: (c: E.Career) => E.Career) => void }) {
  const who = (["caddie", "coach", "trainer"] as const).map((id) => ({ id, name: E.TEAM[id].label, about: `${E.TEAM[id].gives} ${E.TEAM[id].cost}.` }))
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section aria-labelledby="team-title" className="plate grid content-start gap-3 p-4">
        <h2 id="team-title" className="semiwide font-semibold">
          Team
        </h2>
        {who.map((w) => (
          <div key={w.id} className="flex items-start justify-between gap-3">
            <label htmlFor={`hire-${w.id}`} className="grid gap-0.5">
              <span className="font-medium">{w.name}</span>
              <span className="text-sm text-muted-foreground">{w.about}</span>
            </label>
            <Switch id={`hire-${w.id}`} checked={c.team[w.id]} onCheckedChange={(on) => act((x) => E.hire(x, w.id, on))} />
          </div>
        ))}
        <div className="flex items-start justify-between gap-3">
          <label htmlFor="plan-work" className="grid gap-0.5">
            <span className="font-medium">Work on weeks off</span>
            <span className="text-sm text-muted-foreground">Earn {E.money(E.WORK_PAY)} in a week with no event, and recover less.</span>
          </label>
          <Switch id="plan-work" checked={c.plan === "work"} onCheckedChange={(on) => act((x) => E.setPlan(x, on ? "work" : "rest"))} />
        </div>
      </section>
      <section aria-labelledby="body-title" className="plate grid content-start gap-3 p-4">
        <h2 id="body-title" className="semiwide font-semibold">
          Your game
        </h2>
        <dl className="nums grid grid-cols-2 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Driver speed</dt>
          <dd className="text-right">{c.driverMph.toFixed(1)} mph</dd>
          <dt className="text-muted-foreground">Composure</dt>
          <dd className="text-right">{Math.round(c.composure * 100)}</dd>
          <dt className="text-muted-foreground">Clubs</dt>
          <dd className="text-right">{c.fitted ? "Fitted" : "Used bag"}</dd>
          <dt className="text-muted-foreground">Path</dt>
          <dd className="text-right capitalize">{c.path}</dd>
        </dl>
        <p className="text-xs text-muted-foreground">These change what your swing can reach, never what it does. Your hands are the skill.</p>
        {!c.fitted && (
          <Button variant="secondary" onClick={() => act(E.buyFitting)}>
            Get fitted for {E.money(E.FITTING_COST)}
          </Button>
        )}
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          <Button variant="outline" onClick={() => window.confirm("Turn pro and go to Card School? This ends your amateur career.") && act(E.turnPro)}>
            Turn pro
          </Button>
          {c.age >= 25 && (
            <Button variant="outline" onClick={() => window.confirm("Stay amateur for good? This ends the career here.") && act(E.stayAmateur)}>
              Stay amateur
            </Button>
          )}
        </div>
      </section>
    </div>
  )
}

function Ending({ c, field, onLeave }: { c: E.Career; field: E.Golfer[] | null; onLeave: () => void }) {
  const exit = c.exit!
  const best = [...c.results].sort((a, b) => a.pos - b.pos)[0]
  const rv = field ? E.rivals(c, field, 3) : []
  return (
    <main id="main" className="mx-auto grid w-full grid-cols-[minmax(0,1fr)] max-w-2xl gap-6 p-4 sm:p-8">
      <section aria-labelledby="end-title" className="plate-raised enter grid gap-4 p-6">
        <h1 id="end-title" className="wide text-3xl font-bold">
          {exit.name}
        </h1>
        <p>{exit.detail}</p>
        <p className="text-sm text-muted-foreground">
          {c.name}, at {c.age}, in week {exit.week} of season {exit.season}.
        </p>
        <dl className="nums grid grid-cols-2 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Final index</dt>
          <dd className="text-right">{E.fmtIndex(c.handicap)}</dd>
          <dt className="text-muted-foreground">Events</dt>
          <dd className="text-right">{c.results.length}</dd>
          <dt className="text-muted-foreground">Wins</dt>
          <dd className="text-right">{c.results.filter((x) => x.pos === 1).length}</dd>
          {best && (
            <>
              <dt className="text-muted-foreground">Best finish</dt>
              <dd className="text-right">
                {place(best.pos, best.tied)}, {best.name}
              </dd>
            </>
          )}
        </dl>
        {c.honours.length > 0 && (
          <ul className="list-disc pl-5 text-sm">
            {c.honours.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        )}
        {rv.length > 0 && <p className="text-sm text-muted-foreground">Rivals: {rv.map(({ g }) => `${g.first} ${g.last}`).join(", ")}.</p>}
        <p className="text-sm text-muted-foreground">The pro game comes in a later phase. Your status is saved with this career.</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={onLeave}>All careers</Button>
          <Link href="/" className={buttonVariants({ variant: "secondary" })}>
            Home
          </Link>
        </div>
      </section>
    </main>
  )
}
