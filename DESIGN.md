---
version: alpha
name: Magnus
description: >-
  A browser golf simulator where the swing is the product. The chrome is the graphics
  package of a Sunday golf telecast: opaque graphite plates, chalk type, and red only
  where golf already prints it.
colors:
  primary: "#f6f3f0"
  on-primary: "#12100e"
  primary-hover: "#d6d2ce"
  background: "#12100e"
  on-background: "#f6f3f0"
  surface: "#191714"
  on-surface: "#f6f3f0"
  surface-raised: "#201e1b"
  secondary: "#292622"
  on-secondary: "#f6f3f0"
  secondary-hover: "#33302c"
  muted-text: "#bbb6b1"
  border: "#33302c"
  input: "#857f79"
  ring: "#f6f3f0"
  score-under: "#fb766a"
  score-under-subtle: "#381310"
  tracer: "#f14a43"
  tracer-core: "#ffc1b9"
typography:
  display:
    fontFamily: Archivo
    fontSize: 3.052rem
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: -0.02em
    fontVariation: "'wdth' 125"
  headline:
    fontFamily: Archivo
    fontSize: 1.953rem
    fontWeight: 700
    lineHeight: 1.15
    fontVariation: "'wdth' 125"
  title:
    fontFamily: Archivo
    fontSize: 1.25rem
    fontWeight: 700
    lineHeight: 1.25
    fontVariation: "'wdth' 112"
  body:
    fontFamily: Archivo
    fontSize: 1rem
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: Archivo
    fontSize: 0.8rem
    fontWeight: 400
    lineHeight: 1.35
  numeral:
    fontFamily: Archivo
    fontSize: 1.25rem
    fontWeight: 700
    lineHeight: 1
    fontFeature: "'tnum' 1, 'lnum' 1"
    fontVariation: "'wdth' 125"
  numeral-hero:
    fontFamily: Archivo
    fontSize: 2.441rem
    fontWeight: 700
    lineHeight: 1
    fontFeature: "'tnum' 1, 'lnum' 1"
    fontVariation: "'wdth' 125"
rounded:
  sm: 4px
  md: 6px
  lg: 8px
  xl: 12px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  2xl: 40px
  3xl: 64px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: 44px
    padding: 16px
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.on-primary}"
  button-secondary:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.on-secondary}"
    rounded: "{rounded.md}"
    height: 44px
  button-secondary-hover:
    backgroundColor: "{colors.secondary-hover}"
    textColor: "{colors.on-secondary}"
  plate:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.lg}"
    padding: 12px
  plate-raised:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.xl}"
    padding: 16px
  plate-label:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.muted-text}"
    typography: "{typography.label}"
  score-under:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.score-under}"
    typography: "{typography.numeral}"
  score-under-cell:
    backgroundColor: "{colors.score-under-subtle}"
    textColor: "{colors.score-under}"
  input-field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.md}"
    height: 44px
  divider:
    backgroundColor: "{colors.border}"
    height: 1px
  slider-track:
    backgroundColor: "{colors.input}"
    rounded: "{rounded.sm}"
    height: 4px
  focus-ring:
    backgroundColor: "{colors.ring}"
    textColor: "{colors.on-primary}"
    width: 2px
  ball-tracer:
    backgroundColor: "{colors.tracer}"
    width: 3px
  ball-tracer-core:
    backgroundColor: "{colors.tracer-core}"
    width: 1px
---

# Magnus design

## Overview

**What it is.** Magnus is a browser golf simulator where the swing is the product. You
swing with your hands, one deterministic physics core flies the ball, and an amateur career
of entry deadlines, qualifiers and rankings decides which first tee you stand on next.

**Surfaces and modes.**

| Surface | Mode | What leads |
| --- | --- | --- |
| The course (`/play`, the weekly event, practice) | Experience | The course, the light and the ball. The interface recedes to broadcast plates at the edges. |
| The title screen (`/`) | Experience | The first tee, live, with one menu plate. |
| The career (`/career/*`) | Operate | Tables, the calendar, the board. Precision and restraint; the world lives in the details. |
| Privacy, the rules, the credits | Read | Measure and wayfinding. |

