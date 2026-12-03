// Renders Magnus's share image and icons from scripts/brand/brand.html in headless Chrome, so
// the type is the real Archivo at its wide width (Satori can't set a variable font's axes).
//   node scripts/brand.mjs
// Writes app/opengraph-image.png, app/twitter-image.png, app/apple-icon.png, app/icon.svg and
// app/favicon.ico (16 and 32 px PNGs in one ICO). Run it after changing the palette or the mark.
import { spawn } from "node:child_process"
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const page = pathToFileURL(join(root, "scripts/brand/brand.html")).href
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const PORT = 9900 + Math.floor(Math.random() * 90)
const profile = mkdtempSync(join(tmpdir(), "magnus-brand-"))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const chrome = spawn(CHROME, ["--headless=new", "--hide-scrollbars", "--no-first-run", "--allow-file-access-from-files", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" })
const done = async (code) => {
  const exited = new Promise((r) => chrome.once("exit", r))
  chrome.kill()
  await exited
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
  process.exit(code)
}

let target
for (let i = 0; i < 80 && !target; i++) {
  try {
    target = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === "page")
  } catch {}
  if (!target) await sleep(250)
}
if (!target) await done(1)
const ws = new WebSocket(target.webSocketDebuggerUrl)
let id = 0
const pending = new Map()
ws.onmessage = (e) => {
  const m = JSON.parse(e.data)
  pending.get(m.id)?.(m)
  pending.delete(m.id)
}
await new Promise((r) => (ws.onopen = r))
const send = (method, params = {}) => new Promise((r) => (pending.set(++id, r), ws.send(JSON.stringify({ id, method, params }))))
const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true })).result?.result?.value

async function render(kind, w, h) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false })
  const clear = kind.startsWith("icon")
  await send("Emulation.setDefaultBackgroundColorOverride", clear ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {})
  await send("Page.navigate", { url: `${page}?${kind}` })
  let ok = false
  for (let i = 0; i < 100 && !ok; i++) {
    ok = await evaluate(`location.search === "?${kind}" && window.__ready === true && [...document.images].every((i) => i.complete && i.naturalWidth > 0)`)
    if (!ok) await sleep(100)
  }
  if (!ok) throw new Error(`${kind} never became ready: ${await evaluate(`JSON.stringify({ search: location.search, ready: window.__ready, fonts: document.fonts.status, svg: document.querySelectorAll("svg").length, imgs: [...document.images].map((i) => [i.complete, i.naturalWidth]), err: window.__err })`)}`)
  if (clear) await evaluate(`document.documentElement.style.background = document.body.style.background = "transparent"`)
  await sleep(200)
  const r = await send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: w, height: h, scale: 1 } })
  return Buffer.from(r.result.data, "base64")
}

/** An ICO holding PNG images, which every current browser reads. */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length)
  head.writeUInt16LE(0, 0)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(images.length, 4)
  let offset = head.length
  images.forEach(([size, png], i) => {
    const o = 6 + 16 * i
    head.writeUInt8(size, o)
    head.writeUInt8(size, o + 1)
    head.writeUInt16LE(1, o + 4)
    head.writeUInt16LE(32, o + 6)
    head.writeUInt32LE(png.length, o + 8)
    head.writeUInt32LE(offset, o + 12)
    offset += png.length
  })
  return Buffer.concat([head, ...images.map(([, png]) => png)])
}

try {
  await send("Page.enable")
  const og = await render("og", 1200, 630)
  writeFileSync(join(root, "app/opengraph-image.png"), og)
  writeFileSync(join(root, "app/twitter-image.png"), og)
  writeFileSync(join(root, "app/apple-icon.png"), await render("apple", 180, 180))
  writeFileSync(join(root, "app/favicon.ico"), ico([[16, await render("icon16", 16, 16)], [32, await render("icon32", 32, 32)]]))
  copyFileSync(join(root, "scripts/brand/icon.svg"), join(root, "app/icon.svg"))
  console.log("wrote app/opengraph-image.png, app/twitter-image.png, app/apple-icon.png, app/favicon.ico, app/icon.svg")
  console.log(readFileSync(join(root, "app/favicon.ico")).length, "byte favicon")
  await done(0)
} catch (e) {
  console.error(e)
  await done(1)
}
