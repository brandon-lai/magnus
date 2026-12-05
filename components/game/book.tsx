"use client"

import * as React from "react"
import type { Game, GameState } from "@/game/play"
import { onGreen } from "@/game/play"
import type { Book, P2, Surface } from "@/game/types"
import { CLUB_LABEL, CLUB_SHORT } from "@/game/types"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"
import { ft, yd } from "./format"

/*
 * The yardage book: the hole from the ball to the green, and the green's contours, drawn from
 * the same fields the ball plays on (crates/sim/src/book.rs). The yardages are the ones a player
 * paces or reads off a sprinkler head, so they show at every difficulty; the slope arrows are an
 * aid, so Tour draws the green as the Rules allow it to be carried (Interpretation 4.3a/1):
 * contours, no larger than 3/8 inch to 5 yards, on a page no larger than 4¼ × 7 inches.
 */

const YD = 0.9144
/** 3/8 inch to 5 yards, in CSS pixels (96 to the inch): 36 px to 4.572 m. */
const RULES_PX_PER_M = 36 / (5 * YD)
/** 4¼ × 7 inches, in CSS pixels. */
const RULES_PAGE: P2 = [408, 672]
/** Arcs around the middle of the green, yards: a course's painted plates. */
const ARCS_YD = [100, 150, 200, 250, 300]
/** Hazards worth a number: ahead of the ball, short of 25 m past the green, within 45 m of the line. */
const HAZARD_PAST_M = 25
const HAZARD_WIDE_M = 45
const HAZARD_LABELS = 6
const PAD = 16
const OUTER: Record<string, string> = { links: "Fescue", heathland: "Heather", desert: "Desert" }

const ink = (step: number) => `var(--graphite-${step})`
const PLATE = ink(925)
const CHALK = ink(100)

type Axes = { o: P2; u: P2; r: P2 }
type Frame = Axes & { s: number; x0: number; y0: number }
type Box = [number, number, number, number]

/** Along the line of play and across it (+ right), from the frame's origin. */
function ac(f: Axes, p: P2): P2 {
  const dx = p[0] - f.o[0]
  const dz = p[1] - f.o[1]
  return [dx * f.u[0] + dz * f.u[1], dx * f.r[0] + dz * f.r[1]]
}

function axes(o: P2, u: P2): Axes {
  return { o, u, r: [-u[1], u[0]] }
}

/** The line of play runs up the page: a rotation, never a mirror (x east and z south, so
 * (−u.z, u.x) is the player's right). */
function fit(f: Axes, [aMin, aMax, cMin, cMax]: Box, w: number, h: number, sMax = Infinity): Frame {
  const s = Math.min(sMax, (h - 2 * PAD) / (aMax - aMin), (w - 2 * PAD) / (cMax - cMin))
  return { ...f, s, x0: w / 2 - ((cMin + cMax) / 2) * s, y0: h / 2 + ((aMin + aMax) / 2) * s }
}

function px(f: Frame, p: P2): P2 {
  const [a, c] = ac(f, p)
  return [f.x0 + c * f.s, f.y0 - a * f.s]
}

function path(f: Frame, pts: P2[], closed = true) {
  let out = ""
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = px(f, pts[i])
    out += `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`
  }
  return closed && pts.length ? out + "Z" : out
}

function extent(f: Axes, pts: P2[], box: Box = [Infinity, -Infinity, Infinity, -Infinity]): Box {
  for (const p of pts) {
    const [a, c] = ac(f, p)
    box = [Math.min(box[0], a), Math.max(box[1], a), Math.min(box[2], c), Math.max(box[3], c)]
  }
  return box
}

const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1])

function inside(p: P2, poly: P2[]) {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]
    const [xj, zj] = poly[j]
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) c = !c
  }
  return c
}

/** Where a ray from `o` along unit `d` crosses the polygon's edges, nearest first. */
function crossings(o: P2, d: P2, poly: P2[]) {
  const ts: number[] = []
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j]
    const e: P2 = [poly[i][0] - a[0], poly[i][1] - a[1]]
    const den = d[0] * e[1] - d[1] * e[0]
    if (Math.abs(den) < 1e-12) continue
    const w: P2 = [a[0] - o[0], a[1] - o[1]]
    const t = (w[0] * e[1] - w[1] * e[0]) / den
    const k = (w[0] * d[1] - w[1] * d[0]) / den
    if (t >= 0 && k >= 0 && k < 1) ts.push(t)
  }
  return ts.sort((x, y) => x - y)
}

