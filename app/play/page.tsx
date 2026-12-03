import type { Metadata } from "next"
import { PlayLoader } from "@/components/game/play-loader"

export const metadata: Metadata = {
  title: "Play Gannet Head",
  description: "One links hole, tee to holed putt. Pull back, push through: the stroke you make is the swing.",
}

export default function PlayPage() {
  return <PlayLoader />
}
