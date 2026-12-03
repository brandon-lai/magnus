import type { Metadata } from "next"
import { PlayLoader } from "@/components/game/play-loader"

export const metadata: Metadata = {
  title: "Play",
  description: "Tee to holed putt on an original links, heathland or desert course. Pull back, push through: the stroke you make is the swing.",
}

export default function PlayPage() {
  return <PlayLoader />
}