type Hazard = { kind: "Bunker" | "Water"; pts: P2[]; reach: number; carry: number; side: "left" | "right" | "across" }

/** Bunkers and water in play from the ball, with the yards to reach and to carry each. */
function hazards(b: Book, ball: P2, gc: P2): Hazard[] {
  const L = dist(ball, gc)
  if (L < 1) return []
  const v: P2 = [(gc[0] - ball[0]) / L, (gc[1] - ball[1]) / L]
  const line = axes(ball, v)
  const out: Hazard[] = []
  const take = (kind: Hazard["kind"], pts: P2[]) => {
    if (pts.length < 3 || inside(ball, pts)) return
    let ma = 0
    let mc = 0
    let reach = Infinity
    let carry = 0
    let left = false
    let right = false
    for (const q of pts) {
      const [a, c] = ac(line, q)
      ma += a / pts.length
      mc += c / pts.length
      const d = dist(ball, q)
      reach = Math.min(reach, d)
      carry = Math.max(carry, d)
      if (c < 0) left = true
      else right = true
    }
    if (ma <= 0 || reach <= 5 || ma >= L + HAZARD_PAST_M || Math.abs(mc) >= HAZARD_WIDE_M) return
    out.push({ kind, pts, reach, carry, side: left && right ? "across" : left ? "left" : "right" })
  }
  b.bunkers.forEach((p) => take("Bunker", p))
  b.water.forEach((w) => !w.sea && take("Water", w.pts))
  return out.sort((x, y) => x.reach - y.reach)
}

/** A round scale-bar length (yards) between about 40 and 130 px. */
function scaleYards(s: number) {
  for (const n of [5, 10, 25, 50, 100, 200]) if (n * YD * s >= 40) return n
  return 200
}

const SIDES = ["back", "back-right", "right", "front-right", "front", "front-left", "left", "back-left"]

/** A downhill direction in the page's words: back is away from the tee. */
function sideWord(f: Axes, fall: P2) {
  const a = fall[0] * f.u[0] + fall[1] * f.u[1]
  const c = fall[0] * f.r[0] + fall[1] * f.r[1]
  const deg = (Math.atan2(c, a) * 180) / Math.PI
  return SIDES[(Math.round(deg / 45) + 8) % 8]
}

function useBox<T extends HTMLElement>() {
  const ref = React.useRef<T>(null)
  const [box, setBox] = React.useState<P2>([0, 0])
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    // client sizes, not getBoundingClientRect: the dialog opens through a scale transform.
    const read = () => setBox((b) => (b[0] === el.clientWidth && b[1] === el.clientHeight ? b : [el.clientWidth, el.clientHeight]))
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, box] as const
}

/** Text with a knockout in the plate's colour, so it reads over any ground. */
function Label({ x, y, children, anchor = "middle", size = 12 }: { x: number; y: number; children: React.ReactNode; anchor?: "start" | "middle" | "end"; size?: number }) {
  return (
    <text
      x={x}
      y={y}
      textAnchor={anchor}
      dominantBaseline="middle"
      className="nums font-bold"
      fontSize={size}
      strokeWidth={3}
      strokeLinejoin="round"
      style={{ fill: CHALK, stroke: PLATE, paintOrder: "stroke" }}
    >
      {children}
    </text>
  )
}

/** The page's hatches, after the book's own legend: stipple off the mown ground, sand, straw, waves. */
function Patterns({ id }: { id: string }) {
  return (
    <defs>
      <pattern id={`${id}-outer`} width={6} height={6} patternUnits="userSpaceOnUse">
        <circle cx={1.5} cy={1.5} r={0.8} style={{ fill: ink(700) }} />
        <circle cx={4.5} cy={4.5} r={0.8} style={{ fill: ink(700) }} />
      </pattern>
      <pattern id={`${id}-sand`} width={3} height={3} patternUnits="userSpaceOnUse">
        <circle cx={1} cy={1} r={0.55} style={{ fill: ink(500) }} />
      </pattern>
      <pattern id={`${id}-straw`} width={5} height={5} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1={0} y1={0} x2={0} y2={5} strokeWidth={1} style={{ stroke: ink(700) }} />
      </pattern>
      <pattern id={`${id}-waste`} width={9} height={9} patternUnits="userSpaceOnUse">
        <circle cx={2} cy={3} r={0.9} style={{ fill: ink(600) }} />
        <circle cx={6.5} cy={7.5} r={0.9} style={{ fill: ink(600) }} />
      </pattern>
      <pattern id={`${id}-tufts`} width={10} height={10} patternUnits="userSpaceOnUse">
        <path d="M2 6l1.5-3 1.5 3M6.5 10l1.5-3 1.5 3" fill="none" strokeWidth={0.9} style={{ stroke: ink(700) }} />
      </pattern>
      <pattern id={`${id}-waves`} width={8} height={5} patternUnits="userSpaceOnUse">
        <path d="M0 3q2-2 4 0t4 0" fill="none" strokeWidth={0.9} style={{ stroke: ink(600) }} />
      </pattern>
    </defs>
  )
}

