"use client"

import * as React from "react"
import { deleteServerTraces, getKey } from "@/lib/account/client"
import { deleteAllRounds, listRounds } from "@/lib/weekly/client"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** The two deletions that don't need their own page: rounds in this browser, traces on the server. */
export function PrivacyActions() {
  const [busy, setBusy] = React.useState<null | "local" | "server">(null)
  const [local, setLocal] = React.useState<string | null>(null)
  const [server, setServer] = React.useState<string | null>(null)

  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <div>
          <Button
            variant="secondary"
            disabled={busy !== null}
            onClick={async () => {
              setBusy("local")
              try {
                const n = (await listRounds()).length
                await deleteAllRounds()
                setLocal(n ? `Deleted ${plural(n, "weekly round")} from this browser.` : "This browser held no weekly rounds.")
              } catch (e) {
                setLocal(e instanceof Error ? e.message : String(e))
              }
              setBusy(null)
            }}
          >
            {busy === "local" && <Spinner data-icon="inline-start" />}
            Delete weekly rounds in this browser
          </Button>
        </div>
        <p role="status" className="text-sm text-muted-foreground">
          {local}
        </p>
      </div>
      <div className="grid gap-2">
        <div>
          <Button
            variant="secondary"
            disabled={busy !== null}
            onClick={async () => {
              setBusy("server")
              // With no key here the server still answers: it says it has no database, or that it
              // can't tell which traces are yours.
              const a = await deleteServerTraces(getKey())
              setServer(
                a.ok
                  ? a.body.deleted
                    ? `Deleted ${plural(a.body.deleted, "swing trace")} from the server. Your cards stay on the board.`
                    : "The server held no swing traces of yours."
                  : a.status === 401
                    ? "This browser holds no player key, so the server can't tell which traces are yours. Add your key on the Player key page first."
                    : a.error,
              )
              setBusy(null)
            }}
          >
            {busy === "server" && <Spinner data-icon="inline-start" />}
            Delete my swing traces from the server
          </Button>
        </div>
        <p role="status" className="text-sm text-muted-foreground">
          {server}
        </p>
      </div>
    </div>
  )
}
