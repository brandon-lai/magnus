"use client"

import dynamic from "next/dynamic"

// The course is a canvas and a worker: nothing to prerender. The fallback is what shows while
// the script loads, so the page is never blank.
const PlayScreen = dynamic(() => import("./play-screen"), {
  ssr: false,
  loading: () => (
    <div className="fixed inset-0 grid place-items-center bg-background">
      <p role="status" className="plate p-4 text-sm">
        Loading the course
      </p>
    </div>
  ),
})

export function PlayLoader() {
  return <PlayScreen />
}
