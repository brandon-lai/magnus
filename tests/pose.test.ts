import { describe, expect, it } from "vitest"

import { armSlack, dist, pose, rig, SwingMotion, type Stance } from "@/game/pose"
import { BAG, type Sample } from "@/game/types"

const square: Omit<Stance, "club"> = { ball_pos: 0, stance_width: 0, stance_open_deg: 0, weight: 0, grip_down_in: 0, face_deg: 0, body_deg: 0 }

const finite = (j: object) => Object.values(j).every((v) => (v as number[]).every(Number.isFinite))

/** A smooth pull back to `top` over 0.9 s, then through past the ball over 0.25 s. */
function swing(m: SwingMotion, top: number, each: () => void) {
  const S: Sample[] = []
  const dt = 1 / 120
  let t = 0
  for (; t < 0.9; t += dt) {
    S.push([t * 1000, 0, top * Math.sin((t / 0.9) * (Math.PI / 2)), 0, 0])
    m.live(S)
    m.update(dt)
    each()
  }
  for (let k = 0; k <= 40; k++, t += dt) {
    S.push([t * 1000, 0, top - (top + 0.3) * (k / 30), 0, 0])
    m.live(S)
    each()
    m.update(dt)
  }
}

describe("golfer pose", () => {
  it("addresses every club in every setup with the hands on the grip and the club on the ball", () => {
    const setups: Partial<Stance>[] = [{}, { ball_pos: -3 }, { ball_pos: 3 }, { stance_width: 2 }, { stance_width: -2 }, { stance_open_deg: 20 }, { stance_open_deg: -20 }, { weight: 1 }, { weight: -1 }, { grip_down_in: 3 }, { face_deg: 8, body_deg: -10 }]
    for (const club of BAG) {
      for (const s of setups) {
        const g = rig({ ...square, ...s, club })
        const j = pose(g, { phase: "address", theta: 0, top: 0, path: 0, face: 0, settle: 1 })
        expect(finite(j)).toBe(true)
        const slack = armSlack(g, j)
        expect(slack.lead, `${club} ${JSON.stringify(s)} lead arm`).toBeLessThan(0.02)
        expect(slack.trail, `${club} ${JSON.stringify(s)} trail arm`).toBeLessThan(0.02)
        expect(dist(j.hosel, g.hosel)).toBeLessThan(0.001)
        // Feet on the ground, behind the ball, and the ball between them (or near).
        expect(Math.max(g.toeL[2], g.toeT[2])).toBeLessThan(-0.25)
        expect(g.ankleL[0]).toBeGreaterThan(g.ankleT[0])
      }
    }
  })

  it("stands further from the ball with longer clubs", () => {
    const toe = (club: (typeof BAG)[number]) => {
      const g = rig({ ...square, club })
      return -Math.max(g.toeL[2], g.toeT[2])
    }
    expect(toe("Driver")).toBeGreaterThan(toe("Iron7"))
    expect(toe("Iron7")).toBeGreaterThan(toe("Putter"))
    expect(toe("Iron7")).toBeGreaterThan(0.55)
    expect(toe("Iron7")).toBeLessThan(0.8)
  })

  for (const club of ["Driver", "Iron7", "SandWedge", "Putter"] as const) {
    it(`${club}: a captured swing goes to the top, returns the club to the ball, and finishes`, () => {
      const g = rig({ ...square, club })
      const m = new SwingMotion(club === "Putter")
      let top = 0
      let impact = Infinity
      let worst = -1
      swing(m, club === "Putter" ? 0.5 : 1, () => {
        const j = pose(g, m.m)
        expect(finite(j)).toBe(true)
        const s = armSlack(g, j)
        worst = Math.max(worst, s.lead, s.trail)
        top = Math.max(top, m.m.theta)
        if (m.m.phase === "follow" && m.m.theta === 0) impact = dist(j.hosel, g.hosel)
      })
      expect(top).toBeGreaterThan(club === "Putter" ? 10 : 140)
      expect(impact).toBeLessThan(0.03)
      // The arms never visibly come off the grip (a forearm may stretch a few cm through).
      expect(worst).toBeLessThan(0.08)
      m.deliver(0.05, 0.03)
      for (let k = 0; k < 120; k++) m.update(1 / 120)
      expect(m.m.phase).toBe("follow")
      expect(m.m.theta).toBeLessThan(club === "Putter" ? -10 : -140)
      // A practice swing settles back to address.
      m.practiced()
      for (let k = 0; k < 300; k++) m.update(1 / 120)
      expect(m.m.phase).toBe("address")
    })
  }

  it("a refused swing returns to address from the top", () => {
    const m = new SwingMotion()
    const S: Sample[] = []
    for (let k = 0; k <= 60; k++) {
      S.push([k * 15, 0, k / 60, 0, 0])
      m.live(S)
    }
    expect(m.m.theta).toBeGreaterThan(140)
    m.cancel()
    for (let k = 0; k < 120; k++) m.update(1 / 120)
    expect(m.m.phase).toBe("address")
    expect(m.m.theta).toBe(0)
  })

  it("an open face at address rolls the face open, toward the ball side", () => {
    const g = rig({ ...square, club: "Iron7", face_deg: 10 })
    const j = pose(g, { phase: "address", theta: 0, top: 0, path: 0, face: 0, settle: 1 })
    // Square, the face points at the target (+X); open, it turns toward +Z (right, for a right-hander).
    expect(j.faceN[0]).toBeGreaterThan(0.9)
    expect(j.faceN[2]).toBeGreaterThan(0.1)
  })
})
