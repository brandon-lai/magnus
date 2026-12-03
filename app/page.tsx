import Link from "next/link"

import { buttonVariants } from "@/components/ui/button"

export default function Home() {
  return (
    <main className="grid min-h-dvh place-items-center p-6">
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
        </nav>
      </div>
    </main>
  )
}