const AREA: Partial<Record<Surface, string>> = { PineStraw: "straw", Waste: "waste", DeepRough: "tufts" }

/** Everything but the green's detail: shared by both pages. */
function Ground({ f, b, s, id, w, h }: { f: Frame; b: Book; s: GameState; id: string; w: number; h: number }) {
  const trees = (s.info?.trees ?? []).filter((t) => {
    const [x, y] = px(f, [t.x, t.z])
    const r = t.r * f.s
    return x > -r && x < w + r && y > -r && y < h + r
  })
  return (
    <>
      <rect width={w} height={h} fill={`url(#${id}-outer)`} />
      <path d={b.rough.map((l) => path(f, l)).join("")} fillRule="evenodd" style={{ fill: PLATE, stroke: ink(700) }} strokeWidth={1} />
      {b.areas.map((a, i) =>
        AREA[a.surface] ? <path key={i} d={path(f, a.pts)} fill={`url(#${id}-${AREA[a.surface]})`} /> : null,
      )}
      {b.water.map((wt, i) => (
        <g key={i}>
          <path d={path(f, wt.pts)} style={{ fill: ink(950) }} />
          <path d={path(f, wt.pts)} fill={`url(#${id}-waves)`} strokeWidth={1} style={{ stroke: ink(600) }} />
        </g>
      ))}
      <path d={b.fairways.map((l) => path(f, l)).join("")} fillRule="evenodd" strokeWidth={1} style={{ fill: ink(850), stroke: ink(400) }} />
      {b.tees.map((t, i) => (
        <path key={i} d={path(f, t)} strokeWidth={1} style={{ fill: ink(800), stroke: ink(500) }} />
      ))}
      <path d={path(f, b.collar)} strokeWidth={1} style={{ fill: ink(800), stroke: ink(500) }} />
      <path d={path(f, b.green)} strokeWidth={1.25} style={{ fill: ink(750), stroke: CHALK }} />
      {b.bunkers.map((p, i) => (
        <g key={i}>
          <path d={path(f, p)} style={{ fill: ink(850) }} />
          <path d={path(f, p)} fill={`url(#${id}-sand)`} strokeWidth={1} style={{ stroke: ink(300) }} />
        </g>
      ))}
      {trees.map((t, i) => {
        const [x, y] = px(f, [t.x, t.z])
        return <circle key={i} cx={x} cy={y} r={Math.max(1.5, t.r * f.s)} strokeWidth={1} style={{ fill: ink(850), stroke: ink(600) }} />
      })}
      <path d={path(f, b.bounds)} fill="none" strokeWidth={1.5} strokeDasharray="0.5 4" strokeLinecap="round" style={{ stroke: ink(400) }} />
    </>
  )
}

function Ball({ f, p }: { f: Frame; p: P2 }) {
  const [x, y] = px(f, p)
  return <circle cx={x} cy={y} r={4} fill="none" strokeWidth={1.75} style={{ stroke: CHALK }} />
}

function Pin({ f, p, size = 1 }: { f: Frame; p: P2; size?: number }) {
  const [x, y] = px(f, p)
  const hgt = 14 * size
  const flag = `M${x} ${y - hgt}l${7 * size} ${2.5 * size}l${-7 * size} ${2.5 * size}Z`
  return (
    <g strokeLinejoin="round">
      {/* a knockout in the plate’s colour, so the flag reads over contours and arrows */}
      <g strokeWidth={3.5} style={{ fill: PLATE, stroke: PLATE }}>
        <circle cx={x} cy={y} r={2.5 * size} />
        <line x1={x} y1={y} x2={x} y2={y - hgt} />
        <path d={flag} />
      </g>
      <g style={{ fill: CHALK, stroke: CHALK }}>
        <circle cx={x} cy={y} r={2.5 * size} stroke="none" />
        <line x1={x} y1={y} x2={x} y2={y - hgt} strokeWidth={1.25} />
        <path d={flag} stroke="none" />
      </g>
    </g>
  )
}

