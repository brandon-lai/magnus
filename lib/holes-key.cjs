// The version key for hole packages and the sim's content hash, computed the same way by the
// bake script (scripts/bake-holes.ts) and by next.config.ts, which hands them to the client as
// MAGNUS_HOLES_KEY and MAGNUS_SIM_HASH. A package depends on the sim that bakes its heights, the
// builders that cut its meshes and paint its maps, and the course it belongs to; change any of
// them and the key changes, so the client asks for a directory holding only packages baked from
// exactly its own code. CommonJS so next.config.ts can load it in either of its module modes.
const { createHash } = require("node:crypto")
const { readFileSync, readdirSync } = require("node:fs")
const { join } = require("node:path")

const INPUTS = [
  "public/sim/magnus_sim.wasm",
  "game/render/ground.ts",
  "game/render/palette.ts",
  "game/types.ts",
  "scripts/bake-holes.ts",
]

/** @param {string} root @returns {string} */
function holesKey(root) {
  const courses = readdirSync(join(root, "data/courses"))
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => `data/courses/${f}`)
  const h = createHash("sha256")
  for (const f of [...INPUTS, ...courses]) {
    h.update(f)
    h.update(readFileSync(join(root, f)))
  }
  return h.digest("hex").slice(0, 12)
}

/** The wasm's own hash, put on its URL so no cache can pair an old sim with new code.
 *  @param {string} root @returns {string} */
function simHash(root) {
  return createHash("sha256").update(readFileSync(join(root, "public/sim/magnus_sim.wasm"))).digest("hex").slice(0, 12)
}

module.exports = { holesKey, simHash }
