// The committed public/sim/magnus_sim.wasm is what the browser and the verifier run, and
// Vercel's build image has no Rust, so it can't be rebuilt there. This proves it is the
// sim in this commit: a clean build into a temporary target directory must hash the same.
//
//   node scripts/check-wasm.mjs          skips (exit 0) when Rust isn't installed
//   STRICT=1 node scripts/check-wasm.mjs fails instead (CI)
import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const committed = join(root, "public/sim/magnus_sim.wasm")
const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex")

const probe = spawnSync("sh", [join(root, "scripts/cargo.sh"), "--version"], { encoding: "utf8" })
if (probe.status !== 0) {
  const msg = "check-wasm: no Rust toolchain here, so the committed wasm was not rebuilt and compared."
  if (process.env.STRICT) {
    console.error(msg)
    process.exit(1)
  }
  console.log(msg + " (Set STRICT=1 to make this fail.)")
  process.exit(0)
}

const tmp = mkdtempSync(join(tmpdir(), "magnus-wasm-"))
try {
  const fresh = join(tmp, "magnus_sim.wasm")
  execFileSync("sh", [join(root, "scripts/build-wasm.sh")], {
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, CARGO_TARGET_DIR: join(tmp, "target"), WASM_DEST: fresh },
  })
  const a = sha(committed)
  const b = sha(fresh)
  if (a !== b) {
    console.error(`check-wasm: public/sim/magnus_sim.wasm (${a.slice(0, 12)}) is not what this source builds (${b.slice(0, 12)}). Run: sh scripts/build-wasm.sh`)
    process.exit(1)
  }
  console.log(`check-wasm: committed wasm matches a clean build (sha256 ${a.slice(0, 16)}…)`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