function ScaleBar({ f, h }: { f: Frame; h: number }) {
  const n = scaleYards(f.s)
  const len = n * YD * f.s
  const y = h - 12
  return (
    <g strokeWidth={1.25} style={{ stroke: ink(300) }}>
      <rect x={6} y={y - 12} width={len + 50} height={18} rx={3} stroke="none" style={{ fill: PLATE }} />
      <path d={`M12 ${y - 4}v4h${len.toFixed(1)}v-4`} fill="none" />
      <Label x={18 + len} y={y - 2} anchor="start" size={11}>
        {n} yd
      </Label>
    </g>
  )
}

type Placed = [number, number, number, number]
const overlaps = (a: Placed, b: Placed) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]

function HolePlan({ b, s, id, w, h }: { b: Book; s: GameState; id: string; w: number; h: number }) {
  const hs = s.hole!
  const ball = hs.ball.p
  const gc = s.info!.green_c
  const base = axes(ball, b.axis)
  let box = extent(base, b.collar, [0, 0, 0, 0])
  const reachA: [number, number] = [Math.min(0, box[0]) - 10, Math.max(0, box[1]) + 14]
  const corridor = b.fairways.flat().filter((p) => {
    const a = ac(base, p)[0]
    return a >= reachA[0] && a <= reachA[1]
  })
  box = extent(base, corridor, box)
  box = [Math.min(box[0], reachA[0]), Math.max(box[1], reachA[1]), box[2] - 12, box[3] + 12]
  if (box[1] - box[0] < 60) {
    const m = (box[0] + box[1]) / 2
    box = [m - 30, m + 30, box[2], box[3]]
  }
  const f = fit(base, box, w, h)
  const toGreen = dist(ball, gc)
  const back: P2 = toGreen > 1 ? [(ball[0] - gc[0]) / toGreen, (ball[1] - gc[1]) / toGreen] : [-b.axis[0], -b.axis[1]]
  const club = s.setup.club
  const carry = club === "Putter" ? null : s.caddie?.clubs.find((c) => c.club === club) ?? null
  const hz = hazards(b, ball, gc)

  const placed: Placed[] = []
  const place = (x: number, y: number, text: string, anchor: "start" | "middle" | "end") => {
    const wd = text.length * 7.2 + 4
    const x0 = anchor === "start" ? x : anchor === "end" ? x - wd : x - wd / 2
    const r: Placed = [x0, y - 8, x0 + wd, y + 8]
    if (r[0] < 2 || r[2] > w - 2 || r[1] < 2 || r[3] > h - 2 || placed.some((p) => overlaps(p, r))) return false
    placed.push(r)
    return true
  }
  const [bx, by] = px(f, ball)
  placed.push([bx - 6, by - 6, bx + 6, by + 6])

  const arcs = ARCS_YD.map((n) => n * YD).filter((R) => R < toGreen - 5)
  const clubArc = (() => {
    if (!carry) return null
    const R = carry.still_m
    const pts: P2[] = []
    for (let i = 0; i <= 24; i++) {
      const t = s.aim + ((i / 24 - 0.5) * 50 * Math.PI) / 180
      pts.push([ball[0] + R * Math.cos(t), ball[1] + R * Math.sin(t)])
    }
    const tip: P2 = [ball[0] + R * Math.cos(s.aim), ball[1] + R * Math.sin(s.aim)]
    return { pts, tip, text: `${CLUB_SHORT[club]} ${yd(R)}` }
  })()

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Plan of hole ${hs.number}, from your ball to the green`} className="block">
      <Patterns id={id} />
      <defs>
        <clipPath id={`${id}-mown`}>
          <path d={b.rough.map((l) => path(f, l)).join("")} clipRule="evenodd" />
        </clipPath>
      </defs>
      <Ground f={f} b={b} s={s} id={id} w={w} h={h} />
      <g clipPath={`url(#${id}-mown)`} fill="none" strokeWidth={1} strokeDasharray="4 3" style={{ stroke: ink(500) }}>
        {arcs.map((R) => {
          const [x, y] = px(f, gc)
          return <circle key={R} cx={x} cy={y} r={R * f.s} />
        })}
      </g>
      {clubArc && (
        <g fill="none" style={{ stroke: CHALK }}>
          <path d={path(f, [ball, clubArc.tip], false)} strokeWidth={1} strokeDasharray="2 3" />
          <path d={path(f, clubArc.pts, false)} strokeWidth={1.75} />
        </g>
      )}
      <Pin f={f} p={s.pin!} size={0.8} />
      <Ball f={f} p={ball} />
      {clubArc &&
        (() => {
          const [x, y] = px(f, clubArc.tip)
          const ly = y - 12
          return place(x, ly, clubArc.text, "middle") ? (
            <Label x={x} y={ly}>
              {clubArc.text}
            </Label>
          ) : null
        })()}
      {arcs.map((R) => {
        const [x, y] = px(f, [gc[0] + back[0] * R, gc[1] + back[1] * R])
        const text = String(Math.round(R / YD))
        return place(x, y, text, "middle") ? (
          <Label key={R} x={x} y={y} size={11}>
            {text}
          </Label>
        ) : null
      })}
      {hz.slice(0, HAZARD_LABELS).map((z, i) => {
        const pts = z.pts.map((p) => px(f, p))
        const xs = pts.map((p) => p[0])
        const ys = pts.map((p) => p[1])
        const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
        const cx = (x0 + x1) / 2
        const cy = (y0 + y1) / 2
        const text = `${yd(z.reach)}–${yd(z.carry)}`
        type Spot = [number, number, "start" | "middle" | "end"]
        // Beside the hazard on its outer side first; then nudged up or down that side (with a
        // leader back to it); then under or over it.
        const out: Spot[] =
          z.side === "left"
            ? [[x0 - 5, cy, "end"], [x0 - 7, cy - 14, "end"], [x0 - 7, cy + 14, "end"]]
            : z.side === "right"
              ? [[x1 + 5, cy, "start"], [x1 + 7, cy - 14, "start"], [x1 + 7, cy + 14, "start"]]
              : []
        const spots: Spot[] = [...out, [cx, y1 + 9, "middle"], [cx, y0 - 9, "middle"]]
        const k = spots.findIndex(([x, y, a]) => place(x, y, text, a))
        if (k < 0) return null
        const [x, y, anchor] = spots[k]
        const lead = (k === 1 || k === 2) && out.length > 0
        return (
          <g key={i}>
            {lead && (
              <line
                x1={anchor === "end" ? x + 1 : x - 1}
                y1={y + (k === 1 ? 5 : -5)}
                x2={anchor === "end" ? x0 - 1 : x1 + 1}
                y2={cy}
                strokeWidth={0.75}
                style={{ stroke: ink(300) }}
              />
            )}
            <Label x={x} y={y} anchor={anchor} size={11}>
              {text}
            </Label>
          </g>
        )
      })}
      <ScaleBar f={f} h={h} />
    </svg>
  )
}