**The scene sentence.** A golfer somewhere between a 5 and a 25 handicap, or a
17-year-old who wants a college place, plays a hole or a whole event in the evening, on a
laptop at a desk or a phone on the sofa, in a dim room. On screen it is a sunny afternoon
on the course. So the chrome is dark (it sits in a dim room, and it has to read as an
opaque plate against a bright, sunlit picture), and it is dense where golfers read numbers
and sparse everywhere else. There is one scheme, dark, because both halves of the sentence
ask for it. Light or dark was never picked by category.

**The world: the Sunday telecast.** The PRD pins it outright: "It looks like television",
and "if a screenshot posted on X gets mistaken for a TV still, the art direction worked."
So every piece of chrome is a graphic from a fictional network's golf coverage. The
mechanism in one sentence: your hands make the stroke, a truthful physics core flies it,
and the career decides where you play next.

- *The rut this avoids.* Golf games ship dark navy panels, metallic gold, italic condensed
  "sports" type and angled glossy plates. Golf apps ship navy with lime metric tiles. The
  heritage look is Augusta green, yellow and a serif. Magnus uses none of them.
- *Things from the golfer's world* (not from the tool), across five material families:
  1. the scorecard and its pencil: thin card, ruled grid, red under-par numbers, the circle
     around a birdie and the square around a bogey (print and graphite);
  2. the yardage book: pocket notebook, hand-drawn contours, pencilled carries (paper);
  3. the manual leaderboard: painted plates slotted into a board (painted wood and metal);
  4. the Sunday telecast: score bug, lower thirds, the shot tracer, the shot-data slate
     (screen and light);
  5. Edgerton's stroboscopic photographs of the golf swing: a club drawn as a fan of
     exposures on black, spacing showing speed (photography);
  6. the pin sheet: each green as an outline, the hole marked in paces (print);
  7. stamped iron numbers and the painted yardage plate in a fairway (steel and paint).
- *The pick:* the telecast (4), because the PRD pins it and because it is the one tradition
  that already shows the physics: tracers and launch data are how television explains a
  shot. Two others are folded in as its vocabulary, never as costumes: the scorecard's red
  numbers and circle-and-square marks (1) are how the board and the HUD show a score, and
  Edgerton's strobe (5) is how the trace shows a swing.

**The signature: the strobe and the tracer.** After every stroke the trace stays on screen
as a strobe photograph of your hands: a dot every 10 ms along the path you drew, so wide
gaps are speed and bunched dots are the transition. The impact dot carries a tick for the
face. Out on the course the ball draws a red tracer through real afternoon light. Someone
should describe it an hour later as "it showed me exactly what my hands did, and then the
ball did exactly that".

**Mirror test.** Would a neighbouring golf PRD land on this palette, type and layout? It
would land on dark navy, gold, italic condensed type and angled plates. Three major
decisions differ on purpose: the neutral is a warm graphite instead of navy; the type is a
*wide* grotesque instead of a condensed italic; and the plates are square, opaque slabs
instead of angled glossy panels. The one colour is the scorecard's red, reserved for
meaning, instead of a brand gold. The look can't be guessed from "golf game" alone: the
category says green, gold and navy.

## Colors

**Posture: restrained.** The course carries all the colour: turf, sky, sand, sea, heather.
The graphics are graphite and chalk. Red appears only where golf already prints it.

**Ramps.** Two primitive ramps, generated in OKLCH with culori by `scripts/palette.mjs`
(which also clamps to sRGB and measures every pair below). Primitives are named by hue
(`--graphite-50` … `--graphite-950`, `--red-100` … `--red-950`); components only use roles.

- *Graphite*, hue 70, chroma 0.004 at the ends to 0.011 mid-ramp. Warm, so the plates sit
  with an afternoon course and lean toward the red, never toward a cool "tech" slate. The
  dark end is spaced wider (0.03 to 0.04 in L) than a light ramp would be, because dark
  surfaces collapse into each other.
- *Red*, hue 27, the scorecard red. Chroma peaks at 0.21 mid-ramp; red-200 is clamped to sRGB.

**Red means good.** In golf, red is the number you want. So red only ever means an
under-par score or the line your ball draws, and *never* an error or a destructive action.
Errors and refusals are chalk text with an icon and plain words on a plate; a destructive
button is an outline with an icon and its consequence written on it. Status is never colour
alone: every under-par score also carries the scorecard's circle (double circle for two or
more under), and every over-par score the square (double square for two or more over).

