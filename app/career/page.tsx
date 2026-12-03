import type { Metadata } from "next"
import { CareerApp } from "@/components/career/career-app"

export const metadata: Metadata = {
  title: "Career",
  description: "An amateur career from 17: pick your events, play the holes that matter, and earn your way to the pro game.",
}

export default function CareerPage() {
  return <CareerApp />
}