function GreenPlan({ b, s, id, w, h }: { b: Book; s: GameState; id: string; w: number; h: number }) {
  const hs = s.hole!
  const gc = s.info!.green_c
  const base = axes(gc, b.axis)
  const c = extent(base, b.collar)
  const box: Box = [c[0] - 2, c[1] + 2, c[2] - 2, c[3] + 2]
  const tour = s.difficulty === "tour"
  const f = tour
    ? fit(base, box, Math.min(w, RULES_PAGE[0]), Math.min(h, RULES_PAGE[1]), RULES_PX_PER_M)
    : fit(base, box, w, h)
  // Tour's page is centred in the box; fit() centred it in the smaller page, so shift it.
  if (tour) {
    f.x0 += (w - Math.min(w, RULES_PAGE[0])) / 2
    f.y0 += (h - Math.min(h, RULES_PAGE[1])) / 2
  }
  const k = (v: number) => Math.round(v / b.contour_m)
  const cell = 2 * YD * f.s
  const ball = hs.ball.p
  const [bx, by] = px(f, ball)
  const ballShown = bx > 0 && bx < w && by > 0 && by < h
  const [hx, hy] = px(f, b.high)
  const [lx, ly] = px(f, b.low)
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Contours of the green on hole ${hs.number}, every ${Math.round(b.contour_m * 100)} cm`} className="block">
      <Patterns id={id} />
      <defs>
        <clipPath id={`${id}-collar`}>
          <path d={path(f, b.collar)} />
        </clipPath>
      </defs>
      <Ground f={f} b={b} s={s} id={id} w={w} h={h} />
      <g clipPath={`url(#${id}-collar)`} fill="none" strokeLinejoin="round">
        {b.contours.map((ct, i) => {
          const heavy = ((k(ct.h) % 4) + 4) % 4 === 0
          return (
            <path key={i} d={path(f, ct.pts, ct.closed)} strokeWidth={heavy ? 1 : 0.75} style={{ stroke: ink(heavy ? 400 : 500) }} />
          )
        })}
      </g>
      {!tour && (
        <g fill="none" strokeWidth={1} strokeLinecap="round" strokeLinejoin="round" style={{ stroke: ink(300) }}>
          {b.arrows.map((a, i) => {
            // none over the hole itself: the flag marks it
            if (a.slope <= 0 || dist(a.p, s.pin!) < 1.2) return null
            const len = Math.min(1, Math.max(0.3, a.slope / 0.035)) * cell * 0.8
            const [x, y] = px(f, a.p)
            const fa = a.fall[0] * f.u[0] + a.fall[1] * f.u[1]
            const fc = a.fall[0] * f.r[0] + a.fall[1] * f.r[1]
            const dx = fc
            const dy = -fa
            const x1 = x - (dx * len) / 2
            const y1 = y - (dy * len) / 2
            const x2 = x + (dx * len) / 2
            const y2 = y + (dy * len) / 2
            const hl = Math.min(4, len * 0.45)
            const hx1 = x2 - hl * (dx * 0.82 - dy * 0.57)
            const hy1 = y2 - hl * (dy * 0.82 + dx * 0.57)
            const hx2 = x2 - hl * (dx * 0.82 + dy * 0.57)
            const hy2 = y2 - hl * (dy * 0.82 - dx * 0.57)
            return (
              <path
                key={i}
                d={`M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}M${hx1.toFixed(1)} ${hy1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}L${hx2.toFixed(1)} ${hy2.toFixed(1)}`}
              />
            )
          })}
        </g>
      )}
      <Label x={hx} y={hy} size={11}>
        H
      </Label>
      <Label x={lx} y={ly} size={11}>
        L
      </Label>
      <Pin f={f} p={s.pin!} size={1.3} />
      {ballShown && <Ball f={f} p={ball} />}
      <ScaleBar f={f} h={h} />
      <Label x={w / 2} y={h - 9} size={11}>
        Front
      </Label>
    </svg>
  )
}

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="nums text-right font-bold">{children}</dd>
    </div>
  )
}

