import type { Metadata } from "next"
import Link from "next/link"
import { hasDatabase } from "@/lib/db"
import { PrivacyActions } from "@/components/privacy/privacy-actions"

export const metadata: Metadata = {
  title: "Privacy",
  description: "What Magnus keeps, where, and for how long: your swings stay in your browser unless you post a round.",
}

const SECTIONS = [
  ["browser", "In this browser"],
  ["server", "On the server"],
  ["trace", "What a swing trace holds"],
  ["delete", "Deleting it"],
] as const

export default function PrivacyPage() {
  const live = hasDatabase()
  return (
    <main id="main" className="mx-auto grid w-full max-w-[68ch] grid-cols-[minmax(0,1fr)] gap-8 p-4 sm:p-8">
      <header className="grid gap-2">
        <Link href="/" className="w-fit text-sm text-muted-foreground underline-offset-4 hover:underline">
          Magnus
        </Link>
        <h1 className="wide text-4xl font-bold">Privacy</h1>
        <p className="text-muted-foreground">
          Magnus keeps as little as it can, and most of it never leaves your browser. Your swings are personal data: they&rsquo;re how
          your hands move. The server sees them only when you ask it to check a round, and keeps them only when you post one.
        </p>
        <p className="plate p-4 text-sm">
          {live
            ? "This copy of Magnus has a database, so it keeps what’s described under On the server when you post a round, make a player key or back up a career."
            : "This copy of Magnus has no database, so the server keeps nothing at all: it checks a round and forgets it. The server side below describes what changes once a database is added."}
        </p>
      </header>

      <nav aria-label="On this page">
        <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          {SECTIONS.map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`} className="underline underline-offset-4">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <section aria-labelledby="browser" className="grid gap-3">
        <h2 id="browser" className="semiwide scroll-mt-6 text-xl font-semibold">
          In this browser
        </h2>
        <ul className="grid list-disc gap-2 pl-5">
          <li>
            <strong className="font-semibold">Careers</strong> live in this browser&rsquo;s IndexedDB until you delete them on the{" "}
            <Link href="/career" className="underline underline-offset-4">
              Career
            </Link>{" "}
            page. A career holds your golfer, calendar, results and scores, never a swing trace.
          </li>
          <li>
            <strong className="font-semibold">Weekly rounds</strong>, each with its swing trace, stay in IndexedDB until a day after their
            week closes, when a round can no longer be posted. Magnus deletes them the next time you open the weekly page or start a weekly
            round.
          </li>
          <li>
            <strong className="font-semibold">Your player key</strong>, if you make or add one, sits in localStorage until you forget it on
            the{" "}
            <Link href="/account" className="underline underline-offset-4">
              Player key
            </Link>{" "}
            page.
          </li>
          <li>Free play, practice swings and the swing trace on screen are held in memory only, and are gone when you leave the page.</li>
          <li>
            <strong className="font-semibold">Game files</strong>: the physics engine and the course for each hole you&rsquo;ve played are
            kept in the browser&rsquo;s cache storage, so your next round starts without downloading them again. They&rsquo;re the same
            files for every player and hold nothing about you. Clearing this site&rsquo;s data in your browser removes them.
          </li>
        </ul>
      </section>

      <section aria-labelledby="server" className="grid gap-3">
        <h2 id="server" className="semiwide scroll-mt-6 text-xl font-semibold">
          On the server
        </h2>
        <ul className="grid list-disc gap-2 pl-5">
          <li>
            <strong className="font-semibold">Checking a round</strong> sends its swing trace to the server, which replays it to get the
            score and answers. Nothing is stored.
          </li>
          <li>
            <strong className="font-semibold">Posting a round</strong> stores your board name, your card, a fingerprint of the round and its
            swing trace. The trace is kept until a week after the board closes, so a card can be checked again if it&rsquo;s questioned, and
            then it&rsquo;s deleted automatically. The card stays on the board.
          </li>
          <li>
            <strong className="font-semibold">Backing up a career</strong> stores that career&rsquo;s save under your key until you delete
            the backup or the account.
          </li>
          <li>
            <strong className="font-semibold">Your player key</strong> is stored only as a SHA-256 fingerprint, so the server can&rsquo;t
            read it back or give it to anyone.
          </li>
          <li>
            There&rsquo;s no email, password, IP address, analytics or cookie in Magnus. Vercel, which hosts it, keeps its own short-lived
            request logs, as any web host does.
          </li>
        </ul>
      </section>

      <section aria-labelledby="trace" className="grid gap-3">
        <h2 id="trace" className="semiwide scroll-mt-6 text-xl font-semibold">
          What a swing trace holds
        </h2>
        <p>
          For each shot: the club, your aim and setup, and the swing itself as a list of samples. Each sample is a timestamp, where the
          pointer, finger or stick was inside the swing pad, and how far each trigger was pulled. The trace names the kind of input
          (mouse, touch, gamepad or keyboard) and nothing else about your device. There&rsquo;s no video, no audio, no screen position and
          no location.
        </p>
        <p>
          A round&rsquo;s trace also carries the week&rsquo;s seed, course, conditions and the sim version, so the server can replay it
          exactly.
        </p>
      </section>

      <section aria-labelledby="delete" className="grid gap-3">
        <h2 id="delete" className="semiwide scroll-mt-6 text-xl font-semibold">
          Deleting it
        </h2>
        <p>
          Deleting server traces keeps your posted cards on the board, because each was checked when you posted it. To remove the cards,
          your name and your career backups as well, delete the account on the{" "}
          <Link href="/account" className="underline underline-offset-4">
            Player key
          </Link>{" "}
          page. Careers are deleted one at a time on the{" "}
          <Link href="/career" className="underline underline-offset-4">
            Career
          </Link>{" "}
          page.
        </p>
        <PrivacyActions />
      </section>
    </main>
  )
}
