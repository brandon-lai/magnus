// Every course, in the weekly rotation's fixed order. The server's verify and the client's
// weekly mode both read this list, so they pick the same course for a week; append new
// courses at the end, or past weeks' rounds stop verifying.
import type { CourseSpec } from "@/game/types"
import gannetHead from "@/data/courses/gannet-head.json"
import lingCommon from "@/data/courses/ling-common.json"
import calicheWash from "@/data/courses/caliche-wash.json"

export const COURSES = [gannetHead, lingCommon, calicheWash] as unknown as CourseSpec[]

export const courseById = (id: string | null | undefined): CourseSpec | undefined => COURSES.find((c) => c.id === id)