function Swatch({ kind }: { kind: "fairway" | "rough" | "outer" | "bunker" | "water" | "trees" | "ob" | "arc" }) {
  const box = { fairway: [850, 400], rough: [925, 700], outer: [925, 700], bunker: [850, 300], water: [950, 600], trees: [850, 600] } as const
  return (
    <svg width={18} height={12} aria-hidden className="shrink-0">
      {kind === "ob" ? (
        <line x1={2} y1={6} x2={16} y2={6} strokeWidth={1.5} strokeDasharray="0.5 4" strokeLinecap="round" style={{ stroke: ink(400) }} />
      ) : kind === "arc" ? (
        <line x1={1} y1={6} x2={17} y2={6} strokeWidth={1} strokeDasharray="4 3" style={{ stroke: ink(500) }} />
      ) : kind === "trees" ? (
        <circle cx={9} cy={6} r={5} strokeWidth={1} style={{ fill: ink(box.trees[0]), stroke: ink(box.trees[1]) }} />
      ) : (
        <>
          <rect x={0.5} y={0.5} width={17} height={11} rx={2} strokeWidth={1} style={{ fill: ink(box[kind][0]), stroke: ink(box[kind][1]) }} />
          {kind === "outer" && [3, 7.5, 12, 16].map((x) => <circle key={x} cx={x - 0.5} cy={x % 2 ? 4 : 8} r={0.8} style={{ fill: ink(700) }} />)}
          {kind === "bunker" && [3, 6, 9, 12, 15].map((x) => <circle key={x} cx={x} cy={x % 2 ? 4 : 8} r={0.55} style={{ fill: ink(500) }} />)}
        </>
      )}
    </svg>
  )
}

