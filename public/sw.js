// Magnus service worker. It keeps the game's large files on the device, so a second round starts
// without downloading them again: hole packages, the physics wasm and the texture transcoder.
// Every URL it caches is versioned by content (packages under their build key, the wasm with
// ?v=<hash>, the transcoder under the three.js revision), so serving from the cache first can
// never hand the game a stale file. Pages and the API always go to the network. Nothing it stores
// is personal: these are the same files for every player.

const HOLES = "magnus-holes-v1"
const FILES = "magnus-files-v1"
/** Versioned files kept besides hole packages; the oldest go first. */
const FILES_MAX = 24

self.addEventListener("install", () => self.skipWaiting())

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name.startsWith("magnus-") && name !== HOLES && name !== FILES) await caches.delete(name)
      await self.clients.claim()
    })(),
  )
})

self.addEventListener("fetch", (event) => {
  const req = event.request
  if (req.method !== "GET") return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  const p = url.pathname
  if (p.startsWith("/holes/") && p.endsWith(".glb.gz")) {
    const key = p.split("/")[2]
    // Packages from an older build are never asked for again.
    event.respondWith(cacheFirst(event, HOLES, async (cache) => {
      for (const old of await cache.keys()) if (new URL(old.url).pathname.split("/")[2] !== key) await cache.delete(old)
    }))
  } else if (p.startsWith("/basis/r") || (p.startsWith("/sim/") && url.searchParams.has("v"))) {
    event.respondWith(cacheFirst(event, FILES, async (cache) => {
      const keys = await cache.keys()
      for (const old of keys.slice(0, Math.max(0, keys.length - FILES_MAX))) await cache.delete(old)
    }))
  }
})

/** The cached copy, or the network's, stored in the background (then `prune` runs). */
async function cacheFirst(event, name, prune) {
  const cache = await caches.open(name)
  const hit = await cache.match(event.request)
  if (hit) return hit
  const res = await fetch(event.request)
  if (res.status === 200) event.waitUntil(cache.put(event.request, res.clone()).then(() => prune(cache)).catch(() => {}))
  return res
}
