// Drive Magnus in a real Chrome over CDP, for verification and recordings.
//
//   node scripts/drive.mjs <url> <scenario> [width] [height]
//
// Scenarios
//   hole     play every hole of the round to the end (the bot picks club, aim and stroke;
//            the stroke is then made with real input events, so the game reads it like a
//            player's). REC=out.mp4 records it; SHOTS=dir saves captures along the way
//            (ADDR=1 adds every address, not just the first); HOLES=n stops once n holes
//            are holed. On /play?weekly=1, TRACE_OUT=file.json writes the finished round as
//            /api/verify takes it (trace, claimed card, fingerprint), plus the week and the
//            server's verdict, so the check can be replayed against any deploy with curl.
//   effects  swings with chosen strokes, to show each input effect points the right way:
//            stroke speed → club speed, stroke direction → path, face → curve.
//   load     cold load at 50 Mbps with the cache off: time and bytes to the first swing.
//   frame    frame time (rAF intervals) and GPU time on the overview, at address and with
//            the ball in the air, plus the worker's physics cost per frame.
//   pose     the golfer at address, the top, halfway down, impact and the finish, for the
//            clubs in CLUBS (default Driver,Iron7,Putter); SHOTS=dir saves each frame;
//            GREEN=n first moves the ball onto the green n metres short of the pin.
//   sound    that no audio starts before the first gesture; each strike rendered offline and
//            measured (thin rings higher and longer, fat is duller, a driver rings longer than
//            an iron), WAV=dir writes them; then a real stroke logs its strike and landing.
//   grass    the ball on each surface in LIES (default Rough,DeepRough,FirstCut,Fairway), at
//            address and in the lie view; SHOTS=dir saves each.
//   reads    the help on screen at each difficulty: Learn's aim line and path trail from the
//            tee; then, once the scripted golfer has played the ball onto the green, the putt
//            preview, the slope grid, the caddie's read, crouching and walking the line,
//            practice putts until their pace matches the caddie's, and that putt, measuring
//            the ball's height as it rolls. BOTSEED=n picks the scripted approach (default 2000).
//   book     the yardage book at each difficulty: on the tee (both pages), before the second
//            shot, and on the green; opened with B (or, on a phone, from the club-and-setup
//            sheet) and closed with Escape; Space held with it open must not swing.
//   keys     keyboard only, from the site root: Tab through every page and check each stop is
//            reached, named and ringed; start a career and finish an event with keys alone; open
//            each overlay from the keyboard and close it with Escape, focus going back to its
//            trigger. With GPU=1 or GL=1 it also walks the course's HUD and swings with Space.
//   season   a scripted amateur season through the career screens, start to end, with real
//            clicks: enter events by PLAN (see season()), play rounds on the course with the
//            bot (career rounds run at the event's tee time and pins), sim the rest, and
//            report the wall time of each step. Point it at the site root, not /play.
//
// Input: DEVICE=mouse (Input.dispatchMouseEvent), touch (Input.dispatchTouchEvent) or
// gamepad (navigator.getGamepads stubbed before the page loads, driven per frame).
// Renderer: GPU=1 (the real GPU through ANGLE Metal) or GL=1 (SwiftShader).
// Other: REDUCED=1, SEED=n (round seed), Q=extra query string, DPR=n (device pixel ratio),
// FREE=1 (no vsync cap, so frame shows headroom rather than 60).
//
// Only the Chrome this script starts is ever stopped.
import { spawn, execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

const [, , baseUrl, scenario = "hole", width = "1920", height = "1080"] = process.argv
if (!baseUrl) {
  console.error("usage: node scripts/drive.mjs <url> <hole|effects|load|frame|pose|sound|grass|reads|book|season|keys> [width] [height]")
  process.exit(2)
}
const W = Number(width)
const H = Number(height)
const DEVICE = process.env.DEVICE ?? "mouse"
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
// A port the OS says is free. A random pick can land on another agent's headless Chrome on this
// Mac, and the driver would then attach to that browser and drive it.
const PORT = await new Promise((resolve, reject) => {
  const s = createServer()
  s.once("error", reject)
  s.listen(0, "127.0.0.1", () => {
    const { port } = s.address()
    s.close(() => resolve(port))
  })
})
const profile = join(tmpdir(), `magnus-drive-${PORT}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.error("[drive]", ...a)

const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    ...(process.env.GPU
      ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu"]
      : process.env.GL
        ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--use-gl=angle"]
        : ["--disable-gpu"]),
    // FREE=1 lifts the vsync cap so the frame scenario can show headroom instead of 60.
    ...(process.env.FREE ? ["--disable-gpu-vsync", "--disable-frame-rate-limit"] : []),
    "--hide-scrollbars",
    "--no-first-run",
    "--autoplay-policy=no-user-gesture-required",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    `--window-size=${W},${H}`,
    "about:blank",
  ],
  { stdio: "ignore" },
)

function done(code) {
  try {
    chrome.kill()
  } catch {}
  try {
    rmSync(profile, { recursive: true, force: true })
  } catch {}
  process.exit(code)
}
process.on("SIGINT", () => done(130))
process.on("SIGTERM", () => done(143))

let target
for (let i = 0; i < 80 && !target; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
    target = list.find((t) => t.type === "page")
  } catch {}
  if (!target) await sleep(250)
}
if (!target) {
  console.error("chrome never opened a debugging port")
  done(1)
}

const ws = new WebSocket(target.webSocketDebuggerUrl)
let msgId = 0
const pending = new Map()
const handlers = new Map()
ws.onmessage = (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m)
    pending.delete(m.id)
  } else if (m.method && handlers.has(m.method)) {
    for (const h of handlers.get(m.method)) h(m.params)
  }
}
await new Promise((r) => (ws.onopen = r))
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const n = ++msgId
    pending.set(n, resolve)
    ws.send(JSON.stringify({ id: n, method, params }))
  })
const on = (method, fn) => handlers.set(method, [...(handlers.get(method) ?? []), fn])
/** Send without waiting for the ack: headless Chrome acks input once per frame, and waiting
 * would stretch a stroke in time. Each event carries its own timestamp instead, as real
 * pointer hardware does, so the page reads the stroke's true timing. */
const fire = (method, params = {}) => ws.send(JSON.stringify({ id: ++msgId, method, params }))
const epoch = () => (performance.timeOrigin + performance.now()) / 1000

async function js(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })
  if (r.result?.exceptionDetails) throw new Error(`${expression.slice(0, 80)}: ${r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text}`)
  return r.result?.result?.value
}

async function waitFor(expr, timeout = 60000, every = 100) {
  const t0 = Date.now()
  for (;;) {
    let v
    try {
      v = await js(expr)
    } catch {}
    if (v) return v
    if (Date.now() - t0 > timeout) throw new Error(`timed out waiting for ${expr}`)
    await sleep(every)
  }
}

await send("Page.enable")
await send("Runtime.enable")
// Every warning, error and uncaught exception the page raises goes into the output.
const consoleLog = []
on("Runtime.consoleAPICalled", (p) => {
  if (p.type !== "warning" && p.type !== "error") return
  const text = p.args.map((a) => a.value ?? a.description ?? "").join(" ")
  consoleLog.push(`${p.type}: ${text}`.slice(0, 300))
  log(`console ${p.type}:`, text.slice(0, 200))
})
on("Runtime.exceptionThrown", (p) => {
  const d = p.exceptionDetails
  const text = d.exception?.description ?? d.text
  consoleLog.push(`exception: ${text}`.slice(0, 300))
  log("exception:", text.slice(0, 200))
})
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: Number(process.env.DPR ?? 1), mobile: W < 700 })
if (DEVICE === "touch") await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 })
if (process.env.REDUCED) await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] })
if (DEVICE === "gamepad") {
  // A standard-mapping pad the page sees through navigator.getGamepads(); the driver moves
  // its stick each frame.
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      const b = () => ({ pressed: false, touched: false, value: 0 })
      window.__pad = { id: "Magnus test pad (STANDARD GAMEPAD)", index: 0, connected: true, mapping: "standard",
        axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, b), timestamp: 0, vibrationActuator: null }
      // The stick follows a schedule set by the driver, read at whatever moment the game
      // polls it, the way a real stick has a position between polls.
      navigator.getGamepads = () => {
        const p = window.__pad
        const sch = window.__padSchedule
        if (sch) {
          const t = performance.now() - sch.t0
          const s = sch.samples
          const end = s[s.length - 1][0] - s[0][0]
          if (t >= 0 && t <= end + 60) {
            const tt = Math.min(end, t) + s[0][0]
            let i = 1
            while (i < s.length - 1 && s[i][0] < tt) i++
            const a = s[i - 1], b = s[i]
            const u = b[0] > a[0] ? Math.min(1, Math.max(0, (tt - a[0]) / (b[0] - a[0]))) : 1
            const at = (k) => a[k] + (b[k] - a[k]) * u
            p.axes[0] = at(1); p.axes[1] = at(2); p.buttons[6].value = at(3); p.buttons[7].value = at(4)
          } else if (t > end + 60) {
            p.axes[0] = 0; p.axes[1] = 0; p.buttons[6].value = 0; p.buttons[7].value = 0
            window.__padSchedule = null
          }
          p.timestamp = performance.now()
        }
        return [p, null, null, null]
      }
    })()`,
  })
}

// --- network accounting (for the load budget) -------------------------------------------------
const net = { bytes: 0, requests: [] }
const urls = new Map()
on("Network.responseReceived", (p) => urls.set(p.requestId, { url: p.response.url, type: p.type }))
on("Network.loadingFinished", (p) => {
  net.bytes += p.encodedDataLength
  const u = urls.get(p.requestId)
  net.requests.push({ url: u?.url ?? "?", type: u?.type ?? "?", bytes: p.encodedDataLength })
})

