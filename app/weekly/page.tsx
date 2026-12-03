import type { Metadata } from "next"
import { WeeklyApp } from "@/components/weekly/weekly-app"

export const metadata: Metadata = {
  title: "Weekly medal",
  description: "The same nine holes, pins and weather for everyone this week. The server replays your swings to check the score.",
}

export default function WeeklyPage() {
  return <WeeklyApp />
}
