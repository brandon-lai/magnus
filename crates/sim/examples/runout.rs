//! Run-out harness: how far tour shots run after landing, by surface firmness.
//! `cargo run --release -p magnus-sim --example runout`
use magnus_sim::aero::Aero;
use magnus_sim::atmos::{Air, Weather};
use magnus_sim::clubs::ClubId;
use magnus_sim::course::{Hole, HoleSpec, Surface};
use magnus_sim::flight::{FlightModel, BALL_RADIUS};
use magnus_sim::impact::{impact, tour_delivery, Contact};
use magnus_sim::math::V3;
use magnus_sim::shot::{to_world, ShotEnv, ShotSim};
use magnus_sim::wind::Wind;

fn main() {
    let spec: HoleSpec = serde_json::from_str(
        r#"{"number":1,"par":4,"tees":[{"c":[0,0],"elev":0}],
        "green":{"c":[700,0],"rx":40,"rz":40,"elev":0,"bank":6},
        "pins":[[30,0],[30,0],[30,0],[30,0]],
        "fairways":[{"spine":[[20,0],[650,0]],"width":[80,80]}],
        "base":{"elev":0},"bounds":[[-60,-300],[900,-300],[900,300],[-60,300]],"rough":20}"#,
    )
    .unwrap();
    let hole = Hole::new(&spec, Surface::DeepRough, 1);
    let yd = 0.9144;
    for club in [ClubId::Driver, ClubId::Iron7, ClubId::PitchingWedge] {
        let l = impact(&tour_delivery(club), &Contact::CLEAN);
        for firm in [0.0, 0.2, 0.35, 0.5, 0.7, 0.85, 1.0] {
            let env = ShotEnv {
                model: FlightModel::new(Aero::TOUR_BALL, Air::from_weather(&Weather::default())),
                wind: Wind::CALM,
                firm,
                stimp: 11.0,
                pin: hole.pin(0),
                t0: 0.0,
            };
            // Fairway: from the tee. Green: start so the carry lands mid-green.
            let (v, w) = to_world(&l, 0.0);
            let mut s = ShotSim::new(&hole, env, V3::new(0.0, BALL_RADIUS + 0.01, 0.0), v, w, 0.0, 1);
            let r = s.run().clone();
            let fw = (r.flight.total_m - r.flight.carry_m) / yd;
            let x0 = 700.0 - r.flight.carry_m - 5.0;
            let mut s = ShotSim::new(&hole, env, V3::new(x0, BALL_RADIUS + 0.01, 0.0), v, w, 0.0, 1);
            let g = s.run().clone();
            if std::env::var("EV").is_ok() && firm == 0.5 {
                for e in &r.events {
                    println!("   {:?} t={:.3} x={:.2} y={:.3} v={:.2}", e.kind, e.t, e.p[0], e.p[1], e.speed);
                }
            }
            println!(
                "{:?} firm {:.2}: carry {:.1} yd  fairway run {:.1} yd  green run {:.1} yd ({:?})",
                club, firm, r.flight.carry_m / yd, fw, g.flight.roll_m / yd, g.surface
            );
        }
    }
}