// --- recording ----------------------------------------------------------------------------------
const frames = []
let recording = false
on("Page.screencastFrame", (p) => {
  if (recording) frames.push({ data: p.data, t: p.metadata.timestamp })
  void send("Page.screencastFrameAck", { sessionId: p.sessionId })
})
async function startRec() {
  recording = true
  await send("Page.startScreencast", { format: "jpeg", quality: 82, maxWidth: W, maxHeight: H, everyNthFrame: 1 })
}
async function stopRec(out) {
  recording = false
  await send("Page.stopScreencast")
  if (frames.length < 2) return log("no frames recorded")
  const dir = join(tmpdir(), `magnus-rec-${PORT}`)
  mkdirSync(dir, { recursive: true })
  let list = ""
  frames.forEach((f, i) => {
    const name = join(dir, `f${String(i).padStart(6, "0")}.jpg`)
    writeFileSync(name, Buffer.from(f.data, "base64"))
    const d = i + 1 < frames.length ? Math.max(0.001, frames[i + 1].t - f.t) : 0.5
    list += `file '${name}'\nduration ${d.toFixed(4)}\n`
  })
  list += `file '${join(dir, `f${String(frames.length - 1).padStart(6, "0")}.jpg`)}'\n`
  writeFileSync(join(dir, "list.txt"), list)
  execFileSync("/opt/homebrew/bin/ffmpeg", [
    "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(dir, "list.txt"),
    "-vf", "fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-crf", "23", "-movflags", "+faststart", out,
  ])
  rmSync(dir, { recursive: true, force: true })
  log(`recorded ${frames.length} frames → ${out}`)
}

async function shot(name) {
  if (!process.env.SHOTS) return
  mkdirSync(process.env.SHOTS, { recursive: true })
  // Reduced motion keeps an opacity fade, so a capture taken as a dialog opens shows it half there.
  // Wait for every finite animation to finish (capped), not for the canvas's endless ones.
  await js(`Promise.race([
    Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))),
    new Promise((r) => setTimeout(r, 2000)),
  ]).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))`)
  const r = await send("Page.captureScreenshot", { format: "png" })
  writeFileSync(join(process.env.SHOTS, `${name}.png`), Buffer.from(r.result.data, "base64"))
  log("shot", name)
}

async function key(k, code = k, vk = 0, text) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, text })
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk })
}
// The overview button takes autoFocus; blur it so the window handler (the same game.next()) gets the key.
const enter = async () => { await js("document.activeElement && document.activeElement.blur()"); await key("Enter", "Enter", 13, "\r") }
// A keyboard player's Enter: whatever holds focus takes it, as it would for a person. Returns what
// had focus, so a log shows which control (or the page's own Enter) started the walk.
const enterAsIs = async () => {
  const focus = await js(`(() => { const e = document.activeElement; return !e || e === document.body ? "page" : (e.getAttribute("aria-label") || e.textContent || e.tagName).trim().slice(0, 40) })()`)
  await key("Enter", "Enter", 13, "\r")
  return focus
}

// --- strokes --------------------------------------------------------------------------------------

/** Min-jerk 0→1 (the sim's own stroke shape). */
const minJerk = (u) => {
  const v = Math.min(1, Math.max(0, u))
  return v * v * v * (10 - 15 * v + 6 * v * v)
}

/** A stroke in pad units: the same construction as the sim's synth_trace. */
function synth({ b = 1, tempo = 3, downMs = 300, dirDeg = 0, follow = 0.6, dt = 8 }) {
  const d = (dirDeg * Math.PI) / 180
  const sd = Math.sin(d)
  const cd = Math.cos(d)
  const xTop = -b * Math.tan(d)
  const reach = (b * (1 + follow)) / cd
  const share = b / (b * (1 + follow))
  let lo = 0
  let hi = 1
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (minJerk(mid) < share) lo = mid
    else hi = mid
  }
  const pushMs = downMs / ((lo + hi) / 2)
  const backMs = tempo * downMs
  const lead = 40
  const total = lead + backMs + pushMs + 60
  const out = []
  for (let t = 0; t <= total + 1e-9; t += dt) {
    let x
    let y
    if (t < lead) [x, y] = [0, 0]
    else if (t < lead + backMs) {
      const u = minJerk((t - lead) / backMs)
      ;[x, y] = [xTop * u, b * u]
    } else {
      const dist = reach * minJerk((t - lead - backMs) / pushMs)
      ;[x, y] = [xTop + dist * sd, b - dist * cd]
    }
    out.push([t, x, y, 0, 0])
  }
  return out
}

function padUnit() {
  return Math.min(300, Math.max(160, 0.3 * Math.min(W, H)))
}

/** Where a stroke starts: clear of the HUD, with room below for the backswing. */
function origin() {
  return W < 640 ? { x: W / 2, y: Math.round(H * 0.7) } : { x: Math.round(W / 2), y: Math.round(H * 0.5) }
}

async function until(t) {
  for (;;) {
    const d = t - performance.now()
    if (d <= 0) return
    await sleep(d > 4 ? d - 2 : 0)
  }
}

