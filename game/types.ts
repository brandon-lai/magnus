// The sim's JSON, as TypeScript. These mirror crates/sim/src/*.rs; the engine is the
// authority and these types only describe what it sends back.

export type P2 = [number, number]
export type V3 = [number, number, number]

export type ClubId =
  | "Driver" | "Wood3" | "Wood5" | "Hybrid" | "Iron3" | "Iron4" | "Iron5" | "Iron6" | "Iron7" | "Iron8"
  | "Iron9" | "PitchingWedge" | "GapWedge" | "SandWedge" | "LobWedge" | "Putter"

export type Surface =
  | "Tee" | "Fairway" | "FirstCut" | "Rough" | "DeepRough" | "Fringe" | "Green" | "Bunker" | "Water"
  | "PineStraw" | "Waste" | "OutOfBounds"

/** Surface codes in the order the bake writes them (the Rust enum's declaration order). */
export const SURFACES: Surface[] = [
  "Tee", "Fairway", "FirstCut", "Rough", "DeepRough", "Fringe", "Green", "Bunker", "Water", "PineStraw", "Waste", "OutOfBounds",
]

export type Lie =
  | "Tee" | "Fairway" | "FirstCut" | "Rough" | "RoughDown" | "Fluffy" | "DeepRough" | "BunkerClean"
  | "BunkerBuried" | "FriedEgg" | "PineStraw" | "Hardpan" | "Divot" | "Fringe" | "Green"

export type Device = "Mouse" | "Touch" | "Gamepad" | "Keyboard"
export type Sample = [t: number, x: number, y: number, lt: number, rt: number]
export type Trace = { device: Device; samples: Sample[] }

export type Setup = {
  club: ClubId
  body_deg: number
  face_deg: number
  ball_pos: number
  stance_width: number
  stance_open_deg: number
  weight: number
  grip_down_in: number
  left_handed: boolean
}

export type Weather = { temp_c: number; altitude_m: number; humidity: number }
export type Wind = { speed10: number; toward: number; gustiness: number; seed: number }
export type Conditions = { weather: Weather; wind: Wind; firm: number; stimp: number; day: number }
export type Body = { driver_mph: number; composure: number; fatigue?: number }
export type Player = { body: Body; kit: { fit: number }; left_handed: boolean }

export type Ball = { p: P2; lie: Lie; surface: Surface }
export type End = "Rest" | "Holed" | "Water" | "OutOfBounds"

export type ShotLog = { club: ClubId; from: Ball; to: Ball; end: End; penalty: number; carry_m: number; total_m: number }

export type HoleState = {
  number: number
  par: number
  ball: Ball
  prev: Ball | null
  strokes: number
  penalties: number
  putts: number
  holed: boolean
  picked_up: boolean
  log: ShotLog[]
}

export type SwingFault = "TooShort" | "NoBackswing" | "NoImpact"

export type Analysis = {
  fault: SwingFault | null
  backswing: number
  back_ms: number
  down_ms: number
  tempo: number
  start_ms: number
  top_ms: number
  impact_ms: number
  speed: number
  peak: number
  decel: number
  follow: number
  dir_deg: number
  x_offset: number
  lt: number
  rt: number
}

export type Delivery = {
  club: ClubId
  speed: number
  path_deg: number
  attack_deg: number
  face_deg: number
  dloft_deg: number
  strike_toe: number
  strike_high: number
}

export type Breakdown = {
  speed_body_mph: number
  power: number
  stroke: number
  stance_keep: number
  grip_keep: number
  ground_keep: number
  face_aim: number
  face_tempo: number
  face_triggers: number
  face_lie: number
  face_slope: number
  path_body: number
  path_stroke: number
  path_stance: number
  path_slope: number
  pressure_tempo: number
  low_point_m: number
  fat_m: number
  thin: boolean
  strike_toe: number
  strike_high: number
}

export type Delivered = { delivery: Delivery; contact: { mu: number; speed_keep: number }; parts: Breakdown }

