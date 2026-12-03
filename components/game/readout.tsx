"use client"

// The readout slate: the launch monitor's numbers in the order one prints them, then the
// caddie's account of why. Enters like a lower third, staged 100 ms apart.

import { explain, shapeOf, windPush } from "@/game/explain"
import type { ShotRecord } from "@/game/play"
import type { P2 } from "@/game/types"
import { CLUB_LABEL, LIE_LABEL } from "@/game/types"
import { ft, mph, rl, signed, yd } from "./format"

type Row = [label: string, value: string, unit: string]

export function outcomeLine(shot: ShotRecord, pin: P2 | null) {
  const f = shot.finish
  const o = f.outcome
  if (o.holed) return f.hole.strokes === 1 ? "In the hole, first time." : "In the hole."
  if (o.ruling) return o.ruling
  const b = f.hole.ball
  const d = pin ? Math.hypot(b.p[0] - pin[0], b.p[1] - pin[1]) : 0
  if (b.surface === "Green") return `On the green, ${ft(d)} ft from the hole.`
  return `${LIE_LABEL[b.lie]}, ${yd(d)} yd to the pin.`
}

export function Readout({ shot, leftHanded }: { shot: ShotRecord; leftHanded: boolean }) {
  const p = shot.prepared
  const d = p.delivered?.delivery
  const l = p.launch
  const fl = shot.finish.result.flight
  if (!d || !l) return null
  const putt = d.club === "Putter"
  const push = windPush(shot.finish)
  const rows: Row[] = putt
    ? [
        ["Stroke", (mph(d.speed * 10) / 10).toFixed(1), "mph"],
        ["Ball speed", (mph(l.ball_speed * 10) / 10).toFixed(1), "mph"],
        ["Start line", rl(l.direction_deg), ""],
        ["Face", rl(d.face_deg), ""],
        ["Tempo", p.analysis.tempo.toFixed(1), ": 1"],
        ["Rolled", String(ft(fl.total_m)), "ft"],
      ]
    : [
        ["Club speed", String(mph(d.speed)), "mph"],
        ["Ball speed", String(mph(l.ball_speed)), "mph"],
        ["Smash", l.smash.toFixed(2), ""],
        ["Launch", l.launch_deg.toFixed(1), "°"],
        ["Spin", String(Math.round(l.spin_rpm)), "rpm"],
        ["Spin axis", rl(l.spin_axis_deg), ""],
        ["Attack", signed(d.attack_deg), "°"],
        ["Path", rl(d.path_deg), ""],
        ["Face", rl(d.face_deg), ""],
        ["Face to path", rl(l.face_to_path_deg), ""],
        ["Carry", String(yd(fl.carry_m)), "yd"],
        ["Total", String(yd(fl.total_m)), "yd"],
        ["Apex", String(yd(fl.apex_m)), "yd"],
        ["Land angle", fl.landed ? fl.land_angle_deg.toFixed(1) : "–", fl.landed ? "°" : ""],
        ["Curve", rl(fl.curve_m * 1.0936, 0, " yd"), ""],
        ["Wind push", push === null ? "–" : rl(push * 1.0936, 0, " yd"), ""],
        ["Tempo", p.analysis.tempo.toFixed(1), ": 1"],
      ]
  const why = explain(p, shot.finish, shot.caddie, leftHanded)
  const shape = putt ? null : shapeOf(p, shot.finish, leftHanded)
  return (
    <div className="grid gap-3">
      <div className="enter flex items-baseline justify-between gap-3" style={{ "--stagger": 0 } as React.CSSProperties}>
        <h2 className="semiwide text-lg font-bold">{CLUB_LABEL[d.club]}</h2>
        {shape && <p className="text-xs text-muted-foreground">{shape === "straight" ? "Straight" : shape[0].toUpperCase() + shape.slice(1)}</p>}
      </div>
      <dl className="enter grid grid-cols-2 gap-x-4 gap-y-2" style={{ "--stagger": 1 } as React.CSSProperties}>
        {rows.map(([k, v, u]) => (
          <div key={k} className="grid gap-0.5">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="wide nums text-lg leading-none font-bold">
              {v}
              {u && <span className="ml-0.5 text-xs font-normal text-muted-foreground">{u}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {why.length > 0 && (
        <ul className="enter grid gap-1.5 border-t pt-3 text-sm" style={{ "--stagger": 2 } as React.CSSProperties}>
          {why.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
