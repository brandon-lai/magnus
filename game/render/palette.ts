// What each course's ground is made of, per surface: the turf, the sand, the straw. These
// are albedos (sRGB hex, converted to linear for lighting), chosen against photographs of
// each style in midsummer, plus how the surface is mown.

import type { Surface } from "../types"
import { SURFACES } from "../types"

export type Ground = {
  /** Base albedo. */
  a: string
  /** Second albedo the surface breaks into in patches (straw in fescue, bare spots). */
  b: string
  /** How much of `b` shows, 0..1. */
  mix: number
  /** Mowing stripe strength (0 = not striped) and stripe width, m. */
  stripe: number
  width: number
  roughness: number
  /** Grass height, m (blades and shells read this; 0 = bare). */
  grass: number
  /** Share of the ground that grows blades, 0..1 (default 1): sparse tufts on sandy waste and
   *  desert floor rather than a lawn. */
  blades?: number
}

export type Style = "links" | "heathland" | "desert"

type Palette = Record<Surface, Ground>

const LINKS: Palette = {
  Tee: { a: "#6f9341", b: "#86a050", mix: 0.2, stripe: 0.8, width: 1.6, roughness: 0.85, grass: 0.012 },
  Fairway: { a: "#7a9844", b: "#9aa258", mix: 0.35, stripe: 1, width: 4.5, roughness: 0.85, grass: 0.012 },
  FirstCut: { a: "#6c8a3a", b: "#8f9654", mix: 0.35, stripe: 0.25, width: 2, roughness: 0.9, grass: 0.035 },
  Rough: { a: "#5f7a34", b: "#9b915c", mix: 0.45, stripe: 0, width: 1, roughness: 0.95, grass: 0.08 },
  // Fescue: an olive base with straw where it has gone over. The straw used to be most of it and
  // nearly the bunker's own colour, so from the tee and from above the links read as sand dunes.
  // Now the average sits darker and greener than any sand and paler than the green rough.
  DeepRough: { a: "#6a7042", b: "#a89d62", mix: 0.35, stripe: 0, width: 1, roughness: 1, grass: 0.35 },
  Fringe: { a: "#6c943f", b: "#7f9d4a", mix: 0.15, stripe: 0.5, width: 1.1, roughness: 0.8, grass: 0.008 },
  Green: { a: "#6a9840", b: "#78a04a", mix: 0.12, stripe: 0.55, width: 1.1, roughness: 0.75, grass: 0.004 },
  Bunker: { a: "#b8a885", b: "#a39371", mix: 0.4, stripe: 0, width: 1, roughness: 1, grass: 0 },
  Water: { a: "#5d5a48", b: "#4d4b3c", mix: 0.3, stripe: 0, width: 1, roughness: 1, grass: 0 },
  PineStraw: { a: "#7d6440", b: "#5f4c30", mix: 0.5, stripe: 0, width: 1, roughness: 1, grass: 0 },
  Waste: { a: "#a8997a", b: "#8a8460", mix: 0.5, stripe: 0, width: 1, roughness: 1, grass: 0.02, blades: 0.25 },
  OutOfBounds: { a: "#6a7042", b: "#a89d62", mix: 0.35, stripe: 0, width: 1, roughness: 1, grass: 0.35 },
}