export type Launch = {
  ball_speed: number
  launch_deg: number
  direction_deg: number
  spin_rpm: number
  spin_axis_deg: number
  smash: number
  spin_loft_deg: number
  face_to_path_deg: number
  slid: boolean
}

export type Stance = { uphill_deg: number; above_feet_deg: number }

export type Prepared = {
  analysis: Analysis
  stance: Stance
  delivered: Delivered | null
  launch: Launch | null
  start: V3
  aim: number
  seed: number
  t0: number
}

export type EventKind =
  | "Launch" | "Tree" | "Land" | "Bounce" | "Roll" | "SpinBack" | "Lip" | "Holed" | "Water" | "OutOfBounds" | "Rest"

export type ShotEvent = { kind: EventKind; t: number; p: V3; speed: number; surface: Surface }

export type Flight = {
  carry_m: number
  total_m: number
  side_m: number
  /** The spin's curve off the start line (still-air twin at the landing time), m, + right. */
  curve_m: number
  /** The wind's sideways push by the landing (plus any tree before it), m, + right. */
  drift_m: number
  apex_m: number
  land_angle_deg: number
  hang_s: number
  roll_m: number
  land_dy: number
  landed: boolean
}

export type ShotResult = {
  end: End
  rest: V3
  surface: Surface
  lie: Lie
  flight: Flight
  water_entry: P2 | null
  t_end: number
  samples: [number, number, number, number][]
  events: ShotEvent[]
}

export type Outcome = { end: End; penalty: number; next: Ball; ruling: string | null; holed: boolean; picked_up: boolean }

export type Card = { holes: number[]; pars: number[]; scores: number[] }

export type ShotInput = { setup: Setup; trace: Trace; aim: number; t_round: number; pressure: number }

export type RoundTrace = {
  sim_version: number
  course: string
  holes: number[]
  tee: string | null
  conditions: Conditions
  player: Player
  seed: number
  shots: ShotInput[]
}

export type ClubRead = { club: ClubId; still_m: number; today_m: number | null; drift_m: number; curve_m: number }

export type CaddieRead = {
  distance_m: number
  elevation_m: number
  wind_ms: number
  head_ms: number
  cross_ms: number
  plays_like_m: number
  clubs: ClubRead[]
  suggest: ClubId
  lie: Lie
  stance: Stance
  line: string
}

/** The caddie's green read (crates/sim/src/putt.rs). */
export type PuttRead = {
  distance_m: number
  /** The hole's height above the ball, m (+ uphill). */
  rise_m: number
  /** The heading that holes it. */
  aim: number
  /** Where that line passes the hole, m right (+) of the cup. */
  aim_off_m: number
  /** Putter head speed for the pace, m/s. */
  club_speed: number
  /** The level putt the same stroke holes at the same pace, m. */
  plays_like_m: number
  holes: boolean
  line: string
}

/** A predicted roll: the ball's centre every 50 ms, to rest or into the cup. */
export type PuttLine = { points: V3[]; holed: boolean }

/** Learn's path trail: a stock swing with this setup, every 50 ms; `land` indexes the landing. */
export type Trail = { points: V3[]; land: number }

export type TreeKind = "Pine" | "Birch" | "Oak" | "Bush" | "Cactus" | "Desert"
export type Tree = { x: number; z: number; kind: TreeKind; h: number; r: number; y: number }

export type TeeBox = { c: P2; len?: number; wid?: number; elev: number; name: string }

export type Shape =
  | { t: "blob"; c: P2; rx: number; rz: number; rot?: number }
  | { t: "poly"; pts: P2[] }
  | { t: "cap"; a: P2; b: P2; r: number }

export type HoleSpec = {
  number: number
  par: number
  name: string
  tees: TeeBox[]
  green: { c: P2; rx: number; rz: number; rot?: number; elev: number; tilt?: P2; bank?: number }
  pins: [P2, P2, P2, P2]
  fairways?: { spine: P2[]; width: number[] }[]
  water?: { shape: Shape; level: number; sea?: boolean }[]
  bounds: P2[]
  aim?: P2 | null
}

