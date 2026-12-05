"use client"

import * as React from "react"
import Link from "next/link"
import { deleteAccount, fetchMe, forgetKey, getKey, KEY_PATTERN, makeAccount, renameAccount, setKey, type Me } from "@/lib/account/client"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"

const UNKNOWN_KEY = "The server doesn’t know this key. It may have been deleted, or it was made on another copy of Magnus."
const NAME_HINT = "Up to 32 letters, numbers, spaces, apostrophes, dots and hyphens. Real professionals’ names are refused."
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function AccountApp() {
  // undefined until the browser's storage has been read; null when there's no key here.
  const [key, setKeyState] = React.useState<string | null | undefined>(undefined)
  const [fresh, setFresh] = React.useState<string | null>(null)
  const [gone, setGone] = React.useState<string | null>(null)

  React.useEffect(() => {
    const id = requestAnimationFrame(() => setKeyState(getKey()))
    return () => cancelAnimationFrame(id)
  }, [])

  const adopt = (k: string, isNew: boolean) => {
    try {
      setKey(k)
    } catch {
      // Storage refused (private mode or a full disk): the key still works for this visit.
    }
    if (isNew) setFresh(k)
    setGone(null)
    setKeyState(k)
  }
  const drop = (note: string | null) => {
    try {
      forgetKey()
    } catch {
      // Nothing to forget if storage is off.
    }
    setFresh(null)
    setGone(note)
    setKeyState(null)
  }

  return (
    <main id="main" className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-6 p-4 sm:p-8">
      <header className="grid gap-2">
        <Link href="/" className="w-fit text-sm text-muted-foreground underline-offset-4 hover:underline">
          Magnus
        </Link>
        <h1 className="wide text-4xl font-bold">Player key</h1>
        <p className="text-muted-foreground">
          Magnus has no email sign-in. A player key is the account: it puts your weekly rounds on the board under a name, and backs up your
          careers. Anyone holding the key can post as you, and nobody can recover a lost one, so keep it somewhere safe.
        </p>
      </header>
      {gone && (
        <p role="status" className="plate p-4 text-sm">
          {gone}
        </p>
      )}
      {key === undefined ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> Reading this browser&rsquo;s key
        </p>
      ) : key ? (
        <Signed key={key} playerKey={key} fresh={fresh === key} onDrop={drop} />
      ) : (
        <>
          <MakeKey onMade={(k) => adopt(k, true)} />
          <UseKey onUse={(k) => adopt(k, false)} />
        </>
      )}
      <p className="text-sm text-muted-foreground">
        <Link href="/privacy" className="underline underline-offset-4">
          What Magnus keeps, and where
        </Link>
      </p>
    </main>
  )
}

function MakeKey({ onMade }: { onMade: (key: string) => void }) {
  const [name, setName] = React.useState("")
  const [err, setErr] = React.useState<{ text: string; field: boolean } | null>(null)
  const [busy, setBusy] = React.useState(false)
  return (
    <form
      aria-labelledby="make-title"
      className="plate grid gap-4 p-4"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault()
        if (!name.trim()) {
          setErr({ text: "Give the name you want on the weekly board.", field: true })
          document.getElementById("board-name")?.focus()
          return
        }
        setBusy(true)
        const a = await makeAccount(name)
        setBusy(false)
        if (a.ok) return onMade(a.body.key)
        setErr({ text: a.error, field: a.status === 400 })
        if (a.status === 400) document.getElementById("board-name")?.focus()
      }}
    >
      <h2 id="make-title" className="semiwide text-lg font-semibold">
        Make a key
      </h2>
      <Field data-invalid={err?.field || undefined}>
        <FieldLabel htmlFor="board-name">Name on the weekly board</FieldLabel>
        <Input
          id="board-name"
          name="nickname"
          autoComplete="nickname"
          maxLength={64}
          value={name}
          aria-invalid={err?.field || undefined}
          aria-describedby={err?.field ? "board-name-error board-name-hint" : "board-name-hint"}
          onChange={(e) => {
            setName(e.target.value)
            setErr(null)
          }}
        />
        {err?.field && (
          <p id="board-name-error" className="text-sm text-destructive">
            {err.text}
          </p>
        )}
        <FieldDescription id="board-name-hint">{NAME_HINT}</FieldDescription>
      </Field>
      {err && !err.field && (
        <p role="alert" className="text-sm">
          {err.text}
        </p>
      )}
      <div>
        <Button type="submit" disabled={busy}>
          {busy && <Spinner data-icon="inline-start" />}
          Make my key
        </Button>
      </div>
    </form>
  )
}