const HEATHLAND: Palette = {
  ...LINKS,
  Tee: { a: "#4f8a35", b: "#5f9440", mix: 0.15, stripe: 0.8, width: 1.6, roughness: 0.85, grass: 0.012 },
  Fairway: { a: "#55913a", b: "#6c9a45", mix: 0.2, stripe: 1, width: 4.5, roughness: 0.85, grass: 0.012 },
  FirstCut: { a: "#4c8233", b: "#62893d", mix: 0.25, stripe: 0.25, width: 2, roughness: 0.9, grass: 0.035 },
  Rough: { a: "#4a7430", b: "#6e7a3e", mix: 0.35, stripe: 0, width: 1, roughness: 0.95, grass: 0.08 },
  DeepRough: { a: "#5a4a4e", b: "#635d3e", mix: 0.5, stripe: 0, width: 1, roughness: 1, grass: 0.3 },
  Fringe: { a: "#4f8c36", b: "#5c9440", mix: 0.1, stripe: 0.5, width: 1.1, roughness: 0.8, grass: 0.008 },
  Green: { a: "#4e8f37", b: "#5a9640", mix: 0.08, stripe: 0.55, width: 1.1, roughness: 0.75, grass: 0.004 },
  Bunker: { a: "#e3dccb", b: "#d4ccb8", mix: 0.3, stripe: 0, width: 1, roughness: 1, grass: 0 },
  Water: { a: "#4a4a3a", b: "#3d3d30", mix: 0.3, stripe: 0, width: 1, roughness: 1, grass: 0 },
  PineStraw: { a: "#6e5236", b: "#4f3b26", mix: 0.5, stripe: 0, width: 1, roughness: 1, grass: 0 },
  OutOfBounds: { a: "#5a4a4e", b: "#635d3e", mix: 0.5, stripe: 0, width: 1, roughness: 1, grass: 0.3 },
}

const DESERT: Palette = {
  ...LINKS,
  Tee: { a: "#5a963b", b: "#6c9e44", mix: 0.15, stripe: 0.8, width: 1.6, roughness: 0.85, grass: 0.012 },
  Fairway: { a: "#5f9a3d", b: "#78a24a", mix: 0.2, stripe: 1, width: 4.5, roughness: 0.85, grass: 0.012 },
  FirstCut: { a: "#578e37", b: "#6d9242", mix: 0.2, stripe: 0.25, width: 2, roughness: 0.9, grass: 0.035 },
  Rough: { a: "#6f8a45", b: "#a89870", mix: 0.4, stripe: 0, width: 1, roughness: 0.95, grass: 0.06 },
  DeepRough: { a: "#b39d78", b: "#9a8560", mix: 0.5, stripe: 0, width: 1, roughness: 1, grass: 0.02, blades: 0.12 },
  Fringe: { a: "#5c983c", b: "#689c42", mix: 0.1, stripe: 0.5, width: 1.1, roughness: 0.8, grass: 0.008 },
  Green: { a: "#5a9a3c", b: "#64a042", mix: 0.08, stripe: 0.55, width: 1.1, roughness: 0.75, grass: 0.004 },
  Bunker: { a: "#d8c7a4", b: "#c9b691", mix: 0.3, stripe: 0, width: 1, roughness: 1, grass: 0 },
  Water: { a: "#4f4b3c", b: "#3f3c30", mix: 0.3, stripe: 0, width: 1, roughness: 1, grass: 0 },
  PineStraw: { a: "#8a7050", b: "#6b5538", mix: 0.5, stripe: 0, width: 1, roughness: 1, grass: 0 },
  Waste: { a: "#b8a27c", b: "#9c8763", mix: 0.5, stripe: 0, width: 1, roughness: 1, grass: 0 },
  OutOfBounds: { a: "#b39d78", b: "#9a8560", mix: 0.5, stripe: 0, width: 1, roughness: 1, grass: 0.02, blades: 0.12 },
}

export const PALETTES: Record<Style, Palette> = { links: LINKS, heathland: HEATHLAND, desert: DESERT }

/** Linear RGB of an sRGB hex colour. */
export function lin(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  const f = (c: number) => {
    const s = c / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return [f((n >> 16) & 255), f((n >> 8) & 255), f(n & 255)]
}

/** The palette packed for the GPU: 16 surfaces x 3 rows of RGBA floats. */
export function packPalette(style: Style): Float32Array {
  const p = PALETTES[style]
  const out = new Float32Array(16 * 3 * 4)
  SURFACES.forEach((s, i) => {
    const g = p[s]
    const a = lin(g.a)
    const b = lin(g.b)
    out.set([...a, g.mix], (0 * 16 + i) * 4)
    out.set([...b, g.roughness], (1 * 16 + i) * 4)
    out.set([g.stripe, g.width, g.grass, g.blades ?? 1], (2 * 16 + i) * 4)
  })
  return out
}

/** Mean albedo of the course's ground, for the sky's ground bounce. */
export function groundAlbedo(style: Style): number {
  return style === "desert" ? 0.28 : style === "links" ? 0.18 : 0.14
}
