import Link from "next/link"

import { buttonVariants } from "@/components/ui/button"

const COURSES = [
  { id: "gannet-head", name: "Gannet Head", about: "Links: wind and run" },
  { id: "ling-common", name: "Ling Common", about: "Heathland: pines and heather" },
  { id: "caliche-wash", name: "Caliche Wash", about: "Desert: hardpan and thin air" },
]

export default function Home() {
  return (
    <main id="main" className="grid min-h-dvh place-items-center p-6">
      <div className="plate-raised enter grid w-full max-w-md gap-6 p-6">
        <div className="grid gap-2">
          <h1 className="wide text-4xl font-bold">Magnus</h1>
          <p className="text-muted-foreground">
            Your hands are the skill. Read the lie, set your feet, and make a swing whose tempo
            and path decide the shot.
          </p>
        </div>
        <nav aria-label="Play" className="grid gap-3">
          <Link href="/play" className={buttonVariants({ size: "lg" })}>
            Tee off
          </Link>
          <Link href="/career" className={buttonVariants({ variant: "secondary", size: "lg" })}>
            Career
          </Link>
          <Link href="/weekly" className={buttonVariants({ variant: "secondary", size: "lg" })}>
            Weekly medal
          </Link>
        </nav>
        <section aria-labelledby="free-title" className="grid gap-1">
          <h2 id="free-title" className="text-sm font-semibold">
            Free play
          </h2>
          <ul className="grid">
            {COURSES.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/play?course=${c.id}`}
                  className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 underline-offset-4 hover:underline"
                >
                  <span className="font-medium">{c.name}</span>
                  <span className="text-sm text-muted-foreground">{c.about}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <nav aria-label="About Magnus" className="flex flex-wrap gap-x-5 text-sm">
          <Link href="/account" className="inline-flex min-h-11 items-center text-muted-foreground underline-offset-4 hover:underline">
            Player key
          </Link>
          <Link href="/privacy" className="inline-flex min-h-11 items-center text-muted-foreground underline-offset-4 hover:underline">
            Privacy
          </Link>
        </nav>
      </div>
    </main>
  )
}
