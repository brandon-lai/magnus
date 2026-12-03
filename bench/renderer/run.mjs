// Renderer bench: builds the same scene with three.js and Babylon.js, serves it, and
// measures each on this Mac's GPU (ANGLE Metal) with vsync off, on WebGPU and on
// WebGL2, at 1920x1080 and at a 390x844 phone viewport. Prints a markdown table.
//   node bench/renderer/run.mjs
import { spawn } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { gzipSync } from "node:zlib"
import { build } from "esbuild"

const here = dirname(fileURLToPath(import.meta.url))
const out = join(tmpdir(), "magnus-bench")
mkdirSync(out, { recursive: true })
const sizes = {}
for (const r of ["three", "babylon"]) {
  await build({ entryPoints: [join(here, `${r}.ts`)], bundle: true, minify: true, format: "esm", target: "es2022", outfile: join(out, `${r}.js`), logLevel: "error" })
  const b = readFileSync(join(out, `${r}.js`))
  sizes[r] = { min_kb: Math.round(b.length / 1024), gz_kb: Math.round(gzipSync(b, { level: 9 }).length / 1024) }
}
for (const r of ["three", "babylon"])
  writeFileSync(join(out, `${r}.html`), `<!doctype html><meta charset=utf-8><style>html,body{margin:0;overflow:hidden}canvas{display:block;width:100vw;height:100vh}</style><canvas></canvas><script type=module src="./${r}.js"></script>`)

const server = createServer((req, res) => {
  const p = join(out, new URL(req.url, "http://x").pathname)
  try {
    const body = readFileSync(p)
    res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" })
    res.end(body)
  } catch {
    res.writeHead(404).end()
  }
}).listen(0)
await new Promise((r) => server.once("listening", r))
const base = `http://127.0.0.1:${server.address().port}`

const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function run(url, width, height) {
  const port = 9200 + Math.floor(Math.random() * 700)
  const chrome = spawn(CHROME, ["--headless=new", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu", "--no-first-run", `--remote-debugging-port=${port}`, `--user-data-dir=${join(tmpdir(), "magnus-bench-" + port)}`, `--window-size=${width},${height}`, "about:blank"], { stdio: "ignore" })
  try {
    let target
    for (let i = 0; i < 60 && !target; i++) {
      try {
        target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page")
      } catch {}
      if (!target) await sleep(250)
    }
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    let id = 0
    const pending = new Map()
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data)
      if (m.id && pending.has(m.id)) {
        pending.get(m.id)(m)
        pending.delete(m.id)
      }
    }
    await new Promise((r) => (ws.onopen = r))
    const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })) })
    const evaluate = async (expression) => (await send("Runtime.evaluate", { expression: `Promise.resolve(${expression}).then(v=>JSON.stringify(v))`, awaitPromise: true, returnByValue: true })).result?.result?.value
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 700 })
    await send("Page.enable")
    await send("Page.navigate", { url })
    for (let i = 0; i < 120; i++) {
      const s = JSON.parse((await evaluate("({ready: !!window.__ready, error: window.__error || null})")) ?? "{}")
      if (s.error) return { error: s.error }
      if (s.ready) break
      await sleep(250)
    }
    const r = JSON.parse((await evaluate("window.__bench ? window.__bench() : {error:'never ready'}")) ?? "{}")
    const shot = await send("Page.captureScreenshot", { format: "png" })
    if (!shot.result) console.error("screenshot failed", JSON.stringify(shot).slice(0, 300))
    if (shot.result) writeFileSync(join(out, `shot-${new URL(url).pathname.slice(1, -5)}-${new URL(url).searchParams.get("b")}-${width}.png`), Buffer.from(shot.result.data, "base64"))
    ws.close()
    return r
  } finally {
    chrome.kill()
  }
}

const rows = []
for (const [w, h] of [[1920, 1080], [390, 844]])
  for (const r of ["three", "babylon"])
    for (const b of ["webgpu", "webgl2"]) {
      const res = await run(`${base}/${r}.html?b=${b}`, w, h)
      rows.push({ engine: r, asked: b, viewport: `${w}x${h}`, ...res })
      console.error(JSON.stringify(rows.at(-1)))
    }
server.close()

console.log(`\n| Engine | Asked for | Ran on | Viewport | Frame, GPU-synced (median / p95 ms) | Frame, 4 batched (median / p95 ms) |`)
console.log(`| --- | --- | --- | --- | --- | --- |`)
for (const r of rows)
  console.log(r.error ? `| ${r.engine} | ${r.asked} | error | ${r.viewport} | ${r.error} | |` : `| ${r.engine} | ${r.asked} | ${r.backend} | ${r.viewport} | ${r.sync_ms.median} / ${r.sync_ms.p95} | ${r.batch_ms.median} / ${r.batch_ms.p95} |`)
console.log(`\n| Engine | Bench bundle, minified | gzipped |\n| --- | --- | --- |`)
for (const [k, v] of Object.entries(sizes)) console.log(`| ${k} | ${v.min_kb} kB | ${v.gz_kb} kB |`)
