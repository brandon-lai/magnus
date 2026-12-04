// One rule shared by the HUD and the camera: the swing-trace plate owns a band at the bottom
// of the screen, and the address camera pitches the ball to sit clear above it. Before this
// the ball sat 72% of the way down whatever the screen, and the plate's fixed height put its
// top edge on the ball at 900 px tall and over it on a 1366 × 768 laptop's browser window, so
// the putter's takeaway ran underneath the trace of the swing that drove it.

/** The trace's height: 18% of the screen, held between these (CSS px). */
export const TRACE_MIN = 112
export const TRACE_MAX = 192
export const TRACE_VH = 0.18

/**
 * The rest of the plate's band: its padding (16), the gap to the caption (4), a two-line
 * caption (32) and its offset from the bottom edge (16).
 */
const PLATE_CHROME = 68

/** Room between the ball and the plate for the ball itself and a putter's takeaway. */
const BALL_CLEAR = 72

/** Below this height the plate moves to a corner (a phone on its side), out of the ball's column. */
export const SHORT_SCREEN = 560

/** Where a ball at address sits down a broadcast frame when nothing is in the way. */
const BALL_AT = 0.72

export function traceHeight(vh: number) {
  return Math.min(TRACE_MAX, Math.max(TRACE_MIN, vh * TRACE_VH))
}

/** The CSS that sizes the trace, from the same numbers. */
export const TRACE_CSS = `clamp(${TRACE_MIN}px, ${TRACE_VH * 100}dvh, ${TRACE_MAX}px)`

/** How far down the frame (0 top, 1 bottom) the address camera puts the ball. */
export function ballAt(vh: number) {
  if (vh < SHORT_SCREEN) return BALL_AT
  const clear = (vh - traceHeight(vh) - PLATE_CHROME - BALL_CLEAR) / vh
  // Never above 58%: on the green the camera has to hold the whole golfer above the ball.
  return Math.min(BALL_AT, Math.max(0.58, clear))
}