/** Make the stroke with real input events, at the sample times. */
async function stroke(samples, device = DEVICE) {
  const u = padUnit()
  const o = origin()
  const px = (s) => ({ x: o.x + s[1] * u, y: o.y + s[2] * u })
  const s0 = samples[0][0]
  if (device === "gamepad") {
    await js(`window.__padSchedule = { t0: performance.now() + 30, samples: ${JSON.stringify(samples)} }`)
    const end = samples[samples.length - 1][0] - s0
    await sleep(end + 200)
    return
  }
  const t0 = performance.now() + 30
  const e0 = epoch() + 0.03
  const at = (s) => e0 + (s[0] - s0) / 1000
  if (device === "touch") {
    const tp = (p) => [{ x: p.x, y: p.y, id: 1, radiusX: 8, radiusY: 8, force: 1 }]
    await until(t0)
    fire("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: tp(px(samples[0])), timestamp: at(samples[0]) })
    for (const s of samples.slice(1)) {
      await until(t0 + s[0] - s0)
      fire("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: tp(px(s)), timestamp: at(s) })
    }
    const last = samples[samples.length - 1]
    fire("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: at(last) + 0.001 })
    await send("Runtime.evaluate", { expression: "0" })
    return
  }
  const first = px(samples[0])
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: first.x, y: first.y, buttons: 0 })
  await until(t0)
  fire("Input.dispatchMouseEvent", { type: "mousePressed", x: first.x, y: first.y, button: "left", buttons: 1, clickCount: 1, timestamp: at(samples[0]) })
  let last = first
  for (const s of samples.slice(1)) {
    await until(t0 + s[0] - s0)
    last = px(s)
    fire("Input.dispatchMouseEvent", { type: "mouseMoved", x: last.x, y: last.y, button: "left", buttons: 1, timestamp: at(s) })
  }
  fire("Input.dispatchMouseEvent", { type: "mouseReleased", x: last.x, y: last.y, button: "left", buttons: 0, clickCount: 1, timestamp: at(samples[samples.length - 1]) + 0.001 })
  await send("Runtime.evaluate", { expression: "0" })
}

const STATE = "window.__magnus && window.__magnus.state()"

async function open(q = "") {
  const sep = baseUrl.includes("?") ? "&" : "?"
  const url = `${baseUrl}${q ? sep + q : ""}`
  await send("Page.navigate", { url })
  await waitFor(`(() => { const s = ${STATE}; return s && s.phase !== "loading" && s.phase })()`, 120000)
}

async function toAddress() {
  await waitFor(`(() => { const s = ${STATE}; return s && s.phase === "address" && !window.__magnus.game.world.walking && window.__magnus.game.input.enabled })()`, 30000)
}

/** One swing at address; resolves to the shot record, or the fault text. */
async function swing(samples, device = DEVICE) {
  const before = await js(`${STATE}.shots.length`)
  await stroke(samples, device)
  const r = await waitFor(
    `(() => { const s = ${STATE}; if (s.shots.length > ${before}) return "shot"; if (s.phase === "address" && s.fault && !s.swinging) return "fault"; return false })()`,
    20000,
  )
  if (r === "fault") return { fault: await js(`${STATE}.fault`) }
  await waitFor(`${STATE}.phase === "result"`, 60000)
  return { shot: await js(`(() => { const r = ${STATE}.lastShot; return { prepared: r.prepared, flight: r.finish.result.flight, outcome: r.finish.outcome, latencyMs: r.latencyMs, device: r.trace.device } })()`) }
}

async function practiceSwing(samples, device = DEVICE) {
  // The list keeps the latest five, newest first: wait for a new head, not a longer list.
  await js(`(window.__practiceHead = (${STATE}).practiceSwings[0] ?? null, 0)`)
  await stroke(samples, device)
  await waitFor(`(${STATE}).practiceSwings[0] && (${STATE}).practiceSwings[0] !== window.__practiceHead`, 20000)
  await sleep(150)
  return js(`(() => { const p = ${STATE}.practiceSwings[0]; return { analysis: p.analysis, delivery: p.delivered && p.delivered.delivery, device: p.trace.device } })()`)
}

const DEV_NAME = { mouse: "Mouse", touch: "Touch", gamepad: "Gamepad" }

// --- scenarios ----------------------------------------------------------------------------------

/**
 * The scripted golfer plays from the hole's overview to the round's end, or until `holes` are
 * holed. It picks club, aim and stroke with the sim's own bot, then makes the stroke with real
 * input events. `tag` prefixes the captures. Each hole's wall time is kept, from leaving its
 * overview to the ball dropping.
 */
async function botRound({ holes = Infinity, tag = "", seedBase = 1000 } = {}) {
  await sleep(1500)
  await shot(`${tag}01-overview`)
  log("overview enter", JSON.stringify({ hole: await js(`${STATE}.hole.number`), focus: await enterAsIs() }))
  await waitFor(`${STATE}.phase !== "overview"`, 30000)
  const shots = []
  const times = []
  let t0 = Date.now()
  let n = 0
  let holed = 0
  for (let guard = 0; guard < 200; guard++) {
    const p = await waitFor(`(() => { const s = ${STATE}; return ["overview", "address", "holed", "round-over"].includes(s.phase) && s.phase })()`, 60000)
    if (p === "round-over") {
      // The last hole goes straight to the round's end, with no holed phase of its own.
      times.push({ hole: await js(`${STATE}.hole.number`), strokes: await js(`${STATE}.hole.strokes`), s: Math.round((Date.now() - t0) / 100) / 10 })
      break
    }
    if (p === "overview") {
      // The next hole of a multi-hole round opens on its overview.
      await sleep(1000)
      log("overview enter", JSON.stringify({ hole: await js(`${STATE}.hole.number`), focus: await enterAsIs() }))
      await waitFor(`${STATE}.phase !== "overview"`, 30000)
      t0 = Date.now()
      continue
    }
    if (p === "holed") {
      times.push({ hole: await js(`${STATE}.hole.number`), strokes: await js(`${STATE}.hole.strokes`), s: Math.round((Date.now() - t0) / 100) / 10 })
      await sleep(2500)
      await shot(`${tag}holed`)
      if (++holed >= holes) break
      await enterAsIs()
      t0 = Date.now()
      continue
    }
    await toAddress()
    const s = await js(`(() => { const s = ${STATE}; return { aim: s.aim, ball: s.hole.ball, club: s.setup.club } })()`)
    const bot = await js(`window.__magnus.game.sim.call({ cmd: "bot_shot", device: "${DEV_NAME[DEVICE]}", seed: ${seedBase} + ${n} })`)
    const input = bot.input
    await js(`window.__magnus.game.setClub(${JSON.stringify(input.setup.club)})`)
    await js(`window.__magnus.game.resetSetup()`)
    await js(`window.__magnus.game.nudgeAim(${((input.aim - s.aim) * 180) / Math.PI})`)
    await sleep(900)
    if (n === 0) await shot(`${tag}02-address`)
    else if (process.env.ADDR) await shot(`${tag}02-address-${n}`)
    const r = await swing(input.trace.samples)
    n++
    if (r.fault) {
      log("fault", r.fault)
      continue
    }
    const sh = r.shot
    const d = sh.prepared.delivered?.delivery
    shots.push({ club: d?.club, lie: s.ball.lie, speed_mph: d && Math.round(d.speed * 2.237), carry_yd: Math.round(sh.flight.carry_m * 1.0936), total_yd: Math.round(sh.flight.total_m * 1.0936), end: sh.outcome.end, latencyMs: Math.round(sh.latencyMs * 10) / 10 })
    log("shot", JSON.stringify(shots.at(-1)))
    await sleep(1200)
    if (n === 1) await shot(`${tag}03-readout`)
    await sleep(800)
    await enter()
  }
  return { shots, times }
}

async function playHole() {
  const seed = process.env.SEED ?? "7"
  if (process.env.CAREER_PRE) {
    // A career round: the script builds a save on /career, then follows its "Play round" link.
    await send("Page.navigate", { url: new URL("/career", baseUrl).href })
    await sleep(3000)
    // Started on a timer rather than awaited: the script ends by navigating away, and a
    // Runtime.evaluate still awaiting its promise then may never get an answer.
    await js(`setTimeout(() => { ${readFileSync(process.env.CAREER_PRE, "utf8")} }, 0); 0`).catch(() => {})
    await waitFor(`(() => { const s = ${STATE}; return s && s.phase !== "loading" && s.phase })()`, 120000)
    // Reopen the round with a real navigation: the save is in this profile now, and a
    // script-initiated navigation left the Enter key landing elsewhere.
    await send("Page.navigate", { url: await js("location.href") })
    await sleep(500)
    await waitFor(`(() => { const s = ${STATE}; return s && s.phase !== "loading" && s.phase })()`, 120000)
  } else await open(`seed=${seed}${process.env.Q ? "&" + process.env.Q : ""}`)
  if (process.env.REC) await startRec()
  const { shots: log2, times } = await botRound({ holes: Number(process.env.HOLES ?? Infinity) })
  await sleep(2500)
  // A weekly round is checked by the server as it ends; wait for the verdict before the capture.
  const NOTE = `document.getElementById("over-title")?.closest("section")?.querySelector("[role=status]")?.textContent ?? ""`
  await waitFor(`!(${NOTE}).includes("Checking")`, 60000).catch(() => {})
  await shot("04-round-over")
  if (process.env.TRACE_OUT) {
    const body = await js(`new Promise((ok, no) => { const q = indexedDB.open("magnus"); q.onerror = () => no(q.error); q.onsuccess = () => { const a = q.result.transaction("weekly").objectStore("weekly").getAll(); a.onsuccess = () => { const r = a.result.sort((x, y) => y.finished - x.finished)[0]; ok(r ? JSON.stringify({ week: r.week, check: r.check, trace: r.trace, claimed: r.card.scores, fingerprint: r.fingerprint }) : null) } } })`)
    if (!body) throw new Error("TRACE_OUT: this profile has no weekly round")
    writeFileSync(process.env.TRACE_OUT, body)
  }
  if (process.env.REC) await stopRec(process.env.REC)
  const save = process.env.CAREER_PRE
    ? await js(`new Promise((ok) => { const q = indexedDB.open("magnus"); q.onsuccess = () => { const r = q.result.transaction("careers").objectStore("careers").get(new URLSearchParams(location.search).get("career")); r.onsuccess = () => ok({ played: r.result.played, week: r.result.career.week }) } })`)
    : undefined
  const final = await js(`(() => { const s = ${STATE}; return { phase: s.phase, card: s.card, stats: s.stats, m: window.__magnus.m(), back: document.querySelector('a[href^="/career"], a[href^="/weekly"]')?.textContent ?? null, note: ${NOTE} } })()`)
  // AFTER=/path opens another page in this same profile (so it sees the round just saved),
  // captures it, and runs AFTER_JS there if given, capturing again.
  let after
  if (process.env.AFTER) {
    await send("Page.navigate", { url: new URL(process.env.AFTER, baseUrl).href })
    await waitFor(`document.readyState === "complete" && !!document.querySelector("main")`, 30000)
    await sleep(2500)
    await shot("05-after")
    if (process.env.AFTER_JS) {
      await js(process.env.AFTER_JS)
      await sleep(3000)
      await shot("06-after-action")
    }
    after = await js(`document.querySelector("main")?.innerText ?? ""`)
  }
  return { shots: log2, times, ...final, save, after }
}

// --- a season through the career screens ---------------------------------------------------------

/** Press an element the way a person does: scrolled into view, then a real mouse press and
 * release at its centre. */
async function press(expr, timeout = 30000) {
  await waitFor(`(() => { const e = ${expr}; if (!e || e.disabled) return false; e.scrollIntoView({ block: "center" }); return true })()`, timeout)
  await sleep(150)
  const b = await js(`(() => { const b = (${expr}).getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } })()`)
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: b.x, y: b.y, buttons: 0 })
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: b.x, y: b.y, button: "left", buttons: 1, clickCount: 1 })
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: b.x, y: b.y, button: "left", buttons: 0, clickCount: 1 })
}
/** The first element matching `sel` whose text starts with `text`. */
const withText = (sel, text) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}))`

const HUB = `(() => {
  const q = (sel, t) => [...document.querySelectorAll(sel)].find((e) => e.textContent.trim().startsWith(t))
  const play = q("main a", "Play round")
  const next = q("main button", "Skip to your next event") ?? q("main button", "Play out the season")
  const dlg = document.querySelector("[role=dialog]")
  const end = document.getElementById("end-title")
  const offer = document.getElementById("offer-title")
  if (!play && !next && !dlg && !end && !offer) return null
  return {
    meta: document.querySelector("main header p.nums")?.textContent ?? "",
    owed: document.getElementById("owed-title")?.textContent ?? null,
    play: play ? play.getAttribute("href") : null,
    ready: !!(next && !next.disabled),
    dialog: dlg ? (dlg.querySelector("h2")?.textContent ?? "dialog") : null,
    end: end ? end.textContent : null,
    offer: offer ? offer.textContent : null,
    status: document.querySelector("main > p[role=status]")?.textContent ?? "",
    money: [...document.querySelectorAll("main header dt")].find((d) => d.textContent === "Money")?.nextElementSibling?.textContent ?? "",
  }
})()`

/**
 * A scripted amateur season, start to end, through the career screens with real clicks. PLAN
 * says what to do with each event entered, in calendar order (comma-separated):
 *   all1       play round 1 on the course, every hole, then sim the rest of the event;
 *   pressure   play the pressure holes (16 to 18) of every round on the course;
 *   pressure1  play round 1's pressure holes, then sim the rest;
 *   sim        sim the whole event.
 * The player enters the next open event whenever the plan has one left, then skips to it. Once
 * the plan is spent, the rest of the season plays out.
 */
async function season() {
  const PLAN = (process.env.PLAN ?? "pressure1,sim,all1,pressure,sim,sim,sim,sim").split(",")
  const T0 = Date.now()
  const at = () => Math.round((Date.now() - T0) / 100) / 10
  const timeline = []
  const mark = (what, extra = {}) => {
    timeline.push({ s: at(), what, ...extra })
    log(what, JSON.stringify(extra))
  }
  const seasonOf = (meta) => Number(/season (\d+)/i.exec(meta)?.[1] ?? 0)
  const ready = () => waitFor(`(() => { const h = ${HUB}; return h && (h.ready || h.play || h.dialog || h.end || h.offer) && h })()`, 120000)

  await send("Page.navigate", { url: new URL("/career", baseUrl).href })
  await waitFor(`!!document.getElementById("golfer-name")`, 60000)
  await sleep(400)
  await press(`document.getElementById("golfer-name")`)
  await send("Input.insertText", { text: process.env.NAME ?? "Theo Lindqvist" })
  await press(withText("main button", "Start the career"))
  let h = await ready()
  const startMeta = h.meta
  mark("career started", { meta: h.meta, money: h.money })
  await sleep(600)
  await shot("01-calendar")
  const openAtStart = await js(`[...document.querySelectorAll("main table tbody tr")].filter((r) => r.querySelector("button[aria-label^='Enter the ']")).length`)
  const closedAtStart = await js(`[...document.querySelectorAll("main table tbody tr")].filter((r) => r.textContent.includes("Closed")).length`)

  const kinds = new Map()
  const tried = new Set()
  let planned = 0
  let rounds = 0
  let boards = 0
  let ended = null
  for (let guard = 0; guard < 300; guard++) {
    h = await ready()
    if (h.end) {
      ended = { exit: h.end }
      break
    }
    if (h.offer) {
      await shot("90-next-season")
      mark("next season offer", { focus: await js(`document.activeElement?.id ?? document.activeElement?.tagName`) })
      ended = { offer: true }
      break
    }
    if (h.dialog) {
      if (boards++ === 0) await shot("10-event-board")
      mark("event finished", { board: h.dialog, finish: await js(`document.querySelector("[role=dialog] p")?.textContent ?? ""`) })
      await press(withText("[role=dialog] button", "Done"))
      await waitFor(`!document.querySelector("[role=dialog]")`, 10000)
      continue
    }
    if (seasonOf(h.meta) > seasonOf(startMeta)) {
      ended = { season: seasonOf(h.meta) }
      break
    }
    if (h.play) {
      const u = new URL(h.play, baseUrl)
      const key = u.searchParams.get("event")
      const round = Number(u.searchParams.get("round"))
      const kind = kinds.get(key) ?? "pressure"
      if (round > 1 && (kind === "all1" || kind === "pressure1")) {
        const t = Date.now()
        await press(withText("main button", "Sim the rest"))
        await waitFor(`(() => { const h = ${HUB}; return h && !h.play })()`, 30000)
        mark("sim the rest", { key, from_round: round, ms: Date.now() - t })
        continue
      }
      await press(withText("main a", "Play round"))
      await waitFor(`(() => { const s = ${STATE}; return s && s.phase !== "loading" && s.phase })()`, 120000)
      const t = Date.now()
      const r = await botRound({ tag: `r${++rounds}-`, seedBase: 1000 + rounds * 100 })
      await waitFor(`[...document.querySelectorAll("[role=status]")].some((e) => e.textContent.startsWith("Saved"))`, 30000)
      await sleep(1500)
      await shot(`r${rounds}-round-over`)
      const note = await js(`[...document.querySelectorAll("[role=status]")].find((e) => e.textContent.startsWith("Saved"))?.textContent`)
      mark("round played", { key, round, kind, holes: r.times.length, strokes: r.shots.length, wall_s: Math.round((Date.now() - t) / 1000), per_hole: r.times, note })
      await press(withText("a", "Back to your career"))
      continue
    }
    if (planned < PLAN.length) {
      // The nearest open event not yet tried.
      const ev = await js(`(() => {
        const b = [...document.querySelectorAll("main table tbody button[aria-label^='Enter the ']")].find((x) => !${JSON.stringify([...tried])}.includes(x.getAttribute("aria-label")))
        return b ? { label: b.getAttribute("aria-label"), week: b.closest("tr").cells[0].textContent, cost: b.closest("tr").cells[2].textContent } : null
      })()`)
      if (ev) {
        tried.add(ev.label)
        const kind = PLAN[planned]
        const name = ev.label.replace(/^Enter the /, "")
        const before = await js(`(${HUB}).money`)
        await press(`document.querySelector(${JSON.stringify(`[aria-label="${ev.label}"]`)})`)
        const ok = await waitFor(`(() => { const t = document.querySelector(${JSON.stringify(`[aria-label="How you play the ${name}"]`)}); const h = ${HUB}; return t ? "entered" : h && h.status && h.status !== ${JSON.stringify(h.status)} ? "refused" : false })()`, 10000).catch(() => "refused")
        if (ok !== "entered") {
          mark("entry refused", { event: name, status: await js(`(${HUB}).status`) })
          continue
        }
        planned++
        const label = kind === "sim" ? "Sim the event" : kind === "all1" ? "Play every hole" : null
        if (label) {
          // By keyboard, as a keyboard player does: a mouse press on the first option can land on the
          // list's scroll arrow when the popup lines the current choice up with the trigger.
          const trigger = `document.querySelector(${JSON.stringify(`[aria-label="How you play the ${name}"]`)})`
          // The pointer is still where the Enter button was, which is where the list opens; park
          // it so hovering an option doesn't move the highlight under the keys.
          await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2, buttons: 0 })
          await js(`(${trigger}).focus()`)
          await key("ArrowDown", "ArrowDown", 40)
          // Earlier selects leave their closed lists in the document; only the open one counts.
          const OPTS = `[...document.querySelectorAll("[role=listbox]")].filter((l) => l.getClientRects().length && getComputedStyle(l).visibility !== "hidden").flatMap((l) => [...l.querySelectorAll("[role=option]")])`
          await waitFor(`${OPTS}.some((e) => e.hasAttribute("data-highlighted"))`, 5000)
          for (let i = 0; i < 6; i++) {
            const at = await js(`(() => { const o = ${OPTS}; return { want: o.findIndex((e) => e.textContent.trim().startsWith(${JSON.stringify(label)})), now: o.findIndex((e) => e.hasAttribute("data-highlighted")) } })()`)
            if (at.want === at.now) break
            await (at.want < at.now ? key("ArrowUp", "ArrowUp", 38) : key("ArrowDown", "ArrowDown", 40))
            await sleep(120)
          }
          await key("Enter", "Enter", 13, "\r")
          await waitFor(`(document.querySelector(${JSON.stringify(`[aria-label="How you play the ${name}"]`)})?.textContent ?? "").startsWith(${JSON.stringify(label)})`, 10000).catch(async (e) => {
            log("mode select failed", JSON.stringify(await js(`[...document.querySelectorAll("[role=option]")].map((o) => [o.textContent, o.hasAttribute("data-highlighted"), !!o.getClientRects().length])`)))
            throw e
          })
        }
        const href = await js(`(${HUB}).play`)
        const evKey = href ? new URL(href, baseUrl).searchParams.get("event") : null
        // The event's key is only in the play link; a later event's link appears in its week.
        kinds.set(evKey ?? `pending:${name}`, kind)
        if (!evKey) kinds.set(`name:${name}`, kind)
        mark("entered", { event: name, week: ev.week, cost: ev.cost, kind, money_before: before, money_after: await js(`(${HUB}).money`) })
        if (planned === 1) await shot("02-entered")
        continue
      }
    }
    // Nothing to enter: skip ahead (with nothing entered, the button plays out the season). A
    // plan entry's key is learned when its play link appears.
    const before = h.meta
    const t = Date.now()
    await press(`(${withText("main button", "Skip to your next event")}) ?? (${withText("main button", "Play out the season")})`)
    h = await waitFor(`(() => { const h = ${HUB}; return h && (h.meta !== ${JSON.stringify(before)} || h.play || h.dialog || h.end || h.offer) && h })()`, 120000)
    mark("skipped", { from: before.replace(/^.*?season/i, "season"), to: h.meta.replace(/^.*?season/i, "season"), ms: Date.now() - t, status: h.status })
    if (h.play) {
      const u = new URL(h.play, baseUrl)
      const key = u.searchParams.get("event")
      if (!kinds.has(key)) {
        // Match the play link to the plan entry by the owed panel's event name.
        const owed = h.owed ?? ""
        const hit = [...kinds.keys()].find((k) => k.startsWith("name:") && owed.startsWith(k.slice(5)))
        kinds.set(key, hit ? kinds.get(hit) : "pressure")
      }
    }
  }
  await sleep(800)
  await shot("91-season-end")
  await press(`[...document.querySelectorAll("[role=tab]")].find((t) => t.textContent === "News")`).catch(() => {})
  await sleep(500)
  await shot("92-news")
  const news = await js(`[...document.querySelectorAll("main ol li")].slice(0, 6).map((l) => l.textContent)`).catch(() => [])
  await press(`[...document.querySelectorAll("[role=tab]")].find((t) => t.textContent === "Results")`).catch(() => {})
  await sleep(500)
  await shot("93-results")
  await press(`[...document.querySelectorAll("[role=tab]")].find((t) => t.textContent === "Ranking")`).catch(() => {})
  await sleep(1500)
  await shot("94-ranking")
  return { wall_s: at(), start: startMeta, end: (await js(`(${HUB})`))?.meta ?? null, ended, openAtStart, closedAtStart, rounds, timeline, news }
}

async function effects() {
  await open(`seed=${process.env.SEED ?? "11"}`)
  await enter()
  await toAddress()
  const dev = DEVICE
  // Gamepad strokes are faster: a stick snaps back about three times faster than a mouse.
  const pace = dev === "gamepad" ? 0.4 : 1
  await js(`window.__magnus.game.setClub("Iron7")`)
  await js(`window.__magnus.game.setPractice(true)`)
  await sleep(300)
  const slow = await practiceSwing(synth({ downMs: 380 * pace, dt: dev === "mouse" ? 8 : 16.7 }))
  const fast = await practiceSwing(synth({ downMs: 250 * pace, dt: dev === "mouse" ? 8 : 16.7 }))
  const left = await practiceSwing(synth({ downMs: 300 * pace, dirDeg: -10, dt: dev === "mouse" ? 8 : 16.7 }))
  const right = await practiceSwing(synth({ downMs: 300 * pace, dirDeg: 10, dt: dev === "mouse" ? 8 : 16.7 }))
  await sleep(400)
  await shot(`effects-practice-${dev}`)
  await js(`window.__magnus.game.setPractice(false)`)
  // Face open to the path (setup face +5°, a straight stroke): the ball should start right
  // and curve right for a right-hander. Then the face closed.
  await js(`window.__magnus.game.setSetup("face_deg", 5)`)
  const open5 = await swing(synth({ downMs: 300 * pace, dt: dev === "mouse" ? 8 : 16.7 }))
  await shot(`effects-shot-${dev}`)
  await enter()
  await toAddress()
  await js(`window.__magnus.game.setClub("Iron7")`)
  await js(`window.__magnus.game.setSetup("face_deg", -5)`)
  const closed5 = await swing(synth({ downMs: 300 * pace, dt: dev === "mouse" ? 8 : 16.7 }))
  const pick = (p) => p && { device: p.device, speed_mph: p.delivery && Math.round(p.delivery.speed * 2.237 * 10) / 10, path_deg: p.delivery && Math.round(p.delivery.path_deg * 100) / 100, face_deg: p.delivery && Math.round(p.delivery.face_deg * 100) / 100, tempo: p.analysis.tempo }
  const pickShot = (r) =>
    r.shot
      ? { device: r.shot.device, face_deg: r.shot.prepared.delivered.delivery.face_deg, path_deg: r.shot.prepared.delivered.delivery.path_deg, start_deg: r.shot.prepared.launch.direction_deg, spin_axis_deg: r.shot.prepared.launch.spin_axis_deg, curve_m: r.shot.flight.curve_m, drift_m: r.shot.flight.drift_m, side_m: r.shot.flight.side_m, latencyMs: r.shot.latencyMs }
      : r
  const res = { device: dev, slow: pick(slow), fast: pick(fast), left: pick(left), right: pick(right), faceOpen: pickShot(open5), faceClosed: pickShot(closed5) }
  res.latencyParts = await js(`window.__magnus.m().latencyParts`)
  res.checks = {
    fasterStrokeMoreSpeed: res.fast.speed_mph > res.slow.speed_mph,
    strokeRightPathRight: res.right.path_deg > res.left.path_deg,
    openFaceCurvesRight: !!(res.faceOpen.curve_m > 0 && res.faceOpen.spin_axis_deg > 0),
    closedFaceCurvesLeft: !!(res.faceClosed.curve_m < 0 && res.faceClosed.spin_axis_deg < 0),
    devicesRead: [res.slow.device, res.faceOpen.device].every((d) => d === DEV_NAME[dev]),
  }
  return res
}

async function frame() {
  await open(`seed=${process.env.SEED ?? "7"}${process.env.Q ? "&" + process.env.Q : ""}`)
  await js(`(() => { window.__fr = []; let last = performance.now(); const f = (t) => { window.__fr.push(t - last); last = t; requestAnimationFrame(f) }; requestAnimationFrame(f) })()`)
  await send("Performance.enable", { timeDomain: "timeTicks" })
  const metrics = async () => Object.fromEntries((await send("Performance.getMetrics")).result.metrics.map((m) => [m.name, m.value]))
  const sample = async (ms) => {
    await js(`window.__fr.length = 0`)
    const m0 = await metrics()
    await sleep(ms)
    const m1 = await metrics()
    const r = await js(`(() => {
      const a = window.__fr.slice(1).sort((x, y) => x - y), n = a.length, mean = a.reduce((s, x) => s + x, 0) / n
      const m = window.__magnus.m(), c = document.querySelector("canvas")
      return { frames: n, meanMs: +mean.toFixed(2), p95Ms: +a[Math.floor(n * 0.95)].toFixed(2), maxMs: +a[n - 1].toFixed(2), fps: +(1000 / mean).toFixed(1),
        gpuMs: m.gpuMs == null ? null : +m.gpuMs.toFixed(2), ratio: m.ratio == null ? null : +m.ratio.toFixed(2), backend: m.backend, buffer: c ? [c.width, c.height] : null }
    })()`)
    // Main-thread busy time per frame (all tasks, and script alone), from Chrome's own counters.
    r.mainMs = +(((m1.TaskDuration - m0.TaskDuration) * 1000) / r.frames).toFixed(2)
    r.scriptMs = +(((m1.ScriptDuration - m0.ScriptDuration) * 1000) / r.frames).toFixed(2)
    return r
  }
  // Dynamic resolution settles in the first seconds; measure after it.
  await sleep(4000)
  const overview = await sample(5000)
  await enter()
  await toAddress()
  await sleep(3000)
  const address = await sample(5000)
  const bot = await js(`window.__magnus.game.sim.call({ cmd: "bot_shot", device: "${DEV_NAME[DEVICE]}", seed: 1000 })`)
  const s = await js(`(() => { const s = ${STATE}; return { aim: s.aim } })()`)
  await js(`window.__magnus.game.setClub(${JSON.stringify(bot.input.setup.club)})`)
  await js(`window.__magnus.game.resetSetup()`)
  await js(`window.__magnus.game.nudgeAim(${((bot.input.aim - s.aim) * 180) / Math.PI})`)
  await sleep(600)
  await stroke(bot.input.trace.samples)
  await waitFor(`${STATE}.phase !== "address"`, 20000)
  await sleep(300)
  const flight = await sample(4000)
  const physics = await js(`(() => { const a = window.__magnus.m().physics.slice().sort((x, y) => x - y); const n = a.length; return n ? { frames: n, meanMs: +(a.reduce((s, x) => s + x, 0) / n).toFixed(3), p95Ms: +a[Math.floor(n * 0.95)].toFixed(3), maxMs: +a[n - 1].toFixed(3) } : null })()`)
  const latencies = await js(`window.__magnus.m().latencies`)
  return { width: W, height: H, dpr: Number(process.env.DPR ?? 1), overview, address, flight, physics, latencies }
}

/** The golfer's key positions, with the motion clock stopped so each capture is exact. */
async function poses() {
  await open(`seed=${process.env.SEED ?? "7"}${process.env.Q ? "&" + process.env.Q : ""}`)
  await enter()
  await toAddress()
  await sleep(2600)
  // GREEN=n moves the ball onto the green n metres short of the pin, to frame a putt.
  if (process.env.GREEN) {
    await js(`(async () => { const g = window.__magnus.game; const s = g.s; const pin = s.pin; const n = ${Number(process.env.GREEN)}
      const a = Math.atan2(pin[1] - s.hole.ball.p[1], pin[0] - s.hole.ball.p[0])
      s.hole.ball = { p: [pin[0] - n * Math.cos(a), pin[1] - n * Math.sin(a)], lie: "Green", surface: "Green" }
      await g.toAddress(false); return "ok" })()`)
    await sleep(2600)
  }
  const clubs = (process.env.CLUBS ?? "Driver,Iron7,Putter").split(",")
  const out = []
  for (const club of clubs) {
    await js(`window.__magnus.game.setClub(${JSON.stringify(club)})`)
    await sleep(1500)
    const putt = club === "Putter"
    const top = putt ? 26 : 150
    const phases = [
      ["address", { phase: "address", theta: 0, top: 0 }],
      ["top", { phase: "back", theta: top, top }],
      ["down", { phase: "down", theta: top * 0.45, top }],
      ["impact", { phase: "follow", theta: 0, top }],
      ["finish", { phase: "follow", theta: putt ? -top : -150, top }],
    ]
    for (const [name, m] of phases) {
      await js(`(() => { const g = window.__magnus.game.world.golfer; g.motion.update = () => false; g.motion.m = { path: 0, face: 0, settle: 1, ...${JSON.stringify(m)} }; g.dirty = true })()`)
      await sleep(250)
      await shot(`${club}-${name}`)
    }
    out.push(club)
  }
  return { clubs: out }
}

async function sounds() {
  await open(`seed=${process.env.SEED ?? "11"}`)
  // Nothing may start before the player's first key or press.
  const before = await js(`window.__magnus.game.sound.running`)
  await enter()
  await toAddress()
  // Each strike rendered offline and measured: a thin iron should ring higher and longer than a
  // clean one, a fat one should be duller (more low end, lower centroid), and a driver should
  // ring longer than an iron. WAV=dir also writes each one and a joined strikes.wav.
  const base = { clubMph: 92, ballMph: 123, toe: 0, high: 0, thin: false, fatM: 0, attackDeg: -4.5, lie: "Fairway" }
  const cases = [
    ["iron7-centre", { ...base, club: "Iron7" }],
    ["iron7-thin", { ...base, club: "Iron7", thin: true, high: -0.018, ballMph: 112 }],
    ["iron7-fat", { ...base, club: "Iron7", fatM: 0.03, ballMph: 95 }],
    ["iron7-toe", { ...base, club: "Iron7", toe: 0.022, ballMph: 113 }],
    ["iron7-shank", { ...base, club: "Iron7", toe: -0.03, ballMph: 90 }],
    ["iron7-deep-rough", { ...base, club: "Iron7", lie: "DeepRough", ballMph: 110 }],
    ["driver-centre", { ...base, club: "Driver", clubMph: 115, ballMph: 171, attackDeg: -0.9, lie: "Tee" }],
    ["driver-toe", { ...base, club: "Driver", clubMph: 115, ballMph: 160, toe: 0.02, attackDeg: -0.9, lie: "Tee" }],
    ["sandwedge-bunker", { ...base, club: "SandWedge", clubMph: 70, ballMph: 40, fatM: 0.05, lie: "BunkerClean" }],
    ["putter", { ...base, club: "Putter", clubMph: 5, ballMph: 6, attackDeg: 1, lie: "Green" }],
  ]
  const wavDir = process.env.WAV
  if (wavDir) mkdirSync(wavDir, { recursive: true })
  const table = {}
  for (const [name, st] of cases) {
    await js(`window.__magnus.game.sound.render(${JSON.stringify(st)}, ${!!wavDir}).then((r) => { window.__snd = r })`)
    const r = await waitFor(`window.__snd`, 20000, 50)
    await js(`window.__snd = null`)
    if (wavDir && r.wav) writeFileSync(join(wavDir, `${name}.wav`), Buffer.from(r.wav, "base64"))
    table[name] = { centroidHz: Math.round(r.centroidHz), ringMs: Math.round(r.ringMs), lowShare: Math.round(r.lowShare * 1000) / 1000, peak: Math.round(r.peak * 1000) / 1000 }
  }
  if (wavDir) {
    // One file, each strike then a beat of silence, in the table's order.
    const list = cases.map(([n]) => `file '${join(wavDir, `${n}.wav`)}'\nfile '${join(wavDir, "gap.wav")}'`).join("\n")
    execFileSync("/opt/homebrew/bin/ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", "0.5", "-c:a", "pcm_s16le", join(wavDir, "gap.wav")])
    writeFileSync(join(wavDir, "list.txt"), list)
    execFileSync("/opt/homebrew/bin/ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(wavDir, "list.txt"), "-c:a", "pcm_s16le", join(wavDir, "strikes.wav")])
  }
  // A real stroke through the page: the gesture starts the context, the swing logs a strike,
  // and the ball's landing logs by surface.
  await js(`window.__magnus.game.setClub("Iron7")`)
  const r = await swing(synth({ downMs: 300, dt: 8 }))
  await sleep(4000)
  const fmt = `(e) => e.kind + ": " + e.detail + " (" + e.gain.toFixed(2) + ")"`
  const live = await js(`(() => { const s = window.__magnus.game.sound; s.applaud(1); return { running: s.running, level: s.level, log: s.log.map(${fmt}) } })()`)
  // Free play has no gallery (above, silent); a 150-strong one applauds.
  live.applause = await js(`(() => { const s = window.__magnus.game.sound; s.gallery = 150; s.applaud(0.8); return s.log.slice(-1).map(${fmt}) })()`)
  const t = table
  return {
    table,
    shot: r.shot ? { speed_mph: Math.round(r.shot.prepared.delivered.delivery.speed * 22.37) / 10, outcome: r.shot.outcome } : r,
    runningBeforeGesture: before,
    live,
    checks: {
      thinRingsLonger: t["iron7-thin"].ringMs > t["iron7-centre"].ringMs * 2.5,
      thinIsBrighter: t["iron7-thin"].centroidHz > t["iron7-centre"].centroidHz,
      fatIsDuller: t["iron7-fat"].centroidHz < t["iron7-centre"].centroidHz,
      toeRingsLonger: t["iron7-toe"].ringMs > t["iron7-centre"].ringMs,
      driverLouderAndBrighterThanIron: t["driver-centre"].peak > t["iron7-centre"].peak && t["driver-centre"].centroidHz > t["iron7-centre"].centroidHz,
      driverToeDullerAndLonger: t["driver-toe"].centroidHz < t["driver-centre"].centroidHz && t["driver-toe"].ringMs > t["driver-centre"].ringMs,
      roughMufflesTheClick: t["iron7-deep-rough"].peak < t["iron7-centre"].peak * 0.75 && t["iron7-deep-rough"].centroidHz < t["iron7-centre"].centroidHz,
      startedOnGesture: live.running && !before,
      strikeLogged: live.log.some((l) => l.startsWith("strike:") && !l.endsWith("(0.00)")),
      landingLogged: live.log.some((l) => l.startsWith("ball:")),
      galleryApplauds: live.applause.some((l) => l.startsWith("applause:") && !l.endsWith("(0.00)")),
      nobodyWatchingIsSilent: !live.log.some((l) => l.startsWith("applause:")),
    },
  }
}

/** The turf up close: the ball on each surface in LIES, at address and in the lie view. */
async function grassLies() {
  await open(`seed=${process.env.SEED ?? "7"}${process.env.Q ? "&" + process.env.Q : ""}`)
  await enter()
  await toAddress()
  await sleep(2600)
  await shot("tee-address")
  const out = {}
  for (const want of (process.env.LIES ?? "Rough,DeepRough,FirstCut,Fairway").split(",")) {
    // Walk out sideways from the line at a few distances until the ball and the ground 2 m
    // around it are all the surface wanted.
    const at = await js(`(async () => {
      const g = window.__magnus.game, s = g.s, T = g.world.terrain, b = s.hole.ball.p, pin = s.pin
      const a = Math.atan2(pin[1] - b[1], pin[0] - b[0]), c = Math.cos(a), n = Math.sin(a)
      const is = (x, z) => T.surfaceAt(x, z) === ${JSON.stringify(want)}
      // The first cut is a band a few metres wide, so it gets a smaller clear ring.
      const r = ${want === "FirstCut" ? 0.6 : 2}
      for (const along of [150, 120, 180, 90, 210, 60, 240, 30]) for (const side of [1, -1]) for (let o = 0; o < 70; o += 0.25) {
        const x = b[0] + c * along - n * o * side, z = b[1] + n * along + c * o * side
        if (is(x, z) && is(x + r, z) && is(x - r, z) && is(x, z + r) && is(x, z - r)) {
          s.hole.ball = { p: [x, z], lie: ${JSON.stringify({ Waste: "Hardpan", Bunker: "BunkerClean" }[want] ?? want)}, surface: ${JSON.stringify(want)} }
          await g.toAddress(false)
          return [Math.round(x * 10) / 10, Math.round(z * 10) / 10]
        }
      }
      return null })()`)
    out[want] = at
    if (!at) continue
    await js(`window.__magnus.game.setClub("Iron7")`)
    await sleep(2800)
    out[want] = { at, stance: await js(`(() => { const c = window.__magnus.state().caddie; return c && { stance: c.stance, line: c.line } })()`) }
    await shot(`${want}-address`)
    await js(`window.__magnus.game.setLook("lie")`)
    await sleep(2400)
    await shot(`${want}-lie`)
    await js(`window.__magnus.game.setLook(null)`)
  }
  return { lies: out }
}

/** The reads and the help on screen, at each difficulty (see the header). */
async function reads() {
  await open(`seed=${process.env.SEED ?? "7"}${process.env.Q ? "&" + process.env.Q : ""}`)
  await enter()
  await toAddress()
  const G = "window.__magnus.game"
  const plate = `(document.querySelector('section[aria-label="Shot"]')?.innerText ?? "").replace(/\\s+/g, " ")`
  const status = `[...document.querySelectorAll("[role=status]")].map((e) => e.innerText.trim()).filter(Boolean)`
  const view = `(() => { const w = ${G}.world; return { trail: w.aim.group.visible, trailPts: w.aim.pts.length, preview: w.preview.group.visible, previewPts: w.preview.pts.length, slope: w.slope.group.visible, slopeDots: w.slope.count, plate: ${plate}, status: ${status} } })()`
  const out = {}
  for (const d of ["learn", "amateur", "tour"]) {
    await js(`${G}.setDifficulty("${d}")`)
    await sleep(2400)
    await shot(`tee-${d}`)
    out[`tee-${d}`] = await js(view)
  }
  // Play the hole for real (the scripted golfer's strokes through the real input path) until the
  // ball is on the putting surface, so the read and the putt are of the sim's own ball.
  await js(`${G}.setDifficulty("amateur")`)
  out.approach = []
  for (let k = 0; k < 6; k++) {
    const s = await js(`(() => { const s = ${STATE}; return { aim: s.aim, ball: s.hole.ball } })()`)
    if (s.ball.surface === "Green" || s.ball.surface === "Fringe") break
    const bot = await js(`${G}.sim.call({ cmd: "bot_shot", device: "${DEV_NAME[DEVICE]}", seed: ${Number(process.env.BOTSEED ?? 2000) + k} })`)
    await js(`${G}.setClub(${JSON.stringify(bot.input.setup.club)})`)
    await js(`${G}.resetSetup()`)
    await js(`${G}.nudgeAim(${((bot.input.aim - s.aim) * 180) / Math.PI})`)
    await sleep(400)
    const r = await swing(bot.input.trace.samples)
    out.approach.push({ club: bot.input.setup.club, end: r.shot?.outcome.end, next: r.shot?.outcome.next?.surface, fault: r.fault })
    await sleep(1200)
    await enter()
    await waitFor(`${STATE}.phase === "address" || ${STATE}.phase === "holed"`, 30000)
    if ((await js(`${STATE}.phase`)) === "holed") throw new Error("holed before the green: try another SEED")
  }
  await toAddress()
  await sleep(2600)
  for (const d of ["learn", "amateur", "tour"]) {
    await js(`${G}.setDifficulty("${d}")`)
    await sleep(1800)
    await shot(`green-${d}`)
    out[`green-${d}`] = await js(view)
  }
  await js(`${G}.setDifficulty("amateur")`)
  out.puttRead = await js(`${STATE}.puttRead && (({ line, distance_m, rise_m, aim_off_m, plays_like_m, holes }) => ({ line, distance_m, rise_m, aim_off_m, plays_like_m, holes }))(${STATE}.puttRead)`)
  for (const look of ["crouch", "line"]) {
    await js(`${G}.setLook("${look}")`)
    await sleep(2600)
    await shot(`look-${look}`)
    out[`look-${look}`] = await js(`(() => ({ look: ${STATE}.look, lineRead: ${STATE}.lineRead, status: ${status}, golfer: ${G}.world.golfer.group.visible }))()`)
  }
  await js(`${G}.setLook(null)`)
  await sleep(1500)
  // Practice putts the way a player finds the pace: stroke, read "pace N ft", adjust, until it
  // matches the caddie's "hit it like N feet". Then that stroke, along the caddie's line, is
  // the putt.
  const read = await js(`${STATE}.puttRead`)
  const s0 = await js(`(() => { const s = ${STATE}; return { aim: s.aim } })()`)
  await js(`${G}.nudgeAim(${((read.aim - s0.aim) * 180) / Math.PI})`)
  // Learn's preview along the caddie's line: it should drop.
  await js(`${G}.setDifficulty("learn")`)
  await sleep(1800)
  await shot("green-learn-aimed")
  out["green-learn-aimed"] = await js(`(() => { const p = ${G}.world.preview.pts, pin = ${STATE}.pin, e = p[p.length - 1]; return { pts: p.length, endToPin_m: e ? +Math.hypot(e.x - pin[0], e.z - pin[1]).toFixed(3) : null } })()`)
  await js(`${G}.setDifficulty("amateur")`)
  await sleep(600)
  await js(`${G}.setPractice(true)`)
  await sleep(600)
  const tries = []
  let lo = 0.05
  let hi = 1.2
  let b = 0.35
  for (let i = 0; i < 8; i++) {
    const pr = await practiceSwing(synth({ b, tempo: 2, downMs: 380 }))
    const pace = await js(`${STATE}.practiceSwings[0].pace_m`)
    tries.push({ b: +b.toFixed(3), tempo: +pr.analysis.tempo.toFixed(2), pace_m: pace === null ? null : +pace.toFixed(2) })
    if (pace === null) break
    if (Math.abs(pace - read.plays_like_m) < 0.15) break
    if (pace < read.plays_like_m) lo = b
    else hi = b
    b = (lo + hi) / 2
  }
  out.practice = { want_m: +read.plays_like_m.toFixed(2), tries }
  await sleep(400)
  await shot("practice-putt")
  await js(`${G}.setPractice(false)`)
  await sleep(300)
  // While it rolls: the ball's centre over the turf, which should be one radius (21.35 mm).
  await js(`(() => { window.__lift = []; const g = ${G}, w = g.world, T = w.terrain
    const tick = () => { const s = g.s; if (s.phase === "flight") { const p = w.ball.mesh.position; window.__lift.push(p.y - T.heightAt(p.x, p.z)) }
      if (s.phase === "address" || s.phase === "flight") requestAnimationFrame(tick) }
    requestAnimationFrame(tick) })()`)
  const r = await swing(synth({ b, tempo: 2, downMs: 380 }))
  const lift = await js(`(() => { const a = window.__lift.slice().sort((x, y) => x - y); return a.length ? { frames: a.length, minMm: +(a[0] * 1000).toFixed(2), medianMm: +(a[a.length >> 1] * 1000).toFixed(2), maxMm: +(a[a.length - 1] * 1000).toFixed(2) } : null })()`)
  out.putt = { club: r.shot?.prepared.delivered?.delivery.club, outcome: r.shot?.outcome ?? r, lift }
  await sleep(600)
  await shot("putt-result")
  return out
}

/** The yardage book (see the header). */
async function book() {
  await open(`seed=${process.env.SEED ?? "7"}${process.env.Q ? "&" + process.env.Q : ""}`)
  await enter()
  await toAddress()
  const G = "window.__magnus.game"
  const phone = W < 640
  const read = `(() => { const d = document.querySelector('[role=dialog]'); if (!d) return null
    const svg = d.querySelector('svg[role=img]'), r = svg && svg.getBoundingClientRect()
    const bar = svg && [...svg.querySelectorAll('path')].find((p) => /^M12 [\\d.]+v4h/.test(p.getAttribute('d') || ''))
    const facts = [...d.querySelectorAll('[role=tabpanel] dl, [role=tabpanel] p')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim())
    return { title: d.querySelector('h2')?.innerText, tab: d.querySelector('[role=tab][aria-selected=true]')?.innerText,
      svg: svg && { label: svg.getAttribute('aria-label'), w: Math.round(r.width), h: Math.round(r.height), paths: svg.querySelectorAll('path').length,
        labels: [...svg.querySelectorAll('text')].map((t) => t.textContent) },
      scaleBarPx: bar ? +bar.getAttribute('d').match(/h([\\d.]+)/)[1] : null, facts,
      focus: (() => { const a = document.activeElement; return a ? (a.getAttribute('role') || a.tagName) + ':' + (a.innerText || a.getAttribute('aria-label') || '').trim().slice(0, 20) : null })(),
      scrolls: d.scrollHeight > d.clientHeight, spill: d.scrollWidth > d.clientWidth } })()`
  const openBook = async () => {
    if (phone) {
      await js(`[...document.querySelectorAll('button')].find((b) => b.innerText.includes('Club and setup')).click()`)
      await waitFor(`!![...document.querySelectorAll('[role=dialog] button')].find((b) => b.innerText.includes('Yardage book'))`, 5000)
      await sleep(400)
      await js(`[...document.querySelectorAll('[role=dialog] button')].find((b) => b.innerText.includes('Yardage book')).click()`)
    } else {
      await js("document.activeElement && document.activeElement.blur()")
      await key("b", "KeyB", 66, "b")
    }
    await waitFor(`${STATE}.book && ${STATE}.yardage && !!document.querySelector('[role=dialog] svg[role=img]')`, 15000)
    await sleep(600)
  }
  const closeBook = async (via = "Escape") => {
    if (via === "b") await key("b", "KeyB", 66, "b")
    else await key("Escape", "Escape", 27)
    await waitFor(`!(${STATE}).book && !document.querySelector('[role=dialog]')`, 5000)
    await sleep(300)
  }
  const tab = async (name) => {
    await js(`(() => { const t = [...document.querySelectorAll('[role=dialog] [role=tab]')].find((t) => t.innerText.trim() === ${JSON.stringify(name)}); t.focus(); t.click() })()`)
    await sleep(500)
  }
  const out = { phone }
  for (const d of ["learn", "amateur", "tour"]) {
    await js(`${G}.setDifficulty("${d}")`)
    await sleep(1200)
    await openBook()
    await shot(`book-tee-hole-${d}`)
    out[`tee-hole-${d}`] = await js(read)
    await tab("Green")
    await shot(`book-tee-green-${d}`)
    out[`tee-green-${d}`] = await js(read)
    await closeBook(d === "amateur" ? "b" : "Escape")
    if (d === "amateur") out.closedWithB = await js(`(() => { const s = ${STATE}; return { book: s.book, held: ${G}.input.held, dialog: !!document.querySelector('[role=dialog]') } })()`)
  }
  out.bookMs = await js(`(async () => { const g = ${G}, t = performance.now(); const b = await g.sim.call({ cmd: "book", course: g.course.id, hole: ${STATE}.hole.number }); return { ms: +(performance.now() - t).toFixed(1), kb: +(JSON.stringify(b).length / 1024).toFixed(1) } })()`)
  await js(`${G}.setDifficulty("amateur")`)
  await sleep(800)
  // Space held with the book open, from wherever focus is and from the page itself: no swing.
  await openBook()
  const before = await js(`${STATE}.shots.length`)
  for (const blur of [false, true]) {
    if (blur) await js("document.activeElement && document.activeElement.blur()")
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " })
    await sleep(1100)
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 })
    await sleep(1200)
  }
  out.spaceWhileOpen = await js(`(() => { const s = ${STATE}; return { book: s.book, phase: s.phase, swinging: s.swinging, newShots: s.shots.length - ${before}, live: s.live.length, held: ${G}.input.held } })()`)
  await closeBook()
  out.afterEscape = await js(`(() => { const s = ${STATE}; return { book: s.book, held: ${G}.input.held, enabled: ${G}.input.enabled, focus: document.activeElement && (document.activeElement.innerText || document.activeElement.tagName) } })()`)
  // The scripted golfer plays to the green, reading the book before the second shot.
  out.approach = []
  for (let k = 0; k < 6; k++) {
    const s = await js(`(() => { const s = ${STATE}; return { aim: s.aim, ball: s.hole.ball } })()`)
    if (s.ball.surface === "Green" || s.ball.surface === "Fringe") break
    if (k === 1) {
      await openBook()
      await shot("book-approach-hole")
      out["approach-hole"] = await js(read)
      await tab("Green")
      await shot("book-approach-green")
      out["approach-green"] = await js(read)
      await closeBook()
    }
    const bot = await js(`${G}.sim.call({ cmd: "bot_shot", device: "${DEV_NAME[DEVICE]}", seed: ${Number(process.env.BOTSEED ?? 2000) + k} })`)
    await js(`${G}.setClub(${JSON.stringify(bot.input.setup.club)})`)
    await js(`${G}.resetSetup()`)
    await js(`${G}.nudgeAim(${((bot.input.aim - s.aim) * 180) / Math.PI})`)
    await sleep(400)
    const r = await swing(bot.input.trace.samples)
    out.approach.push({ club: bot.input.setup.club, end: r.shot?.outcome.end, next: r.shot?.outcome.next?.surface, fault: r.fault })
    await sleep(1200)
    await enter()
    await waitFor(`${STATE}.phase === "address" || ${STATE}.phase === "holed"`, 30000)
    if ((await js(`${STATE}.phase`)) === "holed") throw new Error("holed before the green: try another SEED")
  }
  await toAddress()
  await sleep(1500)
  for (const d of ["learn", "amateur", "tour"]) {
    await js(`${G}.setDifficulty("${d}")`)
    await sleep(1200)
    await openBook()
    await shot(`book-green-${d}`)
    out[`green-${d}`] = await js(read)
    await closeBook()
  }
  return out
}

// --- keyboard: every control reached and named; every overlay closes on Escape -----------------

/** What the page offers the Tab key: focusable, shown, not inert, in the tab order. A radio group
 * is one stop, at its checked radio. */
const TABBABLE = `[...document.querySelectorAll("a[href],button,input,select,textarea,summary,[tabindex]")].filter((e) =>
  e.tabIndex >= 0 && !e.disabled && e.getClientRects().length && getComputedStyle(e).visibility !== "hidden" && !e.closest("[inert],[aria-hidden=true]") &&
  !(e.type === "radio" && !e.checked && document.querySelector('input[type=radio][name="' + e.name + '"]:checked')))`

/** The focused element, its name (aria-label, aria-labelledby, its label, else its text), and
 * whether it draws a ring. */
const FOCUSED = `(() => {
  const e = document.activeElement
  if (!e || e === document.body || e.id === "__top") return { el: "body" }
  const st = getComputedStyle(e)
  const ring = (st.outlineStyle !== "none" && parseFloat(st.outlineWidth) > 0) || st.boxShadow !== "none"
  const by = e.getAttribute("aria-labelledby")
  const name = e.getAttribute("aria-label") || (by ? by.split(/\\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ") : "") || e.labels?.[0]?.textContent || e.textContent || e.title || ""
  return { el: e.tagName.toLowerCase() + (e.id ? "#" + e.id : ""), kbd: e.dataset.kbd ?? null, role: e.getAttribute("role") || undefined,
    name: name.trim().replace(/\\s+/g, " ").slice(0, 48), ring, inDialog: !!e.closest("[role=dialog]") }
})()`
const SHOWN = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].some((l) => l.getClientRects().length && getComputedStyle(l).visibility !== "hidden")`
const LISTBOX = SHOWN("[role=listbox]")
const MENU = SHOWN("[role=menu]")
const DIALOG = SHOWN("[role=dialog]")

/** Tab from the top of the page until focus leaves it. Every control must be reached, named and
 * ringed; focus must never drop to the page while controls remain. */
async function tabWalk(page) {
  const want = await js(`(() => {
    document.querySelectorAll("[data-kbd]").forEach((e) => delete e.dataset.kbd)
    const t = ${TABBABLE}
    t.forEach((e, i) => (e.dataset.kbd = String(i)))
    const top = document.createElement("span")
    top.id = "__top"
    top.tabIndex = -1
    document.body.prepend(top)
    top.focus({ preventScroll: true })
    return t.length
  })()`)
  const stops = []
  for (let i = 0; i < want + 8; i++) {
    await key("Tab", "Tab", 9)
    await sleep(40)
    const s = await js(FOCUSED)
    if (s.el === "body") break
    if (s.kbd != null && stops.some((x) => x.kbd === s.kbd)) break
    stops.push(s)
    if (i === 1) await shot(`kbd-${page.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`)
  }
  await js(`document.getElementById("__top")?.remove()`)
  const reached = stops.map((s) => s.kbd).filter((k) => k != null)
  const missed = await js(`[...document.querySelectorAll("[data-kbd]")].filter((e) => !${JSON.stringify(reached)}.includes(e.dataset.kbd)).map((e) => (e.getAttribute("aria-label") || e.textContent || e.tagName).trim().slice(0, 40))`)
  const r = {
    page,
    controls: want,
    stops: stops.length,
    missed,
    nameless: stops.filter((s) => !s.name).map((s) => s.el),
    noRing: stops.filter((s) => !s.ring).map((s) => s.name || s.el),
  }
  r.ok = !missed.length && !r.nameless.length && !r.noRing.length
  log("tab walk", JSON.stringify(r))
  return { ...r, names: stops.map((s) => s.name) }
}

/** Open an overlay from the keyboard, Tab inside it, then press Escape: it must close and give
 * focus back to its trigger. A dialog must also hold focus while open. */
async function escapeCheck(name, trigger, openKeys, isOpen, { back = trigger } = {}) {
  if (trigger) await js(`(${trigger}).focus()`)
  for (const k of openKeys) await key(...k)
  const opened = await waitFor(isOpen, 8000).then(() => true, () => false)
  await sleep(350)
  const first = await js(FOCUSED)
  let held = null
  if (isOpen === DIALOG) {
    held = true
    for (let i = 0; i < 8; i++) {
      await key("Tab", "Tab", 9)
      await sleep(40)
      if (!(await js(FOCUSED)).inDialog) held = false
    }
  }
  await shot(`esc-${name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`)
  await key("Escape", "Escape", 27)
  const closed = await waitFor(`!(${isOpen})`, 5000).then(() => true, () => false)
  await sleep(300)
  const now = await js(FOCUSED)
  const focusBack = back ? await js(`document.activeElement === (${back})`) : now.el !== "body"
  const r = { overlay: name, opened, focusIn: first.el !== "body" ? first.name || first.el : null, focusHeld: held, closed, focusBack, focusNow: now.name || now.el }
  r.ok = opened && closed && focusBack && held !== false
  log("escape", JSON.stringify(r))
  return r
}

/** Choose an option in an open-by-keyboard select, the way a keyboard player does. */
async function chooseByKeys(trigger, label) {
  await js(`(${trigger}).focus()`)
  await key("ArrowDown", "ArrowDown", 40)
  const OPTS = `[...document.querySelectorAll("[role=listbox]")].filter((l) => l.getClientRects().length && getComputedStyle(l).visibility !== "hidden").flatMap((l) => [...l.querySelectorAll("[role=option]")])`
  await waitFor(`${OPTS}.some((e) => e.hasAttribute("data-highlighted"))`, 5000)
  for (let i = 0; i < 8; i++) {
    const at = await js(`(() => { const o = ${OPTS}; return { want: o.findIndex((e) => e.textContent.trim().startsWith(${JSON.stringify(label)})), now: o.findIndex((e) => e.hasAttribute("data-highlighted")) } })()`)
    if (at.want === at.now) break
    await (at.want < at.now ? key("ArrowUp", "ArrowUp", 38) : key("ArrowDown", "ArrowDown", 40))
    await sleep(120)
  }
  await key("Enter", "Enter", 13, "\r")
  await waitFor(`((${trigger})?.textContent ?? "").startsWith(${JSON.stringify(label)})`, 10000)
}

/** Keyboard only: walk every page, start and run a career, and close every overlay with Escape.
 * With a GPU (GPU=1 or GL=1) it also walks the course's HUD, opens its overlays, and swings with
 * Space. Point it at the site root. */
async function keys() {
  const walks = []
  const overlays = []
  const go = async (path, ready) => {
    await send("Page.navigate", { url: new URL(path, baseUrl).href })
    await waitFor(ready, 60000)
    await sleep(700)
  }
  const btn = (text, sel = "main button") => withText(sel, text)
  const enterKey = async (expr) => {
    await js(`(${expr}).focus()`)
    await key("Enter", "Enter", 13, "\r")
  }

  for (const [path, ready] of [
    ["/", `!!document.querySelector("main h1")`],
    ["/weekly", `!!document.querySelector("main h1")`],
    ["/account", `!!document.querySelector("main h1")`],
    ["/privacy", `!!document.querySelector("main h1")`],
    ["/no-such-page", `!!document.querySelector("main h1")`],
  ]) {
    await go(path, ready)
    walks.push(await tabWalk(path))
  }

  // The career, start to a finished event, by keyboard alone.
  await go("/career", `!!document.getElementById("golfer-name")`)
  walks.push(await tabWalk("/career: new career"))
  overlays.push(await escapeCheck("country select", `document.getElementById("golfer-country")`, [["ArrowDown", "ArrowDown", 40]], LISTBOX))
  await js(`document.getElementById("golfer-name").focus()`)
  await send("Input.insertText", { text: "Ada Kerr" })
  await enterKey(btn("Start the career"))
  await waitFor(`!!${btn("Play out the season")}`, 30000)
  await sleep(600)
  walks.push(await tabWalk("/career: hub, schedule"))
  const tabs = await js(`[...document.querySelectorAll("[role=tab]")].map((t) => t.textContent.trim())`)
  for (let i = 1; i < tabs.length; i++) {
    await js(`[...document.querySelectorAll("[role=tab]")].find((t) => t.getAttribute("aria-selected") === "true").focus()`)
    await key("ArrowRight", "ArrowRight", 39)
    await key("Enter", "Enter", 13, "\r")
    await waitFor(`[...document.querySelectorAll("[role=tab]")].find((t) => t.getAttribute("aria-selected") === "true")?.textContent.trim() === ${JSON.stringify(tabs[i])}`, 5000)
    await sleep(300)
    walks.push(await tabWalk(`/career: hub, ${tabs[i].toLowerCase()}`))
  }
  await js(`[...document.querySelectorAll("[role=tab]")].find((t) => t.textContent.trim() === ${JSON.stringify(tabs[0])}).focus()`)
  await key("Enter", "Enter", 13, "\r")
  await sleep(300)
  // Enter two events: the first to sim, so skipping to the second shows the first's board.
  const enterBtn = `document.querySelector("main table tbody button[aria-label^='Enter the ']")`
  const first = await js(`(${enterBtn}).getAttribute("aria-label").replace(/^Enter the /, "")`)
  await enterKey(enterBtn)
  const mode = `document.querySelector(${JSON.stringify(`[aria-label="How you play the ${first}"]`)})`
  await waitFor(`!!${mode}`, 10000)
  overlays.push(await escapeCheck("event mode select", mode, [["ArrowDown", "ArrowDown", 40]], LISTBOX))
  await chooseByKeys(mode, "Sim the event")
  await enterKey(enterBtn)
  await waitFor(`document.querySelectorAll("main table tbody [aria-label^='How you play the ']").length >= 2`, 10000)
  walks.push(await tabWalk("/career: hub, two entries"))
  // Skipping stops on the first entry's week; playing that week out sims the event and opens its board.
  const playOut = btn("Play out week")
  await enterKey(btn("Skip to your next event"))
  await waitFor(`(${playOut})?.textContent.trim() !== "Play out week 1"`, 20000)
  await sleep(300)
  overlays.push(await escapeCheck("event board", playOut, [["Enter", "Enter", 13, "\r"]], DIALOG))
  await shot("kbd-after-board")

  if (process.env.GPU || process.env.GL) {
    const W_ = W
    await go(`/play?seed=${process.env.SEED ?? "7"}`, `(() => { const s = ${STATE}; return s && s.phase === "overview" })()`)
    walks.push(await tabWalk("/play: overview"))
    await enter()
    await toAddress()
    await sleep(500)
    walks.push(await tabWalk("/play: address"))
    const menu = `document.querySelector("[aria-label=Menu]")`
    overlays.push(await escapeCheck("game menu", menu, [["Enter", "Enter", 13, "\r"]], MENU))
    // How to swing opens from the menu; when it closes, focus goes back to the menu button.
    await js(`(${menu}).focus()`)
    await key("Enter", "Enter", 13, "\r")
    await waitFor(MENU, 5000)
    await sleep(200)
    for (let i = 0; i < 10; i++) {
      if (await js(`(document.activeElement?.textContent ?? "").trim().startsWith("How to swing")`)) break
      await key("ArrowDown", "ArrowDown", 40)
      await sleep(80)
    }
    overlays.push(await escapeCheck("how to swing", null, [["Enter", "Enter", 13, "\r"]], DIALOG, { back: menu }))
    await js("document.activeElement && document.activeElement.blur()")
    overlays.push(await escapeCheck("yardage book", null, [["b", "KeyB", 66, "b"]], DIALOG, { back: null }))
    if (W_ < 640) {
      const sheetBtn = `[...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-haspopup") === "dialog" && b.getClientRects().length && b.querySelector(".nums"))`
      overlays.push(await escapeCheck("setup sheet", sheetBtn, [["Enter", "Enter", 13, "\r"]], DIALOG))
    }
    // The keyboard swing: hold Space for the backswing, release to swing.
    await js("document.activeElement && document.activeElement.blur()")
    const before = await js(`${STATE}.shots.length`)
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " })
    await sleep(900)
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 })
    await waitFor(`${STATE}.shots.length > ${before}`, 20000)
    await waitFor(`${STATE}.phase === "result"`, 60000)
    await sleep(800)
    await shot("kbd-space-swing")
    const sw = await js(`(() => { const r = ${STATE}.lastShot; const d = r.prepared.delivered?.delivery; return { device: r.trace.device, club: d?.club, clubMph: d && Math.round(d.speed * 2.237 * 10) / 10, carryYd: Math.round(r.finish.result.flight.carry_m * 1.0936), end: r.finish.outcome.end } })()`).catch((e) => ({ error: String(e) }))
    overlays.push({ overlay: "space swing", ...sw, ok: sw.device === "Keyboard" })
    log("space swing", JSON.stringify(sw))
  }

  const failed = [...walks, ...overlays].filter((x) => !x.ok).map((x) => x.page ?? x.overlay)
  return { ok: !failed.length, failed, walks, overlays }
}