| Role | Primitive | Hex | Used for |
| --- | --- | --- | --- |
| background | graphite-950 | #12100e | page |
| card (plate) | graphite-925 | #191714 | HUD plates, panels |
| popover (raised) | graphite-900 | #201e1b | menus, dialogs, the raised plate |
| secondary / hover | graphite-850 / 800 | #292622 / #33302c | quiet fills, hovers (solid, never `/80`) |
| foreground | graphite-50 | #f6f3f0 | chalk text |
| muted-foreground | graphite-300 | #bbb6b1 | labels, secondary text |
| primary / hover | graphite-50 / 200 | #f6f3f0 / #d6d2ce | the one filled action per view (inverse chalk) |
| border | graphite-800 | #33302c | separators, table rules |
| input | graphite-500 | #857f79 | input and slider boundaries (3:1) |
| ring | graphite-50 | #f6f3f0 | focus ring, 2px with a 2px offset |
| score-under | red-400 | #fb766a | under-par numbers |
| score-under-subtle | red-950 | #381310 | an under-par cell on the board |
| tracer / tracer-core | red-500 / red-200 | #f14a43 / #ffc1b9 | the ball's line in the scene, the impact dot |

**Measured pairs** (`node scripts/palette.mjs contrast`, WCAG 2): chalk on the page 17.17:1;
chalk on a plate 16.18:1; muted text on a plate 8.89:1. The lowest text pair is muted text on
the secondary hover fill, at **6.52:1**. Under-par red on the raised plate is 6.26:1, and an
input edge on the raised plate is 4.20:1 (needs 3:1). The rendered pairs are remeasured on the
pages by `contrast.mjs`; the lowest of those is recorded in the README.

