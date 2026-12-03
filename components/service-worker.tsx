"use client"

import { useEffect } from "react"

/** Registers public/sw.js, which keeps hole packages and the physics on the device between
 *  rounds. Production only: in development it would cache files that are still changing. */
export function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Without it the game still works; files come from the HTTP cache instead.
    })
  }, [])
  return null
}
