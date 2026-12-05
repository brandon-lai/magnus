import type { Metadata } from "next"
import Link from "next/link"

import { buttonVariants } from "@/components/ui/button"

export const metadata: Metadata = {
  title: "Out of bounds",
  description: "There’s no page at this address.",
}

export default function NotFound() {
  return (
    <main id="main" className="grid min-h-dvh place-items-center p-6">
      <div className="plate-raised enter grid w-full max-w-md gap-6 p-6">
        <div className="grid gap-2">
          <h1 className="wide text-4xl font-bold">Out of bounds</h1>
          <p className="text-muted-foreground">
            There&rsquo;s no page at this address. Play on from the title screen, or go back to your career.
          </p>
        </div>
        <nav aria-label="Back to Magnus" className="grid gap-3">
          <Link href="/" className={buttonVariants({ size: "lg" })}>
            Title screen
          </Link>
          <Link href="/career" className={buttonVariants({ variant: "secondary", size: "lg" })}>
            Career
          </Link>
        </nav>
      </div>
    </main>
  )
}
