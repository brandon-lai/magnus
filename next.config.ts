import type { NextConfig } from "next"
import { holesKey, simHash } from "./lib/holes-key.cjs"

const root = process.cwd()

const nextConfig: NextConfig = {
  // Build-time versions for the client's fetches (see lib/assets.ts).
  env: {
    MAGNUS_HOLES_KEY: holesKey(root),
    MAGNUS_SIM_HASH: simHash(root),
  },
  // The server re-simulates rounds with the same wasm the browser runs; bundle it with
  // every function that loads it.
  outputFileTracingIncludes: {
    "/api/verify": ["./public/sim/magnus_sim.wasm"],
    "/api/weekly": ["./public/sim/magnus_sim.wasm"],
    "/api/leaderboard": ["./public/sim/magnus_sim.wasm"],
    "/api/account": ["./public/sim/magnus_sim.wasm"],
  },
  async headers() {
    return [
      // A package's URL holds the hash of everything it was baked from, so it never changes.
      { source: "/holes/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
      // The Basis transcoder sits under the three.js revision that ships it.
      { source: "/basis/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
      // The game asks for the sim with ?v=<hash of the wasm> (lib/assets.ts).
      {
        source: "/sim/:path*",
        has: [{ type: "query", key: "v" }],
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      // The service worker must always be checked for a new version.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    ]
  },
}

export default nextConfig
