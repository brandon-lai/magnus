import { describe, expect, it } from "vitest"
import { walkTheLine } from "../game/read"

// The line runs along +x from (0, 0) to (5, 0); its right is +z.
const ball: [number, number] = [0, 0]
const hole: [number, number] = [5, 0]

describe("walking the line", () => {
  it("feels the rise in inches", () => {
    const up = walkTheLine((x) => 0.01 * x, ball, hole)
    expect(up.words[0]).toBe("Uphill 2 inches")
    expect(walkTheLine((x) => -0.01 * x, ball, hole).words[0]).toBe("Downhill 2 inches")
    expect(walkTheLine(() => 0, ball, hole).words).toEqual(["Level", "No side slope to speak of"])
  })

  it("reads which way the ground falls across the line", () => {
    // Higher on the right: the ground falls right to left.
    const r = walkTheLine((_, z) => 0.02 * z, ball, hole)
    expect(r.cross_pct).toBeCloseTo(-2, 6)
    expect(r.words[1]).toBe("Falls right to left about 2.0%")
    expect(walkTheLine((_, z) => -0.015 * z, ball, hole).words[1]).toBe("Falls left to right about 1.5%")
    // Too little to feel, enough to lean on.
    expect(walkTheLine((_, z) => -0.003 * z, ball, hole).words[1]).toBe("Close to flat across; if anything, it falls left to right")
    expect(walkTheLine((_, z) => -0.001 * z, ball, hole).words[1]).toBe("No side slope to speak of")
  })

  it("says where the slope is, and when it turns over", () => {
    const late = walkTheLine((x, z) => -0.03 * z * (x / 5) ** 2, ball, hole)
    expect(late.steepest).toBe("late")
    expect(late.words[1]).toMatch(/^Falls left to right about .*, most of it near the hole$/)
    const double = walkTheLine((x, z) => 0.02 * z * Math.cos((Math.PI * x) / 5), ball, hole)
    expect(double.double).toBe(true)
    expect(double.words[1]).toBe("Falls right to left, then left to right")
  })
})
