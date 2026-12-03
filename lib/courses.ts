// Every course in the weekly rotation, in a fixed order. The server's verify and the
// client's weekly mode both read this list, so they pick the same course for a week.
import gannetHead from "@/data/courses/gannet-head.json"

export const COURSES = [gannetHead]
