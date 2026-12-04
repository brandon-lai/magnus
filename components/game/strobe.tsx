"use client"

// The strobe trace (DESIGN.md's signature): the stroke as you made it, a chalk dot every
// 10 ms, so spacing is speed. The impact dot is red-200 with a tick for the face, and the
// target line is a dashed rule. It stays on screen after the shot.

import type { Analysis, Sample } from "@/game/types"
import { cn } from "@/lib/utils"

function resample(s: Sample[], step = 10): [number, number][] {
  if (s.length < 2) return s.map((p) => [p[1], p[2]])
  const out: [number, number][] = []
  let j = 0
  for (let t = s[0][0]; t <= s[s.length - 1][0]; t += step) {
    while (j < s.length - 2 && s[j + 1][0] < t) j++
    const a = s[j]
    const b = s[j + 1]
    const k = b[0] > a[0] ? Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0]))) : 0
    out.push([a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k])
  }
  return out
}

function impactPoint(s: Sample[], a: Analysis | null): [number, number] | null {
  if (a && a.fault === null) {
    for (let i = 1; i < s.length; i++) {
      if (s[i][0] >= a.impact_ms) {
        const p = s[i - 1]
        const q = s[i]
        const k = q[0] > p[0] ? (a.impact_ms - p[0]) / (q[0] - p[0]) : 0
        return [p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k]
      }
    }
  }
  // Live: the first return through address after the top.
  let top = 0
  let topped = false
  for (const p of s) {
    if (p[2] > top) top = p[2]
    if (!topped && top > 0.12 && p[2] < top - 0.06) topped = true
    if (topped && p[2] <= 0) return [p[1], p[2]]
  }
  return null
}

export function Strobe({
  samples,
  analysis,
  faceDeg,
  className,
  style,
  label,
}: {
  samples: Sample[]
  analysis: Analysis | null
  faceDeg: number | null
  className?: string
  style?: React.CSSProperties
  label: string
}) {
  const pts = resample(samples)
  const imp = impactPoint(samples, analysis)
  let x0 = -0.45
  let x1 = 0.45
  let y0 = -0.55
  let y1 = 1.1
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x - 0.08)
    x1 = Math.max(x1, x + 0.08)
    y0 = Math.min(y0, y - 0.08)
    y1 = Math.max(y1, y + 0.08)
  }
  const w = x1 - x0
  const h = y1 - y0
  const r = Math.max(w, h) * 0.011
  // The face tick, exaggerated 3× so a 2° face reads at this size.
  const fa = ((faceDeg ?? 0) * 3 * Math.PI) / 180
  const tl = Math.max(w, h) * 0.07
  return (
    <svg
      viewBox={`${x0} ${y0} ${w} ${h}`}
      className={cn("block", className)}
      style={style}
      role="img"
      aria-label={label}
      preserveAspectRatio="xMidYMid meet"
    >
      <line x1={0} x2={0} y1={y0} y2={y1} className="stroke-input" strokeWidth={Math.max(w, h) * 0.006} strokeDasharray={`${r * 2.4} ${r * 2.4}`} />
      <circle cx={0} cy={0} r={r * 1.6} className="fill-none stroke-muted-foreground" strokeWidth={r * 0.5} />
      {pts.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={r} className="fill-foreground" />
      ))}
      {imp && (
        <g>
          <line
            x1={imp[0] - Math.cos(fa) * tl}
            y1={imp[1] - Math.sin(fa) * tl}
            x2={imp[0] + Math.cos(fa) * tl}
            y2={imp[1] + Math.sin(fa) * tl}
            className="stroke-tracer-core"
            strokeWidth={r * 0.9}
            strokeLinecap="round"
          />
          <circle cx={imp[0]} cy={imp[1]} r={r * 1.9} className="fill-tracer-core" />
        </g>
      )}
    </svg>
  )
}
