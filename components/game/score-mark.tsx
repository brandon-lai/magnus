import { cn } from "@/lib/utils"
import { markOf } from "./format"

/** A score on a card: circled under par, boxed over (DESIGN.md, Shapes). */
export function ScoreMark({ score, par }: { score: number; par: number }) {
  const m = markOf(score, par)
  const under = m === "eagle" || m === "birdie"
  return (
    <span
      className={cn(
        "wide nums relative inline-grid size-8 place-items-center font-bold",
        under && "text-score-under",
        m === "birdie" && "rounded-full ring-[1.5px] ring-current",
        m === "eagle" && "rounded-full ring-[1.5px] ring-current outline-[1.5px] outline-offset-2 outline-current outline",
        m === "bogey" && "rounded-xs ring-[1.5px] ring-current",
        m === "double" && "rounded-xs ring-[1.5px] ring-current outline-[1.5px] outline-offset-2 outline-current outline",
      )}
    >
      {score}
    </span>
  )
}
