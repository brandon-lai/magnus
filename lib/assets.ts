// Versioned URLs for what the client fetches. next.config.ts sets both values at build time from
// the files themselves (lib/holes-key.cjs), so a changed sim or course gets new URLs and no cache
// (browser, CDN or service worker) can hand the client a file from another build.

/** The sim's wasm, keyed by its content hash. */
export const SIM_URL = `/sim/magnus_sim.wasm${process.env.MAGNUS_SIM_HASH ? `?v=${process.env.MAGNUS_SIM_HASH}` : ""}`

/** Directory of this build's hole packages, or "" when the key is unknown (no packages). */
export const HOLES_KEY = process.env.MAGNUS_HOLES_KEY ?? ""