function Legend({ s }: { s: GameState }) {
  const rows: [Parameters<typeof Swatch>[0]["kind"], string][] = [
    ["fairway", "Fairway"],
    ["rough", "Rough"],
    ["outer", OUTER[s.course.style] ?? "Outer ground"],
    ["bunker", "Bunker"],
    ["water", "Water"],
    ["trees", "Trees"],
    ["ob", "Out of bounds"],
    ["arc", "Yards to the middle of the green"],
  ]
  return (
    <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs text-muted-foreground" aria-label="Key">
      {rows.map(([k, t]) => (
        <li key={k} className={cn("flex items-center gap-2", k === "arc" && "col-span-2")}>
          <Swatch kind={k} />
          {t}
        </li>
      ))}
    </ul>
  )
}

function HoleFacts({ b, s }: { b: Book; s: GameState }) {
  const hs = s.hole!
  const ball = hs.ball.p
  const gc = s.info!.green_c
  const L = dist(ball, gc)
  const on = inside(ball, b.green)
  const ts = L > 0.5 ? crossings(ball, [(gc[0] - ball[0]) / L, (gc[1] - ball[1]) / L], b.green) : []
  const toPin = dist(ball, s.pin!)
  const club = s.setup.club
  const read = club === "Putter" ? null : s.caddie?.clubs.find((c) => c.club === club) ?? null
  const hz = hazards(b, ball, gc)
  return (
    <div className="grid content-start gap-4">
      <section aria-labelledby="book-from-ball">
        <h3 id="book-from-ball" className="mb-1 text-sm font-bold">
          From your ball
        </h3>
        <dl className="divide-y text-sm">
          {on ? (
            <Fact term="On the green">{`${ft(toPin)} ft to the pin`}</Fact>
          ) : (
            <>
              {ts.length > 0 && <Fact term="Front">{yd(ts[0])}</Fact>}
              <Fact term="Middle">{yd(L)}</Fact>
              {ts.length > 0 && <Fact term="Back">{yd(ts[ts.length - 1])}</Fact>}
              <Fact term="Pin">{yd(toPin)}</Fact>
            </>
          )}
        </dl>
      </section>
      {read && (
        <p className="text-sm">
          Your {CLUB_LABEL[club].toLowerCase()} carries <span className="nums font-bold">{yd(read.still_m)}</span> in still air
          {s.caddieSpeaks && read.today_m !== null ? (
            <>
              , and plays <span className="nums font-bold">{yd(read.today_m)}</span> today
            </>
          ) : null}
          .
        </p>
      )}
      {hz.length > 0 && (
        <section aria-labelledby="book-hazards">
          <h3 id="book-hazards" className="mb-1 text-sm font-bold">
            Hazards in play
          </h3>
          <dl className="divide-y text-sm">
            {hz.slice(0, HAZARD_LABELS).map((z, i) => (
              <Fact key={i} term={`${z.kind}, ${z.side === "across" ? "across the line" : z.side}`}>
                {`${yd(z.reach)} to ${yd(z.carry)}`}
              </Fact>
            ))}
          </dl>
          <p className="mt-1 text-xs text-muted-foreground">Yards from your ball to reach each one, then to carry it.</p>
        </section>
      )}
      <Legend s={s} />
    </div>
  )
}

function GreenFacts({ b, s }: { b: Book; s: GameState }) {
  const gc = s.info!.green_c
  const pin = s.pin!
  const f = axes(gc, b.axis)
  const back: P2 = [-b.axis[0], -b.axis[1]]
  const left: P2 = [-f.r[0], -f.r[1]]
  const on = crossings(pin, back, b.green)[0]
  const toR = crossings(pin, f.r, b.green)[0]
  const toL = crossings(pin, left, b.green)[0]
  const deep = (crossings(gc, b.axis, b.green)[0] ?? 0) + (crossings(gc, back, b.green)[0] ?? 0)
  const tour = s.difficulty === "tour"
  let nearest: Book["arrows"][number] | null = null
  let best = Infinity
  for (const a of b.arrows) {
    const d = dist(a.p, pin)
    if (d < best) {
      best = d
      nearest = a
    }
  }
  const pct = nearest ? nearest.slope * 100 : 0
  const slope =
    !nearest || pct < 0.5
      ? "Nearly flat at the hole."
      : `Falls toward the ${sideWord(f, nearest.fall)}, about ${Math.round(pct * 2) / 2}% at the hole.`
  const side: [string, number] | null =
    toL !== undefined && (toR === undefined || toL <= toR) ? ["left", toL] : toR !== undefined ? ["right", toR] : null
  return (
    <div className="grid content-start gap-4">
      <section aria-labelledby="book-green">
        <h3 id="book-green" className="mb-1 text-sm font-bold">
          The green
        </h3>
        <dl className="divide-y text-sm">
          {on !== undefined && side && <Fact term="Pin today">{`${yd(on)} on, ${yd(side[1])} from the ${side[0]}`}</Fact>}
          <Fact term="Depth">{`${yd(deep)} yards`}</Fact>
          <Fact term="Speed">{`${s.conditions.stimp.toFixed(1)} on the Stimpmeter`}</Fact>
        </dl>
      </section>
      {!tour && <p className="text-sm">{slope}</p>}
      <p className="text-xs text-muted-foreground">
        Contours every {Math.round(b.contour_m * 100)} cm, heavier every {Math.round(b.contour_m * 400)} cm. H and L mark the
        green&rsquo;s high and low points.{" "}
        {tour
          ? "At Tour the green is drawn no larger than the Rules allow a book to show it, 3/8 inch to 5 yards, and without slope arrows."
          : "Arrows point downhill; the longer the arrow, the steeper the slope."}
      </p>
    </div>
  )
}