export type CourseSpec = {
  id: string
  name: string
  style: "links" | "heathland" | "desert"
  lat: number
  lon: number
  altitude_m: number
  utc_offset_h: number
  firmness: number
  stimp_ft: number
  outer: Surface
  holes: HoleSpec[]
  licensed_slot?: boolean
}

export type HoleInfo = { spec: HoleSpec; trees: Tree[]; pins: P2[]; green_c: P2; h_max: number; tree_top: number }

/** The yardage book (crates/sim/src/book.rs): the hole's plan and its green's contours, traced
 * from the same fields the ball plays on. World x/z metres. */
export type Book = {
  /** Unit, tees to green: the book draws it up the page. */
  axis: P2
  fairways: P2[][]
  /** Loops around the mown ground; outside them is the course's outer ground. */
  rough: P2[][]
  green: P2[]
  /** The fringe's outer edge. */
  collar: P2[]
  tees: [P2, P2, P2, P2][]
  bunkers: P2[][]
  water: { pts: P2[]; sea: boolean }[]
  areas: { pts: P2[]; surface: Surface }[]
  bounds: P2[]
  contours: { h: number; pts: P2[]; closed: boolean }[]
  contour_m: number
  /** Downhill (unit, zero where flat) and rise over run, on a two-yard grid. */
  arrows: { p: P2; fall: P2; slope: number }[]
  high: P2
  low: P2
}

export type ShotStep = { t: number; p: V3; done: boolean; events: ShotEvent[] }

export type ShotFinish = {
  result: ShotResult
  outcome: Outcome
  hole: HoleState
  card: Card
  next: { state: HoleState; pin: P2; index: number } | null
  round_over: boolean
  fingerprint: string
}

export const CLUB_LABEL: Record<ClubId, string> = {
  Driver: "Driver", Wood3: "3-wood", Wood5: "5-wood", Hybrid: "Hybrid", Iron3: "3-iron", Iron4: "4-iron",
  Iron5: "5-iron", Iron6: "6-iron", Iron7: "7-iron", Iron8: "8-iron", Iron9: "9-iron",
  PitchingWedge: "Pitching wedge", GapWedge: "Gap wedge", SandWedge: "Sand wedge", LobWedge: "Lob wedge", Putter: "Putter",
}

export const CLUB_SHORT: Record<ClubId, string> = {
  Driver: "Dr", Wood3: "3w", Wood5: "5w", Hybrid: "Hy", Iron3: "3i", Iron4: "4i", Iron5: "5i", Iron6: "6i",
  Iron7: "7i", Iron8: "8i", Iron9: "9i", PitchingWedge: "Pw", GapWedge: "Gw", SandWedge: "Sw", LobWedge: "Lw", Putter: "Pt",
}

/** The standard 14: the sim's STANDARD_BAG. */
export const BAG: ClubId[] = [
  "Driver", "Wood3", "Wood5", "Hybrid", "Iron4", "Iron5", "Iron6", "Iron7", "Iron8", "Iron9",
  "PitchingWedge", "GapWedge", "SandWedge", "Putter",
]

export const LIE_LABEL: Record<Lie, string> = {
  Tee: "Teed up", Fairway: "Fairway, tight", FirstCut: "First cut", Rough: "Rough", RoughDown: "Rough, sitting down",
  Fluffy: "Rough, sitting up", DeepRough: "Deep rough", BunkerClean: "Bunker, clean", BunkerBuried: "Bunker, plugged",
  FriedEgg: "Bunker, fried egg", PineStraw: "Pine straw", Hardpan: "Hardpan", Divot: "In a divot", Fringe: "Fringe", Green: "Green",
}

export const M_TO_YD = 1.0936133
export const MS_TO_MPH = 2.2369363
