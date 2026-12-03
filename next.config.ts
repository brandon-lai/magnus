import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  // The server re-simulates rounds with the same wasm the browser runs; bundle it with
  // every function that loads it.
  outputFileTracingIncludes: {
    "/api/verify": ["./public/sim/magnus_sim.wasm"],
    "/api/weekly": ["./public/sim/magnus_sim.wasm"],
    "/api/leaderboard": ["./public/sim/magnus_sim.wasm"],
    "/api/account": ["./public/sim/magnus_sim.wasm"],
  },
}

export default nextConfig
