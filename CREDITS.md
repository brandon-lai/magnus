# Credits

Every asset in Magnus is either original to it or taken under the licence listed here. Nothing a player sees or hears is a recording, scan, photograph or model made by someone else.

## Assets

| What | Source | Licence |
| --- | --- | --- |
| Terrain, fairways, greens, bunkers, water | Generated at build time from the hole specs in `scripts/courses.mjs`, by the sim (`crates/sim/src/course.rs`) and `game/render/ground.ts` | Original |
| Green contours | Authored by hand as data in `scripts/courses.mjs` | Original |
| Grass, trees, gorse, heather, cacti, sky, sun and clouds | Shaders and geometry written for Magnus (`game/render/`) | Original |
| The golfer | Procedural kinematics (`game/pose.ts`) and primitive meshes (`game/render/golfer.ts`); no motion capture | Original |
| Sound: strikes, ball, cup, wind, applause | Synthesised at run time with WebAudio (`game/audio.ts`); no recordings | Original |
| Favicon, apple-touch-icon, og:image | Drawn in code (`scripts/brand/icon.svg`, `scripts/brand/brand.html`) and rendered by `scripts/brand.mjs` into `app/favicon.ico`, `app/icon.svg`, `app/apple-icon.png`, `app/opengraph-image.png` and `app/twitter-image.png`. The image's type is Archivo (below) | Original |
| Course, event, tour, ranking and brand names; the generated field | Invented for Magnus; see the README's in-game names table and the name blocklist | Original |
| Rulesets (`data/rulesets/`) | Written in Magnus's own words from public descriptions of how amateur status and qualifying work; no tour document is copied | Original |

## Method credits

- **Wind in the grass and trees:** the wind study in gokayfem/glsl-studies, MIT, "Copyright (c) 2026 Gökay Aydoğan". The shaders are written fresh from its method.
- **Sky and aerial perspective:** Sébastien Hillaire (2020), "A Scalable and Production Ready Sky and Atmosphere Rendering Technique", Eurographics Symposium on Rendering. The sky-view lookup table is written fresh from the paper.
- **Sun position:** NOAA Global Monitoring Laboratory's solar position equations (after Meeus, "Astronomical Algorithms"), public domain.
- **Tone mapping:** the ACES filmic curve as three.js ships it (MIT).
- **Water:** Schlick (1994), "An Inexpensive BRDF Model for Physically-based Rendering", for the Fresnel term, with water's F0 of 0.02 (n = 1.33).
- **Ball flight:** lift and drag against spin ratio and Reynolds number follow Smits and Smith (1994), "A new aerodynamic model of a golf ball in flight", and the sources cited beside each constant in `crates/sim/src`.
- **Calibration data:** Trackman, "Introducing Updated Tour Averages" (2 May 2024), PGA Tour 2023 table. The numbers are used as test targets, cited in the README.

## Software shipped to the browser

| Package | Licence |
| --- | --- |
| three.js, with its Basis Universal transcoder (Apache-2.0, copied into `public/basis` at build time) and meshoptimizer decoder (MIT) | MIT |
| Next.js, React, React DOM | MIT |
| Base UI (`@base-ui/react`), shadcn/ui components (copied into `components/ui`), shadcn's Tailwind layer (`shadcn/tailwind.css`) and `cn` (class merging) | MIT |
| lucide-react icons | ISC |
| sonner, zod, tw-animate-css | MIT |
| class-variance-authority | Apache-2.0 |
| idb | ISC |
| Archivo typeface, through `next/font/google` | SIL Open Font License 1.1 |
| Rust crates in the sim's wasm: libm (MIT or Apache-2.0), serde and serde_json (MIT or Apache-2.0) | as listed |

## Server and build time only

- postgres (postgres.js): Unlicense.
- ktx2-encoder (MIT), which wraps the Basis Universal encoder (Apache-2.0); meshoptimizer (MIT); glTF Transform (MIT); esbuild (MIT); Tailwind CSS (MIT); culori (MIT), for the palette ramps; TypeScript (Apache-2.0); vitest (MIT).
- Google Chrome renders the share image and icons once, in `scripts/brand.mjs`; Archivo is fetched from Google Fonts for that render (SIL OFL 1.1).
- Babylon.js (Apache-2.0) is a dev dependency only, used for the renderer comparison recorded in the README. It isn't shipped.