async function load() {
  await send("Network.enable")
  await send("Network.setCacheDisabled", { cacheDisabled: true })
  await send("Network.emulateNetworkConditions", { offline: false, latency: 20, downloadThroughput: (50e6 / 8) | 0, uploadThroughput: (10e6 / 8) | 0 })
  const t0 = performance.now()
  await send("Page.navigate", { url: baseUrl })
  await waitFor(`(() => { const s = ${STATE}; return s && s.phase === "overview" })()`, 120000, 50)
  const tOverview = performance.now() - t0
  await enter()
  await waitFor(`(() => { const s = ${STATE}; return s && s.phase === "address" && window.__magnus.game.input.enabled })()`, 30000, 50)
  const tSwing = performance.now() - t0
  const bytes = net.bytes
  const byType = {}
  for (const r of net.requests) byType[r.type] = (byType[r.type] ?? 0) + r.bytes
  const big = [...net.requests].sort((a, b) => b.bytes - a.bytes).slice(0, 8).map((r) => ({ url: r.url.replace(/^https?:\/\/[^/]+/, ""), kb: Math.round(r.bytes / 1024) }))
  return { msToHoleReady: Math.round(tOverview), msToFirstSwing: Math.round(tSwing), bytesBeforeFirstShot: bytes, mb: Math.round((bytes / 1e6) * 100) / 100, byType, biggest: big }
}

try {
  let out
  if (scenario === "hole") out = await playHole()
  else if (scenario === "effects") out = await effects()
  else if (scenario === "load") out = await load()
  else if (scenario === "frame") out = await frame()
  else if (scenario === "pose") out = await poses()
  else if (scenario === "sound") out = await sounds()
  else if (scenario === "grass") out = await grassLies()
  else if (scenario === "reads") out = await reads()
  else if (scenario === "book") out = await book()
  else if (scenario === "season") out = await season()
  else if (scenario === "keys") out = await keys()
  else throw new Error(`unknown scenario ${scenario}`)
  console.log(JSON.stringify({ ...out, console: consoleLog }, null, 1))
  done(0)
} catch (e) {
  console.error(e)
  try {
    await shot("error")
    console.error("state:", JSON.stringify(await js(`(() => { const s = ${STATE}; return s && { phase: s.phase, error: s.error, fault: s.fault, stage: s.stage } })()`)))
  } catch {}
  done(1)
}