**The scene's own graphics** (the tracer, the aim line, the slope grid, the putt preview)
sit over the render, so their contrast is judged by eye in captures and listed as unmeasured.
The tracer is red-500 with a red-200 core so it reads against pale sky, dark pines and turf.
The aim line, the path trail and the putt preview are chalk, held at a constant width on
screen. The slope grid is a chalk comet every yard: a round head (1.4 cm on the turf against
the ball's 2.1, so the ball stays the brightest thing on the green) sliding down the fall
line, with a tail whose length is the slope. Under reduced motion the comets rest.

## Typography

**One family: Archivo** (Omnibus-Type, SIL OFL), variable in weight (100 to 900) and width
(62 to 125), loaded with `next/font` (`axes: ['wdth']`). Width does the work a second face
would: plates, headings and numbers are set wide (`'wdth' 125`), like broadcast name plates
and the stamped number on an iron; running text is set at normal width. A condensed italic is
the category's reflex, so Magnus goes the other way.

- Scale: 1.25 from a 16px body: 12.8, 16, 20, 25, 31.25, 39 and 48.8px. The display size is
  fluid on the title screen, `clamp(2.441rem, 1.6rem + 3vw, 3.052rem)`; the token records the
  maximum.
- Every number that changes or aligns (yardages, the readout, scores, the board) uses
  tabular lining figures.
- Sentence case everywhere. No tracked-caps eyebrows. Names on the board are "J. Okafor",
  not capitals.
- Two weights only: 400 for running text and labels, 700 for headings, buttons and numbers.
- Body text 16px at 1.5; the HUD's smallest label is 12.8px at weight 400, set wide.
- Display tracking is -0.02em; nothing else is tracked.

## Layout

- Spacing steps 4 · 8 · 12 · 16 · 24 · 40 · 64px. Plates pad 12px; raised plates 24px. Career pages are one column up to
  72rem, built as broadcast "full-screen" graphics: a title plate, then the table.
- **The HUD** keeps to the edges like a telecast: the score bug top-left (hole, par, yards,
  score), the shot plate bottom-left (club, lie, to the pin, wind), the readout slate on the
  right after a shot, the strobe trace bottom-centre. The centre of the picture stays clear.
- **Phones (390×844):** the score bug shrinks to a top strip; the shot plate and the setup
  controls move into a bottom sheet; the swing pad is the lower half of the screen.
- Every target is at least 44×44px.

## Elevation & Depth

- **Plates are opaque.** A broadcast plate is a solid slab, and a solid slab is the only
  surface whose contrast can be measured over a moving picture. No frosted glass, no
  translucent HUD.
- Depth is a shadow ring over a transparent 1px border (so forced-colours mode still draws
  an edge): `--shadow-border` is a 1px chalk ring at 8%, `--shadow-border-hover` at 13%, and
  `--shadow-float` adds a long soft drop for dialogs, menus and the raised plate.
- Real borders only on table rules, inputs and selected states.

## Shapes

- Radii are concentric: 4px on chips and score marks, 6px on buttons and inputs, 8px on
  plates, 12px on raised plates (an 8px child in a 4px inset).
- Plates are plain rectangles. No skewed, angled or chevroned sports panels.
- Score marks: a 1.5px circle (under par), two circles (two or more under), a square (over),
  two squares (two or more over), drawn in the score's own colour, as on a scorecard. The
  first line sits inside a 20px box on a phone (28px from 640px) and the second 1px outside
  it, so marks on neighbouring holes never touch.
- The round card prints every hole of the round from the first tee; past nine holes it
  splits into Out and In, each with its subtotal, so 18 holes fit a phone without scrolling.

## Components

All behaviour comes from shadcn/ui on Base UI (button, dialog, sheet, tabs, select, slider,
toggle group, tooltip, kbd, table, field, input, switch, progress, scroll area, sonner); the
look comes from this file. Every interactive element has eight states: rest, hover (a solid
next step, under `(hover: hover)`), focus-visible (the chalk ring, instant), active (scale
0.96 over 150ms ease-out, under `motion-safe`, never when disabled), disabled, loading,
error and selected (a chalk border plus a check or a label, never colour alone).

- **The score bug:** hole number, par, yards, the score to par in red or chalk with its
  circle or square.
- **The shot plate:** club, lie, distance to the pin, plays-like distance, wind arrow and
  speed. The caddie's line sits under it at Learn and Amateur.
- **The readout slate:** club speed, ball speed, smash, launch, spin, spin axis, attack,
  path, face, carry, total, apex and land angle, in the order a launch monitor prints them.
- **The strobe trace** (the signature): chalk dots every 10 ms on a plate, the impact dot in
  red-200 with a face tick, the target line as a dashed graphite-500 rule.
- **The board:** position, name, to par, thru; under-par cells on score-under-subtle.
- **The calendar:** a week per row; entry deadlines, travel and school terms as plain
  labels with icons.
- **The yardage book:** the hole and its green drawn the way a printed book draws them,
  in the plate's own ramp, as a dialog over the course. Ground is graphite steps (rough is
  the plate itself, 925; fairway 850; collar 800; green 750; water 950 with drawn waves),
  hatched where a book hatches (stipple for the fescue, heather or desert beyond the mown
  ground; sand, straw and waste in their own patterns), with outlines in graphite-400 to 500
  and the green's edge, the arcs and the club's carry in chalk. Labels are chalk on a 3px
  halo of the plate, so every figure sits on chalk-on-plate (16.18:1) whatever is under it.
  No red: red means under par. Map figures are 11 to 12px bold, under the HUD's 12.8px floor,
  as a printed book's are, so the drawing stays readable. Every figure except the round
  arc numbers is also listed beside the map at body size. At Tour the green is drawn at the
  Rules' 3/8 inch to 5 yards, in CSS inches.

## Motion

- Tokens: `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`, `--ease-in-out:
  cubic-bezier(0.77, 0, 0.175, 1)`, `--dur-fast: 150ms`, `--dur-base: 200ms`, `--dur-slow:
  300ms`.
- **Plates enter like lower thirds:** opacity, a 12px rise and 4px of blur over 300ms with
  `--ease-out`, staged 100ms apart where the order means something (the readout after a
  shot). Exits take 150ms. This is the one authored UI moment.
- High-frequency actions (setup nudges, club changes, swings) get no UI animation at all.
- **Reduced motion:** plates cross-fade on opacity only; broadcast camera moves become
  cuts; the ball still flies (it is the information, not decoration); ambient sway in
  grass, trees and flags keeps its physics but drops to a still pose after the shot ends.