function UseKey({ onUse }: { onUse: (key: string) => void }) {
  const [value, setValue] = React.useState("")
  const [err, setErr] = React.useState<{ text: string; field: boolean } | null>(null)
  const [busy, setBusy] = React.useState(false)
  return (
    <form
      aria-labelledby="use-title"
      className="plate grid gap-4 p-4"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault()
        const k = value.trim()
        if (!KEY_PATTERN.test(k)) {
          setErr({ text: "That isn’t a player key. A key starts with mgk_ and is 36 characters long.", field: true })
          document.getElementById("player-key")?.focus()
          return
        }
        setBusy(true)
        const a = await fetchMe(k)
        setBusy(false)
        if (a.ok) return onUse(k)
        setErr({ text: a.status === 401 ? UNKNOWN_KEY : a.error, field: a.status === 401 })
      }}
    >
      <h2 id="use-title" className="semiwide text-lg font-semibold">
        Use a key from another device
      </h2>
      <Field data-invalid={err?.field || undefined}>
        <FieldLabel htmlFor="player-key">Player key</FieldLabel>
        <Input
          id="player-key"
          name="player-key"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={value}
          aria-invalid={err?.field || undefined}
          aria-describedby={err?.field ? "player-key-error" : undefined}
          onChange={(e) => {
            setValue(e.target.value)
            setErr(null)
          }}
        />
        {err?.field && (
          <p id="player-key-error" className="text-sm text-destructive">
            {err.text}
          </p>
        )}
      </Field>
      {err && !err.field && (
        <p role="alert" className="text-sm">
          {err.text}
        </p>
      )}
      <div>
        <Button type="submit" variant="secondary" disabled={busy}>
          {busy && <Spinner data-icon="inline-start" />}
          Use this key
        </Button>
      </div>
    </form>
  )
}

