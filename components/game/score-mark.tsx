import { cn } from "@/lib/utils"
import { markOf } from "./format"

/** A score on a card: circled under par, boxed over (DESIGN.md, Shapes). The lines sit inside the
 *  box and the second line of a double sits 1px out, so marks on neighbouring holes never touch:
 *  a 20px mark in a 26px phone column, 28px in a 34px one. */
export function ScoreMark({ score, par }: { score: number; par: number }) {
  const m = markOf(score, par)
  const under = m === "eagle" || m === "birdie"
  return (
    <span
      className={cn(
        "wide nums relative inline-grid size-5 place-items-center text-xs font-bold sm:size-7 sm:text-sm",
        under && "text-score-under",
        (m === "eagle" || m === "birdie") && "rounded-full ring-[1.5px] ring-current ring-inset",
        (m === "bogey" || m === "double") && "rounded-xs ring-[1.5px] ring-current ring-inset",
        (m === "eagle" || m === "double") && "outline-[1.5px] outline-offset-1 outline-current outline",
      )}
    >
      {score}
    </span>
  )
}
