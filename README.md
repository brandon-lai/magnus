# Magnus

**A golf simulator in the browser where the swing is the product.** You swing with your hands: a mouse or trackpad, a finger, or a gamepad stick. One deterministic Rust physics core flies the ball. An amateur career takes a 17-year-old from a local handicap to the edge of the pro game.

- Live: https://magnus-golf.vercel.app (the game is at [/play](https://magnus-golf.vercel.app/play))
- Design direction: [DESIGN.md](DESIGN.md)
- Status: Phase 0 (one hole, the swing, ball flight, putting and the readout) is live and passes its measurable gate. Phase 1 (the career, three courses and the weekly medal) is built; production has no database yet, so the weekly board, player keys and cloud backups refuse with a message there. See [Status](#status).

## Run it

```bash
npm install
npm run dev                # http://localhost:3000, the game at /play
npm test                   # Rust tests (with calibration), JS determinism tests, and the wasm check
npm run build:wasm         # rebuild public/sim/magnus_sim.wasm from crates/sim
npx tsx scripts/bake-holes.ts   # bake the hole packages (npm run build does this first); without them holes bake on the device
DATABASE_URL=postgres://localhost:5432/magnus npm run db:migrate   # optional: accounts, the weekly board and cloud saves
node scripts/drive.mjs http://localhost:3000/play hole      # play a hole with real CDP input (GPU=1 for the GPU)
rustup run stable cargo run --release -p magnus-sim --example calibrate   # print the calibration tables
```

The Rust toolchain is pinned in `rust-toolchain.toml` (stable 1.100.1, wasm32-unknown-unknown).

Everything runs without a database. With local Postgres running, `npm test` also runs the database integration tests (`tests/db.test.ts`): they create a throwaway database, apply `supabase/migrations`, drive the real route handlers and drop it again. Set `TEST_PG_ADMIN_URL` if your server isn't at `postgres://localhost:5432/postgres`.

## How it fits together

```
 pointer / touch / gamepad ──► SwingInput (samples: t, x, y, triggers)
                                   │
 page (React, three.js) ◄──────────┤ JSON commands
                                   ▼
 Web Worker ──► magnus_sim.wasm (crates/sim): swing analysis → impact → RK4 flight → ground → putting
                                   ▲
 /api/verify (Node function) ──────┘ the same wasm, re-simulating a submitted round trace
```

- `crates/sim`: the one sim. It reads the stroke, builds the club delivery, runs the impact model (D-plane, gear effect and strike location), then flight (RK4 at 1 ms), ground, lies, putting, the caddie, the bot and the weekly seed. Its JSON API is in `api.rs`.
- `crates/replay`: a native binary that replays recorded traces, for the native-against-wasm determinism test.
- `game/`: the browser side, with the sim worker and client, swing input, conditions, the renderer (`game/render`) and the `Game` controller (`play.ts`).
- `scripts/bake-holes.ts`: bakes every hole into a package at build time; `game/render/package.ts` loads them (see [Hole packages](#hole-packages-baked-at-build-time-in-the-prds-format)).
- `components/game`: the HUD (readout, strobe, setup, scorecard and menu).
- `scripts/drive.mjs`: a CDP driver that plays the game with real input events, for verification and recordings.
- The pages: `/` (title), `/play` (the course: free play, a career round with `?career=`, or the weekly medal with `?weekly=1`), `/career`, `/weekly`, `/account` (the player key) and `/privacy`.
- `app/api`: the server, which runs the same `public/sim/magnus_sim.wasm` in Node (bundled through `outputFileTracingIncludes`).
  - `GET /api/weekly` returns this week's event from the server's UTC clock.
  - `POST /api/verify` takes `{trace, claimed, fingerprint}`, re-simulates every swing and returns the score the swings produce. It answers 200 when the round checks out, and 422 with reasons when the card, the shots, the week or the plausibility check fails. A round finished up to a day after the week rolls over still counts for its week.
  - `GET /api/leaderboard?week=` reads a week's board. `POST /api/leaderboard` takes the same body as `/api/verify` with a player key, checks the round again and posts it.
  - `/api/account` (POST, GET, PATCH, DELETE) makes, reads, renames and deletes a player key. `/api/saves` and `/api/saves/[id]` back up careers. `DELETE /api/traces` deletes your swing traces from the server. `/api/cron/purge` runs daily to delete traces past their keeping time.
  - Every route that stores something, or reads what was stored, answers 503 with a plain message while there's no database (`lib/db.ts`, `hasDatabase()`).

## Decisions

Every decision the PRD left open, or that the build forced, with its reason.

### Name: Magnus

Magnus is named for the Magnus effect. Backspin gives a golf ball lift, and lift sets carry. Carry within 3% of Trackman is the PRD's first gate. The working title "Fairway" was dropped.

Clash check (searched 3 December 2026). Each of these was rejected because a golf business or app already uses it:

- Cutline: Cutline Golf, a TrackMan simulator venue in Ohio.
- Turn Pro: Turning Pro, a golf practice app.
- PlusFour: PlusFour Golf, live scoring.
- Stimp: the Stimp golf app, and Stimp.App.
- TourBound: TourBound Golf Academy, which has a simulator.
- Fescue: two golf apps.
- Muni: Muni Golf, simulator software.

No golf product named Magnus turned up. A formal trademark search is part of the lawyer review left for Brandon.

### Production address: magnus-golf.vercel.app

The brief asked for magnusgolf.vercel.app. Re-checked before the project was created, and again at the first deploy: it answers DEPLOYMENT_NOT_FOUND, but Vercel refuses to assign it ("owned-on-other-team"), because another team holds the alias. magnus-golf.vercel.app is this project's production domain. Every push to `main` deploys it.

### Stack

- **Next.js 16 (app router) + React 19 + shadcn/ui on Base UI + Tailwind 4.** The career screens are Operate surfaces with menus, tables, dialogs and forms, which shadcn covers with real keyboard behaviour. The weekly event's verify endpoint is a Vercel Function in the same deploy, so the game, the career and the server ship as one unit from one push. Vite with separate Vercel Functions would work too, but it would split the routing and the deploy for no gain here.
- **The sim is Rust, compiled to wasm32-unknown-unknown with plain C-ABI exports and a small hand-written JS glue (`lib/sim/wasm.ts`), with no wasm-bindgen.** The API is JSON in and JSON out over linear memory. That keeps the module free of generated glue that could drift between builds.
- **Rust on Vercel: the built wasm is committed, and `npm test` rebuilds it from source and fails if a single byte differs (`scripts/check-wasm.mjs`).** Vercel's build image has no Rust. Installing rustup on every build would add minutes and a toolchain that floats with whatever rustup serves that day. A committed artefact with a byte-for-byte check is reproducible and reviewable.
- **The server re-simulates with the same wasm in a Node function, not native Rust.** The browser and the server then run the same bytes, so the server's score equals the client's by construction. The native build still exists, and the determinism test pins native and wasm to bit-identical results on recorded traces.
- **No AI and no paid APIs.** The caddie and the coach are rules in the sim (`caddie.rs`), not a model.

### Renderer: three.js `WebGPURenderer` with TSL node materials

Measured, not assumed. The bench in [bench/renderer/RESULTS.md](bench/renderer/RESULTS.md) draws the same scene in both engines: 522k terrain triangles, 250k instanced grass blades and 400 shadowed trees. Medians at 1920×1080 on this Mac's M3 Pro GPU through headless Chrome:

| Engine | WebGPU, 4 batched | WebGL2, 4 batched | Bundle, gzipped |
| --- | --- | --- | --- |
| three.js r187 | 1.70 ms | 1.93 ms | 219 kB |
| Babylon.js 9.38 | 2.05 ms | 2.02 ms | 456 kB |

Speed is a near tie, so it didn't decide. three.js is half the download. TSL compiles one shader source to WGSL for WebGPU and to GLSL for the WebGL2 fallback, and the grass, terrain, water and sky are all custom shaders. The fallback to WebGL2 is automatic and uses the same materials.

### Dynamic resolution steers by GPU time

The renderer records GPU timestamps, and the resolution scale follows measured GPU time per frame. The frame interval can't tell a slow GPU from a capped frame rate. Chrome's energy saver and 30 Hz screens hold frames at 33 ms whatever the load, and the first build cut the course to 60% resolution for nothing because of it. Where a backend can't time the GPU, a resolution cut is a trial, kept only if frames got faster.

### Determinism

- Every transcendental goes through the `libm` crate (`crates/sim/src/math.rs`), because native builds would otherwise call the platform's libm and differ from wasm in the last bit.
- No `mul_add` and no fast-math.
- RK4 at a fixed 1 ms step, a fixed iteration order, and the sim's own seeded PRNG (`rng.rs`).
- **Test:** `tests/determinism.test.ts` replays recorded round traces through the wasm module and through the native `magnus-replay` binary, then compares every f64 of the final state as bits.

### Physics sources

Each constant has its source in a code comment.

- **Aerodynamics** (`aero.rs`):
  - the form follows Smits & Smith (1994), "A new aerodynamic model of a golf ball in flight", *Science and Golf II*;
  - the drag crisis follows Lyu, Kensrud, Smith & Tosaya (2018), "Aerodynamics of golf balls in still air", *Proceedings* 2(6) 238;
  - spin decay follows Tavares, Shannon & Melvin (1999).
- **Ground** (`ground.rs`): Penner (2002), "The run of a golf ball" and "The physics of putting", *Can. J. Phys.* 80. Green speed comes from the USGA Stimpmeter booklet's 1.83 m/s release.
- **Air density** (`atmos.rs`): temperature, altitude and humidity.
- **Wind** (`wind.rs`): varies with height (a log profile), with seeded gusts and lulls.

### Calibration against Trackman's 2023 tour averages

Source: Trackman, "Introducing Updated Tour Averages" (2 May 2024), https://www.trackman.com/blog/introducing-updated-tour-averages, PGA Tour 2023 table. Trackman normalises to 25 °C, sea level and no wind, and the checks fly in the same air. Both checks run in `cargo test` (`crates/sim/tests/calibration.rs`). Every club passes, not just the driver and 7-iron the PRD names.

**Check (a): Trackman's launch conditions (ball speed, launch and spin) through the flight model.** This is the PRD's success metric, "same launch conditions". Distances are in yards, and land angle in degrees.

| Club | Carry target | Carry | Δ | Apex target | Apex | Land target | Land |
|---|---|---|---|---|---|---|---|
| Driver | 282 | 275.2 | −2.4% | 35 | 34.7 | 39 | 37.6 |
| 3-wood | 249 | 252.7 | +1.5% | 32 | 33.7 | 44 | 45.6 |
| 5-wood | 236 | 240.1 | +1.7% | 33 | 34.5 | 48 | 47.8 |
| Hybrid | 231 | 228.4 | −1.1% | 31 | 32.9 | 49 | 47.4 |
| 3-iron | 218 | 223.3 | +2.4% | 30 | 30.4 | 48 | 45.5 |
| 4-iron | 209 | 213.6 | +2.2% | 31 | 30.0 | 49 | 46.1 |
| 5-iron | 199 | 203.0 | +2.0% | 33 | 30.9 | 50 | 47.7 |
| 6-iron | 188 | 190.1 | +1.1% | 32 | 34.0 | 50 | 50.8 |
| 7-iron | 176 | 175.0 | −0.6% | 34 | 34.4 | 51 | 51.9 |
| 8-iron | 164 | 164.2 | +0.1% | 33 | 34.4 | 51 | 52.6 |
| 9-iron | 152 | 153.0 | +0.7% | 32 | 33.9 | 52 | 53.0 |
| Pitching wedge | 142 | 138.5 | −2.4% | 32 | 33.3 | 52 | 53.7 |

Max |carry error| 2.44%. Apex: max 6.3%, rms 4.5%. Land angle: max 6.0%, rms 3.6%.

**Check (b): a tour-average delivery (club speed, attack angle, dynamic loft and a centred strike) through the impact model, then the flight model.** Speeds are in mph and spin in rpm.

| Club | Club speed | Ball target | Ball | Launch target | Launch | Spin target | Spin | Carry target | Carry | Δ |
|---|---|---|---|---|---|---|---|---|---|---|
| Driver | 115 | 171 | 171.0 | 10.4 | 10.4 | 2545 | 2545 | 282 | 275.2 | −2.4% |
| 3-wood | 110 | 162 | 162.0 | 9.3 | 9.3 | 3663 | 3663 | 249 | 252.7 | +1.5% |
| 5-wood | 106 | 156 | 156.0 | 9.7 | 9.7 | 4322 | 4322 | 236 | 240.1 | +1.7% |
| Hybrid | 102 | 149 | 149.0 | 10.2 | 10.2 | 4587 | 4587 | 231 | 228.4 | −1.1% |
| 3-iron | 100 | 145 | 145.0 | 10.3 | 10.3 | 4404 | 4404 | 218 | 223.3 | +2.4% |
| 4-iron | 98 | 140 | 140.0 | 10.8 | 10.8 | 4782 | 4782 | 209 | 213.6 | +2.2% |
| 5-iron | 96 | 135 | 135.0 | 11.9 | 11.9 | 5280 | 5280 | 199 | 203.0 | +2.0% |
| 6-iron | 94 | 130 | 130.0 | 14.0 | 14.0 | 6204 | 6204 | 188 | 190.1 | +1.1% |
| 7-iron | 92 | 123 | 123.0 | 16.1 | 16.1 | 7124 | 7124 | 176 | 175.0 | −0.6% |
| 8-iron | 89 | 118 | 118.0 | 17.8 | 17.8 | 8078 | 8078 | 164 | 164.2 | +0.1% |
| 9-iron | 87 | 112 | 112.0 | 20.0 | 20.0 | 8793 | 8793 | 152 | 153.0 | +0.7% |
| Pitching wedge | 84 | 104 | 104.0 | 23.7 | 23.7 | 9316 | 9316 | 142 | 138.5 | −2.4% |

Max |ball speed error| 0.00%. Max |carry error| 2.44%.

What's fitted and what's predicted (`crates/sim/src/calibration.rs`):

- **Fitted:**
  - one ball's lift and drag across all twelve clubs;
  - per club, an effective COR from Trackman's smash factor and a spin-transfer factor from its spin rate.
- **Derived:** the dynamic loft for clubs Trackman doesn't publish, by inverting the launch angle.
- **Predicted:** carry, apex and land angle, and everything off-centre, open, closed, steep or shallow.
- **Disclosure:** the driver's fitted effective COR is 0.884, above the USGA's 0.830 limit for the face alone. The effective figure folds in the club's mass ratio and the face's flex, which the model doesn't separate, so it isn't a claim about any real driver.

### The swing

- **No power meter and no timing bar.** The sim reads club speed from the stroke's speed through impact, path from its direction, and tempo and face rotation from the transition. The input is the same model on every device:
  - mouse and trackpad;
  - touch;
  - gamepad: the stick swings, and the triggers turn the face.
- **The trace stays on screen after the shot** (the strobe), with a readout of club and ball numbers and a plain-language line naming the cause of the miss.
- **Curve and wind push are reported apart.** A launch monitor's raw curve is the landing's distance from the start line, so a crosswind reads as a draw or a fade; that's why Trackman offers "normalised" numbers. The sim flies a still-air twin of every launch alongside the real ball until it lands. Curve is where the twin had got to, and the wind push is the rest. In still air the push is exactly zero, and the shape words (fade, slice, draw, hook) come only from the curve. A tree before the landing hides the push, because it changes the flight too.
- **The caddie's read keeps its causes apart too** (`crates/sim/src/caddie.rs`). Before you swing it flies a stock swing with each club three ways: in today's wind, in calm air, and in calm air from level ground. The wind's push is the first minus the second; the stance's curve is the second minus the third. So it never blames the wind for a side slope or the slope for the grass. A render caught it doing both: from the rough on a 2° side slope it said the stance would send the ball 10 yards left, which was really the rough shutting the face.
- **Keyboard swing: hold Space to take the club back, release to swing.** It's a timing input for players who can't drag. The sim knows the device, and a keyboard swing never counts in ranked play (the weekly leaderboard).
- **Difficulty is information only, never physics.**
  - Learn: everything Amateur has, plus an aim line with the stock shot's path trail, and on the green a putt preview that rolls the caddie's pace along *your* aim. It shows the miss and leaves the line to you.
  - Amateur: the caddie's club and reads, and a slope grid on the green.
  - Tour: none of these.
  - Every level keeps the player's own reads (the lie up close, crouching, walking the line and the yardage book), because any golfer has them.
- **Pressure** (open question): a seeded wobble on tempo only. Its sigma is 0.15 of the tempo ratio at full pressure, and composure from experience in contention cuts it by up to 75%. Why:
  - It never touches the path or the face the hands made, so a pressure miss still has a cause the trace shows.
  - At 0.15, a smooth 3:1 tempo varies by about as much as a club golfer's tempo does from swing to swing.
  - It never reaches zero, because pressure never does.

### Reading the shot

The PRD's "walk up and read the shot". All of it is information: none of it touches the physics, and none of it aims for you.

- **Walking up.** After each shot the camera walks the golfer to the ball. At address, "Look at the lie" puts the camera down at the ball, close enough to see how it sits.
- **Wind** shows where a golfer looks for it: the flag, the treetops and the grass, all moved by the same gusting field the ball flies through. The shot plate's arrow gives its speed and whether it's into you, helping or across. The caddie turns it into yards and a club: "168 to the pin, plays 174, into the wind. 6-iron."
- **The caddie never lines you up.** Rule 10.2b(4) bars a caddie from standing behind a player to help with the line, so the read is words and numbers and you set the aim. The caddie speaks at Learn and Amateur; in a career only once you've hired one.
- **Green reads.** Crouch behind the ball (C) and walk the line (W) at every difficulty.
  - Walking the line gives the rise in inches and the side slope in percent, and where the slope is strongest. Under 0.15% it calls the putt straight. Between 0.15% and 0.4% it says the putt only leans one way: a 0.3% tilt still moves a 20-footer about three inches, so "straight" would be a wrong read, but it's too little for feet to be sure of.
  - The caddie's putt read is the sim itself (`crates/sim/src/putt.rs`). It rolls a centred stroke through the same physics with the cup taken out, and walks the aim and the pace until the ball crosses the hole's centre and would finish 17 inches past it. That's the pace Pelz measured holing the most putts.
  - It says where to aim and "hit it like N feet": the level putt the same stroke would hole. A practice putt shows its pace in the same unit, so the two can be matched.
- **The yardage book** (B, or the Yardage book button at address; `crates/sim/src/book.rs`, `components/game/book.tsx`):
  - **It's drawn from the ground the ball plays on.** The sim traces every surface's outline and the green's contours (marching squares, with exact crossings) from the same fields the ball rolls on, so the book can't disagree with the ground. It runs in the worker once per hole, about 20 ms and 22 KB, while the view from behind the tee shows the hole, so the book opens at once.
  - **The hole page** shows the front, middle and back of the green and the pin, from your ball. Arcs at 100 to 300 yards measure to the middle of the green, the way courses paint them on plates and books print them. Your club's stock carry in still air is an arc on your aim. Every bunker and water in play has two figures: the yards from your ball to reach it, and to carry it. The map labels what fits without overlapping, and the list beside it has every hazard.
  - **The green page** shows contours every 5 cm, heavier every 20 cm, and the high and low points. It also gives the pin today, in yards on and from the nearer side, the depth, and the speed on the Stimpmeter.
  - **At Learn and Amateur** the green page adds slope arrows and the fall at the hole ("falls toward the front, about 3.5%"), and the hole page adds what the club plays today.
  - **At Tour** the book is what the Rules let a player carry. Interpretation 4.3a/1 (USGA, 2019) limits a green's drawing to 3/8 inch to 5 yards (1:480), on a page no larger than 4¼ × 7 inches. Tour draws the green at that scale, without arrows. The scale is in CSS inches (96 px to the inch), so a low-density screen or browser zoom draws it larger. The Rules allow handwritten notes too; the book has none, because a note would be the game's and not the player's.
  - **It opens only at address, and no stroke can start while it's open**, wherever focus is. Escape or B closes it. Focus starts on the open page's tab, and the arrow keys turn pages.
  - **On a phone,** the setup sheet closes as the book opens. Two modal dialogs open at once would both close on one Escape.

### Lies and ground: physics, never a penalty number

- **The ground follows Penner's measurements** (`crates/sim/src/ground.rs`; Penner 2002, "The run of a golf ball" and "The physics of putting"). A landing ball dents the turf and rebounds off the crater's tilted face, with restitution that falls with impact speed; then it skids, spins up and rolls, and on a slope it rolls as a sphere does. With enough backspin on soft ground the rolling exit runs backwards: spin-back.
- **Every surface scales Penner's green.** Firm ground (links fairways, desert hardpan) dents less and returns more, and rough and sand dent more and return less. Firmness and green speed are set per course and per day, rising through an event. Those scales are ours, set so the run-out matches what tour players see: a tour drive runs about 20 yd on a medium fairway and more on a firm links, a tour 7-iron checks within a few yards on a green, and a tour pitching wedge spins back a yard or three on a soft one.
- **A lie changes four things the impact model already understands** (`crates/sim/src/lie.rs`):
  - friction between face and ball: grass, sand or water between them cuts spin, and the ball jumps (the flyer);
  - club speed lost to grass or sand before the ball;
  - the face, when long grass wraps the hosel and shuts it;
  - where the ball sits (perched up, sitting down, below the surface), which moves the strike up or down the face and decides whether the club meets turf or sand first.
- **Every lie the PRD lists is built:**
  - a tight fairway lie, and an old divot about one fairway lie in thirty;
  - first cut; rough lying cleanly, sitting down, or sitting up (a fluffy lie the club can slide under); deep rough;
  - a bunker lie that's clean, plugged or a fried egg, from how hard the ball came in;
  - pine straw, and hardpan, where a club that bottoms out early bounces into the ball and catches it thin instead of digging;
  - uphill and downhill, which add or take away loft and attack;
  - the ball above or below the feet, which turns a lofted face left or right by atan(tan(loft)·sin(slope)) and moves the path.

### The golfer and the camera

- **The golfer is procedural, not motion-captured** (`game/pose.ts`, `game/render/golfer.ts`). The PRD allows procedural IK, and no CC0 capture of a golf swing turned up that we could match to our own stroke model. The address is built backwards from the club, as a fitter would: the club's lie and length put the hands, the hands put the shoulders, the shoulders put the hips, and the hips put the feet. Stance width, open or closed stance, ball position, weight and grip-down all move the body.
- **What the body does on screen is what the hands did.** The live stroke drives the backswing and the downswing sample by sample, so a quick transition looks quick. The path and face the sim delivered shape the release: an out-to-in path swings the follow-through left, across the body, and the clubhead turns through impact with the face the sim delivered, so an open face stays open into the follow-through. A practice swing is drawn the same way, without a ball.
- **The camera speaks the broadcast's language:**
  - at address, from behind the golfer down the line, with the ball about 72% down the frame (the TV framing);
  - in flight, the camera holds while the tracer draws, then cuts ahead to a reverse angle from beside the landing, or from behind the pin when the ball is coming into the green;
  - on the green, a putt camera far enough back to hold the whole golfer, the ball and the cup;
  - a ball-follow camera, chosen in the menu;
  - first person at address, chosen in the menu, for purists. The golfer is hidden there and in the close lie view.

### The look: sky, light, grass and water

The PRD's bar is "it looks like television", and a Sunday broadcast is light and matter behaving. Each piece is written from a published method and runs in the same TSL node materials on WebGPU and WebGL2. The method sources are in [CREDITS.md](CREDITS.md).

- **The sky is physically based** (`game/sky.ts`, `game/render/skydome.ts`). It follows Hillaire's method: transmittance, multiple-scattering and sky-view lookup tables for Rayleigh and Mie scattering and ozone, through an Earth-sized atmosphere, computed on the CPU for each hole as the sun moves on through the round (about 0.2 s, and identical on WebGPU and WebGL2). The same table gives the haze between the camera and a far green (aerial perspective), so distance reads as air, not fog.
- **The sun is where it really is.** NOAA's solar position equations (`game/sun.ts`) take the course's latitude and longitude, the date (the event's week in a career, the ISO week's day in the weekly medal, the course's championship date in free play) and the tee time, which moves on through the round. A late tee time at Gannet Head (56° N) gets long, low, amber light; midday at Caliche Wash (34° N) gets a high white sun and short shadows.
- **Exposure is a camera's.** ACES filmic tone mapping, with the exposure metered from the sky's light on each hole, so the sky and the turf share one exposure instead of each being painted bright. Shadows are 2,048-texel PCF.
- **Grass follows the PRD's own three tiers:**
  - **near:** instanced blades from just behind the camera to about 15 m ahead, a sparser field of rough out to about 30 m, and a dense patch around the ball for the lie view, so rough swallows a ball and a fluffy lie looks fluffy up close (`game/render/grass.ts`). Nothing is stored per blade: each instance hashes its world cell for its place, height, lean and tint, so blades stay put while the grid slides with the camera. Roots sit on the hole's own height grid, and each blade takes its height, density and colour from the maps the ground paints with, so a blade is the ground it stands on, stood up;
  - **mid-range:** the ground's own textures: mowing stripes that swap light and dark as you look with or against the grain, as mown turf does, a collar and fringe around every green, and first cut against rough;
  - **far:** the terrain's coarser levels (four nested levels in all).

  Fairways, tees and greens grow no blades. Real turf there is millimetres apart, and a sparse fuzz of blades on it read as a dirty disc, so the ground's grain draws it. Phones and narrow windows draw about half the blades.
- **Wind is visible where a golfer looks for it.** The flag streams downwind, treetops sway with the sim's own wind at their height (it grows with height, as the flight's does), and gust fronts travel downwind across the rough. The grass wind follows the gokayfem/glsl-studies wind study (MIT): a sin⁸ pulse per gust front under a slow envelope, with per-blade gain, lag and flutter and a cantilever bend toward the tip.
- **Water** has Schlick's Fresnel term (F0 0.02, water's), reflects the sky it sits under, ripples with the wind, and glints where the sun hits it.

### Sound

- **Every sound is synthesised in the browser with WebAudio** (`game/audio.ts`). There are no audio files to download or license, and the strike can follow the contact exactly, which recordings can't. A sample library would need dozens of recordings per club to say what one formula says.
- **The strike tells you the contact before the flight does** (PRD: "a thin 7-iron sounds wrong before you see it"):
  - a clean iron is a short, bright click, with the divot after the ball on a descending blow;
  - a thin iron is the leading edge on the ball's equator: no compression, and a high sting that rings about three times as long;
  - a fat iron is the ground first, a low thud, then the ball, muffled;
  - off the sweet spot, the head's own modes ring on; far out on the heel you hear the hosel;
  - a driver is the loudest and brightest sound in the bag, and it goes dull off the toe;
  - grass between the face and the ball takes the click off;
  - a bunker shot is a splash, because the club never touches the ball;
  - a putter is a short tock.

  `node scripts/drive.mjs <url> sound` renders each strike offline and measures its brightness (spectral centroid) and ring time, then checks each of those claims.
- **The ball** lands by surface: a thud on the fairway, a soft one on the green, a swish in the rough and a sandy one in a bunker. The cup rattles, and water splashes. Each is panned and quietened by how far it is from the camera.
- **Wind** is a low bed that follows the gust at head height.
- **The gallery scales with the event.** Nobody is watching a local event, free play or the weekly medal. A junior event draws 25, college 40, a mid-amateur 30, open qualifying 120, an elite amateur 150, and a team match 1,500, with half as many again for a final round. Those numbers are my own. A holed putt, a chip-in or an approach stopped close gets applause from the people who'd see it.
- **Nothing makes a sound until the player's first press, tap or key,** which is both the browser's rule and the PRD's. The menu's Sound setting is On, Quiet or Off, and the choice is kept in this browser only.

### Courses: three originals, in three styles

| Course | Style | Where (invented) | Par, back tees | What it asks |
| --- | --- | --- | --- | --- |
| Gannet Head | Links | An east-coast firth, 56.4° N, 6 m up | 72, 6,835 yd | Wind, firm running ground, pot bunkers, fescue and gorse |
| Ling Common | Heathland | Sandy commons, 51.3° N, 60 m up | 72, 7,030 yd | Pine and birch corridors, heather carries, softer turf, calm air |
| Caliche Wash | Desert | A high basin, 33.7° N, 760 m up | 72, 7,079 yd | Target golf: turf islands in hardpan and scrub, saguaros, water carries, thin air |

- **Why these three of the PRD's five styles:** they differ most in what the ball does. Wind and run on the links, trees and soft greens on the heath, and on the desert hardpan that bounds away and thin air that carries about 4% further (the sim's own figure for a tour driver and 7-iron at 760 m). Parkland is the look every golf game ships, and sandbelt plays too much like heathland to earn a slot.
- **The licensed slot:** Ling Common holds it (`licensed_slot` in its course file). See open question 4.
- **Built from authored hole specs.** Every hole's routing, fairways, bunkers, trees, water and green is placed by hand in `scripts/courses.mjs`. The sim (`course.rs`) turns that data into terrain, so the physics and the picture come from the same functions.
- **Greens are authored on purpose.** The PRD says no green ships without a real scan or an architect's contour file, so each original green's contours (crowns, tiers, hollows) are written as data. For the two inland courses, the generator warns when:
  - a pin sits on more than a 3.5% slope, or less than 2.5 m inside the edge;
  - a bunker sits within 2.5 m of a green or 10 m of a tee;
  - water sits within 7 m of a green.

  Both generate with no warnings. Gannet Head was placed by eye before the lints existed, and its pot bunkers sit hard against the greens on purpose, as links pots do.
- **Every hole is played.** A bot plays every hole of every course from both tees in `npm run test:courses`, and fails any hole it can't finish within par + 3.
- **Trees meet the ball where they're drawn.** The sim's trunk radius and crown height for each kind match the drawn tree. A Scots pine's crown sits in its top third over a bare trunk, and a saguaro is a 22 cm column with no canopy.

### Hole packages: baked at build time, in the PRD's format

- **A package is one hole's ground** as a gzipped glTF binary, `public/holes/<key>/<course>/<NN>.glb.gz`. That's the format the PRD names:
  - meshes quantized to 16 bits (KHR_mesh_quantization) and compressed with meshopt (EXT_meshopt_compression);
  - three ground maps in KTX2, Basis UASTC with Zstd (KHR_texture_basisu), which the device transcodes to its GPU's own block format.
- **Gzipped at build time.** Meshopt's output is designed to be gzipped after; that saves 40% over all holes. Vercel's CDN compresses only an allowlist of MIME types, and glTF isn't on it, so the bake gzips each package and the browser inflates it with `DecompressionStream`. The prefetch inflates the next hole too, so this costs nothing at the tee.
- **Baked by the code that bakes on the device.** `scripts/bake-holes.ts` runs the same wasm sim for heights and surfaces, and the same builders (`game/render/ground.ts`) for the meshes and maps. The loader (`game/render/package.ts`) snaps every vertex back onto its grid sample and rebuilds the normals with the device bake's own function. The ground's shape is therefore identical. The maps differ only by block compression: rendered both ways, Ling Common's 5th differs by 45.6 dB PSNR, which the eye can't see.
- **No normals in the package.** They follow from the height grid, which the package carries anyway for the lie and the green read. Shipping them cost 2.2 MB a hole. 8-bit octahedral normals were smaller, but about 1° off, which is too coarse for 1–2% green slopes.
- **Two variants:** full, and lite for phones, with every other sample on the hole level. Measured over all 54 holes, as downloaded:

  | Variant | Mean | Largest | An 18-hole round |
  | --- | --- | --- | --- |
  | Full | 3.4 MB | 6.3 MB | 53–66 MB |
  | Lite (phones) | 2.4 MB | 4.3 MB | 38–48 MB |

  The PRD's budget is 25 MB a hole.
- **Versioned by content.** The directory key hashes everything a package is made from: the wasm, the builders, the palette, the course files and the bake script (`lib/holes-key.cjs`). The client asks for its own build's key, so it can't load a package made by other code. A missing or unusable package falls back to baking on the device.
- **Loaded before you reach the tee.** The first hole downloads while the physics and the renderer start. Each next hole downloads while you play the one before. On this Mac a hole loads in about 0.3 s from its package, against 0.7–1.2 s baked on the device. A prefetched hole loaded in 0.1 s.
- **Built, not committed.** 316 MB of packages would weigh down every clone. `npm run build` bakes them (about 140 s for all 54 holes on an M3 Pro) into `.next/cache`, which Vercel keeps between builds. A build whose inputs haven't changed copies them instead of baking again.
- **Cached by a service worker** (`public/sw.js`, production only). Packages, the wasm and the texture transcoder come from the cache first, which is safe because every one of their URLs is versioned by content. A new build's packages replace the old ones. Pages and the API always go to the network. The same files also carry year-long `immutable` HTTP cache headers.
- **Bandwidth:** a full-detail round downloads about 60 MB the first time and nothing after. Vercel's Hobby plan includes 100 GB of transfer a month, about 1,600 first rounds. Past that, a CDN or a paid plan is Brandon's call.

### Conditions

- **Free play:** each course plays on its own championship date (the links in mid-July, the heath in mid-June, the desert in late February), with the sun placed for the course's latitude, longitude and date. The player picks the tee time, and in free play that moves only the sun.
- **Career events:**
  - **Venue by week:** the links-only events play Gannet Head. Otherwise winter weeks play Caliche Wash, high summer plays Gannet Head, and spring and autumn play Ling Common.
  - **Tees:** local and junior events play the medal tees, and everything else plays the back tees.
  - **Four pin sheets:** each round plays that day's pins, Thursday's to Sunday's, and the greens get 0.3 ft quicker and a little firmer each day.
  - **Tee times matter:** the draw puts you early on Thursday and late on Friday, or the other way round, and weekend times run from mid-morning. The wind follows a daily curve, with a morning lull and a peak near 15:00, so early groups get calm air and late groups get the wind.
  - **Pressure holes** start about 3¾ hours after your tee time, when you'd really reach the 16th.

### Weekly events

Nine holes from the medal tee, from a seed for the ISO week: the same course, pins and weather for everyone. The course rotates through the three by week. Nine holes is a sitting, about 20 minutes, so a player can finish one between other things.

- **`/weekly`** shows the week's setup (course, nine, pin-sheet day, wind, air, firmness, green speed and the closing time), your rounds from this browser and the board. `/play?weekly=1` plays it.
- **Every round is checked as it ends.** The browser sends the round's trace to `/api/verify`, which replays every swing and returns the score the swings make. The round-over panel and `/weekly` show that verdict, so a player sees the server agree before posting anything.
- **Everyone plays with Amateur help** (caddie suggestions and the green slope grid), and the help menu is locked during a weekly round. Help is information, not physics, but the Learn putt preview is a real edge on a shared board, and Tour's nothing-at-all would punish new players. Amateur is the middle, and the same for everyone.
- **The sun follows the pin sheet.** The round is dated to that week's Thursday plus the pin-sheet day, so a Sunday-pin week plays under Sunday's sun.
- **Play it as often as you like; you post one card.** Posting is a separate, explicit action from `/weekly`, and the first card you post for the week is the one that stands. That still lets a player choose which round to post. The true medal rule, declaring before you tee off, needs the server to register the start of a round, so it waits for the database (see [Cuts](#cuts-so-far)).

### Accounts, the weekly board and cloud saves

- **The database is Postgres, built and tested locally, and not yet in production.** Supabase's free tier allows two active projects per user, and both are taken by other live products. Pausing one is Brandon's call, not mine, so production runs with no database. The steps that finish it are in [Finishing the database](#finishing-the-database).
- **Without a database, nothing pretends.** The game, the career and local saves all work. The weekly event plays, and `/api/verify` still checks the round and returns the verified score. Posting to the board, making a player key and cloud saves answer 503 and say there's no database.
- **An account is a player key, not an email.** A key is `mgk_` and 24 random bytes. The browser keeps it, and the server stores only its SHA-256, so a leaked table signs nobody in. The account holds only a name on the board, the cards posted under it and career backups, so an email address would be personal data held for nothing. There's no paid auth service and no password to reset. To play on another device, you copy the key across. Lose it and the account is gone, which the account page says before you make one.
- **Board names** are 1 to 32 letters, numbers, spaces, apostrophes, dots and hyphens. A real professional's name is refused, by the same blocklist the generated field is checked against (the sim's `blocked` command).
- **One card per player per week, and one name per round.** The first verified round you post for a week stands, and a second post answers 409. The fingerprint is the hash of the sim's final state, and it's unique per week, so the same swings can't be posted again under a second name.
- **Posting checks the round again.** `POST /api/leaderboard` re-simulates the trace rather than trusting an earlier `/api/verify` answer. It also needs the card and fingerprint the browser worked out, so every posted score is a browser-against-server determinism check.
- **Swing traces are kept only as long as ranked play needs them:** until a week after the board closes, long enough to re-check a disputed score. Expired traces are deleted before every post and by a daily job (`vercel.json`, `/api/cron/purge`, which answers only to `CRON_SECRET`). You can delete your traces at any time, and your scores stay, because they were verified when you posted them. Deleting the account deletes everything under it.
- **Row level security is on for every table, with no policies.** Only the server, connected as the owner, reaches the data. Supabase's public keys reach nothing, and nothing in the browser talks to the database directly.
- **Migrations are files** in `supabase/migrations`. `npm run db:migrate` applies them to local Postgres, and `supabase db push` applies them to Supabase.
- **The server re-simulates in Node, with the same wasm file the browser runs,** not a native Rust build. One artefact means the server can't drift from the browser, and the native-against-wasm test proves the two builds agree anyway. Vercel's Node runtime runs wasm with no extra toolchain.

### Privacy: swing traces are personal data

A swing trace is how your hands move, so Magnus keeps as few as it can. `/privacy` says what is kept, where and for how long, and has the delete buttons.

- **A trace holds** the stroke samples (time, position on the swing pad, triggers), the setup, the aim, the time into the round and the pressure, and nothing about the device beyond its kind (mouse, touch, gamepad or keyboard).
- **In the browser:** careers hold scores and never traces. Weekly rounds keep their traces in IndexedDB until a day after their week closes, when a round can no longer be posted, and are deleted the next time you open `/weekly` or start a weekly round. Free play and practice swings stay in memory only.
- **On the server:** checking a round stores nothing. Posting stores the card, the fingerprint and the trace, until a week after the board closes, `/privacy` deletes your traces from the server at any time, and deleting the account on `/account` deletes everything under it.
- **Posting is the consent.** The Post button sits beside a sentence saying what posting sends and how long it's kept, and nothing is sent to be stored without that press.
- **`/privacy` says whether this copy has a database,** read when the page is built, so production says plainly that the server keeps nothing at all yet.
- **Career backups are manual:** Back up, Restore and Delete backup on `/career`, with a player key. Automatic sync would mean sending saves nobody asked to send, and conflict rules for two devices; a button is honest about what leaves the browser.

### Rulesets (open question): 2028 by default, 2026 as "classic"

Both ship. All eligibility lives in versioned ruleset files written in Magnus's own words. Offering the 2026 rules costs one data file, and it lets players who know today's system play it.

### The career

The engine is `lib/career/engine.ts`. It applies the ruleset data and never holds eligibility of its own. The field and every event run in the Rust sim (`field.rs`, `event.rs`), the same wasm the course uses.

- **A season is 52 weeks.** Every event on the calendar is simulated each week against the generated field, so the world amateur ranking comes from every event, not only yours. Ranking points count fully for 52 weeks, then fade linearly to zero at 104. That's the shape of the real rankings, in our own numbers.
- **Local events are club fields.**
  - The generated field is two groups. The 3,200 ranked golfers are the world's competitive amateurs (median index about +0.5). Then come about 600 club golfers from your own country: unranked members averaging about a 3 index, nine in ten between +1 and 7. Every one of the 13 countries you can play for gets its full 600.
  - A club championship, county amateur, state amateur or state junior takes a share of its field from the ranked golfers of your region, your own country's first, and fills the rest with club golfers. The shares are data, in the ruleset's `ranked_share`: 5%, 15%, 35% and 30%.
  - Who enters a local event is an even draw among golfers free that week who meet the entry limits. National events still lean toward the better and better-ranked golfers, who chase them. Club golfers play nothing but local events.
  - **Why:** the first version drew local fields from the ranked golfers alone, leaning toward the best. Simmed over 12 careers, a new 1.8 golfer finished at a median 98th percentile in county amateurs and last in club championships, behind winners at five to six under a round: a national field with a club's name on it. Now, across 24 new careers entering each event once, the same golfer's median finish is in the top 27% of a club championship and the top 39% of a county amateur, with winners about 2 and 3 under a round. A state amateur (67%, winners near 4 under) is a step up, as it should be. The national junior open beside them is unchanged: a median 94%.
- **Your hands are the skill.**
  - Only rounds you play move your handicap. A simmed round holds your index exactly.
  - The index is the mean of the best 8 of your last 20 differentials, and a differential is the score minus the course rating. The rating is par + 1, plus a tier offset: local −1, junior −0.5, college 0, elite and team +0.5, open qualifying +1.
  - These are our own simplification of a handicap system, not any federation's formula.
- **What the character gains** changes only what a swing can reach or how a simmed round goes, never what your input does:
  - driver speed from fitness: +0.03 mph a week to age 21, or +0.12 with a trainer, capped at 112 and 118;
  - a fitting, which affects the sim's kit fit;
  - a caddie, about 0.3 strokes a round in simmed rounds, plus a club, what it plays today and green reads on the course;
  - a coach, who makes simmed rounds steadier and reads your miss;
  - composure from experience in contention: +0.03 for each final round you start within three of the lead. It shrinks the pressure wobble on tempo.
- **Money.** A used bag and $2,400 to start, plus $1,500 of family support each season.
  - Costs: entry fees; travel ($40 home, $180 region, $520 national, $1,400 abroad); a caddie at $150 an away event; a coach at $60 a week; a trainer at $45 a week.
  - A week off can be a work week, which pays $350 and gives less recovery.
  - When the money runs out, the team goes first.
- **Fatigue.**
  - Each round adds 0.05, and a rest week clears 0.18.
  - Fatigue widens tempo variance in the swing itself (`FATIGUE_TEMPO` in `swing.rs`) and spreads your simmed scores. Too many weeks in a row hurts tempo consistency, as the PRD asks.
- **Play modes for each event:**
  - **Every hole:** you play the stroke rounds, and match play is simmed from your form.
  - **Pressure holes:** you play 16, 17 and 18 of each round, and holes 1 to 15 come from your form, seeded, scored against those holes' own par.
  - **Sim:** the whole event is simmed.
- **Match play:** each match compares the two golfers' simulated rounds. It's simple, and it keeps the bracket inside the same seeded sim.
- **The leaderboard follows you onto the course.** From round 2 on, the first tee shows the broadcast's graphic: the top five after the last completed round, with you added if you're outside it, plus the field size and the cut or the match-play line. When a round ends, the same board, updated with the round you just played, sits in the round-over panel. It's honest mid-event because the sim draws the field's rounds independently of yours, so the board after round 2 is the same whatever you shoot in round 3. It shows completed rounds only, not a live "thru 12": the field's holes aren't simulated one by one. Phones get the round-over board only, because the tee graphic would cover the shot.
- **Team events** are scored as individual leaderboards in v1. Selection follows the ruleset: the top of your nation's ranking, or the varsity ranking.
- **Exits** end the amateur career with the status you earned:
  - the varsity route (final college year, inside the top 10 of the varsity ranking);
  - Fast-Track points (20);
  - the global amateur pathway (inside the top 20, with no eligible amateur ahead of you);
  - turning pro into the Card School stage your ranking earns;
  - staying amateur, from age 25.

  The Fast-Track point for making a cut in a pro event can't be earned in v1, because pro events aren't playable until Phase 2.
- **Saves:** IndexedDB, one record per career, written after every change. Nothing leaves the device.
- **Place names:** event names in the rulesets carry placeholders ({county}, {state}, {school}, {conference}, {stop}). They're filled with invented places, and your home county, state and conference stay fixed for the whole career.

## In-game names

No real tour, event, organisation, ranking, course, player or brand appears anywhere a player can see it. Every name below is Magnus's own. Real names live only in this table, and only so a lawyer can check it.

| Real name (PRD) | In Magnus |
| --- | --- |
| PGA Tour | Premier Tour |
| PGA Tour's Championship Series | Premier Series |
| PGA Tour's second series (Challenger) | Contender Series |
| Fall last-chance series | Autumn Last-Chance Series |
| PGA Tour University (and its ranking) | Varsity Route (the Varsity Ranking) |
| PGA Tour University Accelerated | Fast-Track points |
| Korn Ferry Tour | Development Tour |
| PGA Tour Americas | Continental Tour |
| DP World Tour | Global Tour |
| Race to Dubai | Race to the Gulf |
| LIV Golf | Invitational League |
| Asian Tour | Eastern Tour |
| Japan Golf Tour | Island Tour |
| PGA of America | Club Professionals' Association |
| Q-School | Card School |
| AJGA | Junior Golf Circuit |
| NCAA | Intercollegiate Golf Union |
| USGA | National Golf Federation |
| U.S. Junior Amateur | National Junior Amateur |
| U.S. Amateur | National Amateur |
| The Amateur (R&A) | The Links Amateur |
| Western Amateur | Prairie Amateur |
| Northeast Amateur | Harbour Amateur |
| Walker Cup | Atlantic Cup |
| Palmer Cup | Varsity Cup |
| World Amateur Team Championship | Nations Trophy |
| U.S. Mid-Amateur | National Mid-Amateur |
| U.S. Open | National Open |
| The Masters | The Spring Invitational |
| The Open | The Links Championship |
| PGA Championship | Professionals' Championship |
| TOUR Championship | Season Finale |
| TPC Sawgrass | Marsh Stadium Course |
| Official World Golf Ranking | World Professional Ranking |
| World Amateur Golf Ranking | Global Amateur Ranking |
| LPGA, Ladies European Tour | Not in v1 (women's tours are a non-goal) |
| Trackman | Named only in this README and code comments, as the calibration source; never in the game |

Generated players never reproduce a real professional's name. The field generator (`crates/sim/src/field.rs`) pairs a given name and a family name from the same country, then redraws any pair on a blocklist of about 330 current and famous professionals. The PRD's example player, Luke Clanton, is on it. Club golfers are drawn the same way, and never repeat a ranked golfer's name. Their names come from their country's lists plus a second, longer set that leans older, because a club runs from juniors to members in their sixties, and the short lists were nearly used up by the ranked field. That set was kept apart so the ranked field's names stay exactly as they were. Its family lists are long (41 to 60 names a country, 106 for the United States) because a short list put three Kimbroughs and two Palmers in one county top ten; a test now holds every family name to at most 1 in 16 of a country's club. Every given name and family name in that set was screened against household names (athletes, musicians, politicians, actors) reachable through it, and each one found was swapped out. One real professional, Chris Stroud, was reachable from the ranked lists from launch. Adding him to the blocklist would change every golfer drawn after him in about half of all worlds, and a career stores its golfers by number, so a late find goes on a second list (`LATE_BLOCKLIST`) instead: the golfer keeps his place, skill and record and takes a new family name from his country's list. Checked on 16 worlds of 3,200 ranked golfers against the previous build: 6 renames and no other change. Names are compared with case, spacing and accents folded, so "Siwoo Kim" is caught as Si Woo Kim. The test proves the redraw does real work, because real names such as Michael Thompson and Seamus Power are reachable from the lists. It then checks that 40 seeds of 3,200 golfers never emit a blocked name.

## The PRD's open questions

1. **Final name:** Magnus. See [Name](#name-magnus).
2. **Renderer:** three.js `WebGPURenderer` with TSL, by measurement. See [Renderer](#renderer-threejs-webgpurenderer-with-tsl-node-materials).
3. **Business model:** left for Brandon, and nothing in v1 charges. My recommendation:
   - the career on the three original courses is free;
   - licensed courses are one-time purchases, since the PRD's own unit is a per-hole package and a licence has a per-course cost;
   - no subscription until Phase 2's live multiplayer has running costs to pay for.
4. **Which real course to license first, and the budget:** the deal and the budget are Brandon's, and no number is invented here.
   - The licensed slot is a position in the career calendar, defined in the ruleset data. Ling Common, an original heathland, holds it until a deal lands.
   - The PRD's priority target is a links, where non-exclusive deals exist. If that's the deal, the licensed links takes the slot's weeks, and the original stays in free play. That's a data change, not a code change.
5. **2028 rules only, or 2026 as "classic":** both, with 2028 as the default. See [Rulesets](#rulesets-open-question-2028-by-default-2026-as-classic).
6. **When to add women's tours:** not in v1, where they're a non-goal. Phase 2 at the earliest, alongside the pro ladder, because the women's pathway needs its own ruleset and tour structure. The ruleset format takes it as data.
7. **How much pressure noise:** a sigma of 0.15 on tempo only, with composure cutting up to 75%. See [The swing](#the-swing).
8. **Mobile scope:** the full career on phones. The career screens reflow to 390 px, and touch is a first-class swing input. Phone-as-controller is Phase 2, a non-goal for v1.

## Status

**Working and verified:**

- **Phase 0 hole:** Gannet Head hole 1 plays in the browser from tee to holed putt on the WebGPU path, driven with real input. A 100 mph driver stroke carries 237 yd, and the hole was holed in three.
  - The same seed gives the same shots locally and on production.
- **Calibration:** both checks pass for every club.
- **Determinism:** native against wasm, bit-identical on recorded traces.
- **Budgets measured so far** (this Mac: M3 Pro, headless Chrome through ANGLE Metal, much faster than the PRD's 2022 integrated-GPU laptop):
  - **GPU time per frame**, WebGPU at 1920×1080: 1.3–1.5 ms (target: 60 fps on a 2022 integrated laptop).
  - **Physics step** in the worker: mean 0.7 ms, max 1.4 ms per frame's step call (target: under 1 ms per frame).
  - **Input to launch**, from the impact sample to the first rendered frame of the flight: 39–52 ms with headless Chrome capped at 30 fps (target: under 50 ms).
  - **Each hole package:** 1.5–6.3 MB full and 1.2–4.3 MB lite as downloaded, over all 54 holes (target: under 25 MB). Each loads in about 0.3 s from its package once downloaded, and the next hole downloads while you play.

- **Reading the shot:** the lie camera, crouching, walking the line, the caddie's club and putt reads, and the yardage book are render-checked. The book was checked on both pages, at all three difficulties, at 1440 and at a 390 px phone, opened and closed from the keyboard, with no stroke possible while it's open.
- **Courses:** Gannet Head (links), Ling Common (heathland) and Caliche Wash (desert) each have 18 holes. A bot plays every hole of every course from both tees in `npm run test:courses`.
- **Weekly medal:** `/api/weekly` serves the ISO week's seed. `/api/verify` re-simulates a submitted trace with the same wasm and accepts a real trace, but rejects a tampered or scripted one (`tests/verify.test.ts`). A full weekly nine was played in Chrome with real input; the server's replay matched the card, `/weekly` listed the round as checked, and Post showed the no-database refusal.
- **Accounts, the board and cloud backups** work against local Postgres, through the real route handlers, in `tests/db.test.ts`. `/account`, the backups on `/career` and the delete buttons on `/privacy` call them. Production has no database yet, so those routes answer 503 there and the pages say so.
- **Career:** `/career` covers a new career (2028 or classic rules), a schedule whose closed events give their reasons, week-by-week play, results with leaderboards, the world amateur ranking and rivals, a team, money and fatigue, the college offer and the endings. Saves are in IndexedDB. Event rounds play on the course in `/play?career=…`.
  - The tests sim a full season in under a second.
  - The screens are render-checked at 1440 and 390.

**In progress:** the full verification (budgets, inputs, captures, a scripted season, contrast and keyboard). Cuts are listed below as they're made.

## Finishing the database

Production needs one Supabase project. These steps finish it once a free-tier slot is free (`supabase projects list` shows fewer than two `ACTIVE_HEALTHY` projects):

```bash
supabase orgs list -o json                                   # the org id
PW=$(openssl rand -base64 24 | tr -d '/+=')
security add-generic-password -a magnus -s "Magnus Supabase DB" -w "$PW"   # the password lives in the keychain only
supabase projects create magnus --org-id <org> --db-password "$PW" --region us-west-1 -o json
supabase projects list -o json                               # wait until the new ref is ACTIVE_HEALTHY
supabase link --project-ref <ref> -p "$PW"
supabase db push                                             # applies supabase/migrations

# The transaction pooler's address comes from the API; never build it by hand.
TOK=$(security find-generic-password -s "Supabase CLI" -w)
curl -s -H "Authorization: Bearer $TOK" https://api.supabase.com/v1/projects/<ref>/config/database/pooler
# Put the password into the 6543 connection string it returns, then:
printf '%s' "postgresql://postgres.<ref>:$PW@<pooler-host>:6543/postgres" | vercel env add DATABASE_URL production --force

git commit --allow-empty -m "Connect the production database" && git push   # a push is the deploy
curl -s https://magnus-golf.vercel.app/api/leaderboard          # {"ok":true,"week":…,"entries":[]}
```

Then run Supabase's security advisor. The only finding should be the informational "RLS enabled, no policy" on each table, which is the design: only the server reaches them. `CRON_SECRET` is already set in production.

## Cuts

Where a cut had to be made, breadth went before depth, and presentation went last, as the brief orders.

- **Ball physics:** flagstick collisions, water skipping, getting airborne off crests while rolling, and trees while rolling.
- **Rules:** unplayable-lie relief.
- **Setup:** choosing a spot on the tee box.
- **Weekly medal:** declaring a round before you tee off. It needs the server to record the start of each round, which needs the database; until then a player can choose which of the week's rounds to post, and the first post stands.
- **Presentation extras:**
  - **Crowds you can see.** The gallery is heard, sized to the event, but not drawn. Ropes ten deep need people modelled, animated and lit, and the frame budget went to the grass.
  - **Hole flyovers.** The view from above before each tee and the walk to the ball show the hole. A flyover needs a camera path for each of 54 holes, authored or generated, and was cut for time.
  - **A character creator.** A new career takes a name and a country; looks are cut.
  - **Left-handed play.** The sim mirrors every shot for a left-hander, and the golfer is drawn mirrored, but no screen offers the switch yet. Every input direction would need verifying again for a left-hander (path, face, the trace, the caddie's sides, the weekly re-sim), and that time went to the right-handed swing.
  - **The field on the course.** The generated players exist as names, form and scores on leaderboards. None walks or swings on screen, so their swing signatures and walks are cut too.
  - **Distant roars.** The sim draws each field player's round whole, not hole by hole, so nothing happens on another hole for a roar to report. The same reason keeps the leaderboard to completed rounds, not a live "thru 12".

## Credits

Every asset's source and licence is in [CREDITS.md](CREDITS.md). In short: every asset is original to Magnus (generated terrain, shaders, a procedural golfer, synthesised sound). Method credits go to the gokayfem/glsl-studies wind study (MIT) and to Smits and Smith's flight model, and every shipped package is MIT, ISC, Apache-2.0 or OFL.

The favicon, Apple icon and share image are drawn in `scripts/brand/` and rendered by headless Chrome, not by `next/og`: Satori can't set Archivo's `wdth` axis, and the display face is Archivo at width 125. After changing the palette or the mark, run `node scripts/brand.mjs`, look at the PNGs, and commit them.