function Page({ kind, b, s }: { kind: "hole" | "green"; b: Book; s: GameState }) {
  const [ref, [w, h]] = useBox<HTMLDivElement>()
  const id = React.useId().replace(/[^a-zA-Z0-9_-]/g, "")
  return (
    <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_17rem]">
      <div ref={ref} className="h-[50dvh] min-h-64 overflow-hidden rounded-sm bg-hud sm:h-[min(calc(100dvh-14rem),40rem)]">
        {w > 0 && h > 0 && (kind === "hole" ? <HolePlan b={b} s={s} id={id} w={w} h={h} /> : <GreenPlan b={b} s={s} id={id} w={w} h={h} />)}
      </div>
      {kind === "hole" ? <HoleFacts b={b} s={s} /> : <GreenFacts b={b} s={s} />}
    </div>
  )
}

export function YardageBook({ game, s }: { game: Game; s: GameState }) {
  const hs = s.hole
  const meta = hs ? s.holes.find((m) => m.number === hs.number) : undefined
  const near = !!hs && !!s.pin && (onGreen(hs.ball) || dist(hs.ball.p, s.pin) < 40)
  const b = s.yardage
  const popup = React.useRef<HTMLDivElement>(null)
  const page = () => popup.current?.querySelector<HTMLElement>("[role=tab][aria-selected=true]") ?? null
  const ready = !!b && b !== "failed"
  // Focus starts on the open page's tab, where the arrow keys turn pages. If the book was
  // still being drawn when it opened, focus waits on the dialog and moves once it is.
  React.useEffect(() => {
    if (ready && s.book && popup.current && document.activeElement === popup.current) page()?.focus()
  }, [ready, s.book])
  return (
    <Dialog open={s.book} onOpenChange={(o) => game.setBook(o)}>
      <DialogContent
        ref={popup}
        initialFocus={() => page() ?? popup.current}
        onKeyDown={(e) => {
          // B opened it, so B closes it too.
          if ((e.key === "b" || e.key === "B") && !e.metaKey && !e.ctrlKey && !e.altKey) {
            e.preventDefault()
            game.setBook(false)
          }
        }}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto max-sm:max-w-[calc(100%-1rem)] max-sm:p-4 sm:max-w-[60rem]"
      >
        <DialogHeader>
          <DialogTitle>Yardage book</DialogTitle>
          <DialogDescription>
            {meta ? `Hole ${meta.number}, ${meta.name}: par ${meta.par}, ${yd(meta.length_m)} yards.` : "This hole."} Drawn from the
            ground your ball plays on.
          </DialogDescription>
        </DialogHeader>
        {!hs || !s.info || !s.pin ? null : b === "failed" ? (
          <p className="text-sm">This hole&rsquo;s book couldn&rsquo;t be drawn. Close it and open it again to try once more.</p>
        ) : !b ? (
          <p className="text-sm text-muted-foreground" role="status">
            Drawing the hole…
          </p>
        ) : (
          <Tabs defaultValue={near ? "green" : "hole"}>
            <TabsList activateOnFocus>
              <TabsTrigger value="hole">Hole</TabsTrigger>
              <TabsTrigger value="green">Green</TabsTrigger>
            </TabsList>
            <TabsContent value="hole">
              <Page kind="hole" b={b} s={s} />
            </TabsContent>
            <TabsContent value="green">
              <Page kind="green" b={b} s={s} />
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  )
}