function Signed({ playerKey, fresh, onDrop }: { playerKey: string; fresh: boolean; onDrop: (note: string | null) => void }) {
  const [me, setMe] = React.useState<Me | null>(null)
  const [meErr, setMeErr] = React.useState<string | null>(null)
  const [shown, setShown] = React.useState(fresh)
  const [copied, setCopied] = React.useState<string | null>(null)
  const [confirm, setConfirm] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)
  const [delErr, setDelErr] = React.useState<string | null>(null)

  React.useEffect(() => {
    let live = true
    void fetchMe(playerKey).then((a) => {
      if (!live) return
      if (a.ok) setMe(a.body)
      else setMeErr(a.status === 401 ? UNKNOWN_KEY : a.error)
    })
    return () => {
      live = false
    }
  }, [playerKey])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(playerKey)
      setCopied("Copied.")
    } catch {
      setCopied("This browser didn’t allow copying. Select the key and copy it by hand.")
    }
  }

  return (
    <>
      <section aria-labelledby="key-title" className="plate grid gap-3 p-4">
        <h2 id="key-title" className="semiwide text-lg font-semibold">
          {fresh ? "Your new key" : "The key on this browser"}
        </h2>
        {fresh && (
          <p className="text-sm">
            Copy it somewhere safe now: a password manager is ideal. The server keeps only a fingerprint of it, so if this browser forgets it,
            nobody can give it back.
          </p>
        )}
        {shown ? (
          <p className="nums select-all break-all text-lg font-semibold" translate="no">
            {playerKey}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Hidden. Show it to copy it to another device.</p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {shown ? (
            <Button onClick={copy}>Copy the key</Button>
          ) : (
            <Button variant="secondary" onClick={() => setShown(true)}>
              Show the key
            </Button>
          )}
          <p role="status" className="text-sm text-muted-foreground">
            {copied}
          </p>
        </div>
      </section>

      <section aria-labelledby="who-title" className="plate grid gap-3 p-4">
        <h2 id="who-title" className="semiwide text-lg font-semibold">
          {me ? me.player.name : "On the server"}
        </h2>
        {meErr ? (
          <p className="text-sm">{meErr}</p>
        ) : !me ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner /> Asking the server
          </p>
        ) : (
          <>
            <p className="nums text-sm text-muted-foreground">
              Holds {plural(me.holds.cards, "posted card")}, {plural(me.holds.traces, "kept swing trace")} and{" "}
              {plural(me.holds.saves, "career backup")}.
            </p>
            <Rename playerKey={playerKey} current={me.player.name} onRenamed={(name) => setMe({ ...me, player: { ...me.player, name } })} />
          </>
        )}
      </section>

      <section aria-labelledby="leave-title" className="grid gap-3">
        <h2 id="leave-title" className="semiwide text-lg font-semibold">
          Leave
        </h2>
        <p className="text-sm text-muted-foreground">
          Forgetting the key only removes it from this browser; your name and cards stay on the server, and the key still works anywhere you
          paste it. Deleting removes the name, the cards, their swings and your career backups from the server for good.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              if (!window.confirm("Forget the key on this browser? Make sure you’ve copied it, or it’s gone for good.")) return
              onDrop("This browser no longer holds a player key.")
            }}
          >
            Forget it on this browser
          </Button>
          <Button variant="destructive" onClick={() => setConfirm(true)} disabled={!!meErr && !me}>
            Delete the account
          </Button>
        </div>
      </section>

      <Dialog open={confirm} onOpenChange={(o) => !deleting && setConfirm(o)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete the account?</DialogTitle>
            <DialogDescription>
              This deletes {me ? `${me.player.name}, ` : "your name, "}every card you posted, their swing traces and your career backups from the
              server. Careers and rounds in this browser stay. It can&rsquo;t be undone.
            </DialogDescription>
          </DialogHeader>
          {delErr && (
            <p role="alert" className="text-sm">
              {delErr}
            </p>
          )}
          <DialogFooter>
            <DialogClose render={<Button variant="outline" disabled={deleting} />}>Keep it</DialogClose>
            <Button
              disabled={deleting}
              onClick={async () => {
                setDeleting(true)
                setDelErr(null)
                const a = await deleteAccount(playerKey)
                setDeleting(false)
                if (!a.ok) return setDelErr(a.status === 401 ? UNKNOWN_KEY : a.error)
                const d = a.body.deleted
                setConfirm(false)
                onDrop(
                  `Deleted from the server: ${plural(d.cards, "card")}, ${plural(d.traces, "swing trace")} and ${plural(d.saves, "career backup")}. This browser no longer holds a key.`,
                )
              }}
            >
              {deleting && <Spinner data-icon="inline-start" />}
              Delete everything
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

function Rename({ playerKey, current, onRenamed }: { playerKey: string; current: string; onRenamed: (name: string) => void }) {
  const [name, setName] = React.useState(current)
  const [err, setErr] = React.useState<string | null>(null)
  const [done, setDone] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  return (
    <form
      className="grid gap-3"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        setDone(null)
        const a = await renameAccount(playerKey, name)
        setBusy(false)
        if (!a.ok) {
          setErr(a.status === 401 ? UNKNOWN_KEY : a.error)
          document.getElementById("rename")?.focus()
          return
        }
        onRenamed(a.body.player.name)
        setDone(`Renamed. Cards you’ve posted now show ${a.body.player.name}.`)
      }}
    >
      <Field data-invalid={!!err || undefined}>
        <FieldLabel htmlFor="rename">Name on the weekly board</FieldLabel>
        <Input
          id="rename"
          name="nickname"
          autoComplete="nickname"
          maxLength={64}
          value={name}
          aria-invalid={!!err || undefined}
          aria-describedby={err ? "rename-error rename-hint" : "rename-hint"}
          onChange={(e) => {
            setName(e.target.value)
            setErr(null)
          }}
        />
        {err && (
          <p id="rename-error" className="text-sm text-destructive">
            {err}
          </p>
        )}
        <FieldDescription id="rename-hint">{NAME_HINT}</FieldDescription>
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" disabled={busy}>
          {busy && <Spinner data-icon="inline-start" />}
          Rename
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {done}
        </p>
      </div>
    </form>
  )
}