- **The motion scan** (transitions-agent 0.11.2) scores 51. Its findings were read one by one:
  menus, selects and the dialog already close in 150ms (`data-closed:duration-150`, which
  it reads past to the 200 to 300ms enter); it takes the dialog and the sheet for dropdowns
  that should grow from a trigger, where modals stay centred and the sheet slides from its
  edge with `data-starting-style`; and it can't see the shared `DialogContent` animation
  through the account and yardage-book dialogs. Its one true finding, a submenu growing
  from its centre, is fixed. The tooltip it flags is never mounted.

## The course

The Experience surface. The bar is a TV still.

- **Light.** The sun sits where it really is for the course's latitude, longitude, date and
  tee time (NOAA's solar position equations). The sky is a physically based atmosphere
  (Hillaire 2020: transmittance, multiple-scattering and sky-view lookup tables), and the
  same atmosphere tints the distance (aerial perspective), which is most of what makes a
  telecast look deep. Shadows are cascaded. Exposure behaves like a broadcast camera: slow
  auto-exposure, no bloom halos, a filmic curve chosen by comparing captures.
- **Grass**, the PRD's own method: GPU-instanced blades near the camera (bent as curves,
  swayed by the wind field), shells in the mid-range where the grass is long enough to
  matter (rough and fescue), and a textured surface far away. **Mowing stripes** come from
  the blades' lean, not from paint: turf leaning away from you shows its lit sides and reads
  pale, turf leaning toward you reads dark, and the stripes swap when the camera turns
  round. Collar and fringe are their own heights. Rough is taller than the ball, so a ball
  in rough is partly hidden and the lie camera shows it.
- **Wind you can see:** flags, treetops and grass all sample one gusting wind field, the
  same one the physics flies the ball through.
- **Water** reflects the same sky, with wind ripples. **Trees** are instanced near and
  impostors far.
- **The golfer** is a matte lay figure (a sculptor's mannequin), procedurally posed by
  inverse kinematics from your own stroke: path, tempo and face. No face, no brand, no
  likeness.
- **Camera language:** down-the-line at address, ball-follow in flight, a reverse angle from
  behind the green as it lands, a low putt cam, and a minimal first-person mode for purists.
- **Each course has its own matter:** the links (fescue straw, gorse, grey sea), the
  heathland (heather, pine, birch, white sand) and the desert (caliche, creosote, hard light).

## Voice

Plain and exact, the way a good caddie or a good commentator talks. Numbers first,
adjectives rarely. "168 to the pin, plays 174 into the wind." "You came over the top: path
4° out-to-in, face 2° open to it." Buttons say what happens: "Tee off", "Enter the
event", "Sim the rest of the round", "Delete my swing traces". Refusals say what is missing
and what still works: "This build has no database, so scores aren't posted. Your round is
still verified and saved on this device."

Facts run as a sentence or sit in columns, never strung on middle dots: "3 rounds at Caliche
Wash, with a field of 75. Near home." One dot may join two facts in the score bug ("Par 4 ·
385 yd"), as a broadcast caption does. Copy never uses a dash. The only en dashes are
notation: a hazard's reach-to-carry range on the yardage book map ("236–262"), as printed
books mark it, an empty cell in a readout, and the separator in a tab's title ("Privacy –
Magnus").

A missing page is "Out of bounds", the golfer's word for ground that isn't the course.

## Do's and Don'ts

- Do keep every HUD plate opaque, on a token, measured.
- Do pair every score colour with its circle or square.
- Do reserve red for an under-par score and the ball's line.
- Do set numbers in tabular figures, wide.
- Don't use red for an error, a warning or a delete.
- Don't put frosted glass, gradients or glow over the course.
- Don't use tracked-caps eyebrows, angled sports panels, gold, or navy.
- Don't animate setup nudges, club changes or anything pressed many times a round.
- Don't invent a number. A fact the game doesn't have is a marked slot.

**Known linter false positives** (sloplint, outside hallmark's own flow): gate 20 (no
Hallmark stamp) is hallmark bookkeeping; gate 62 on Base UI's `[data-starting-style]` and
`[data-ending-style]` selectors, which only exist while animating.
