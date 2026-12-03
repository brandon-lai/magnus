# Magnus

A golf simulator in the browser where the swing is the product: you swing with your hands (mouse, touch or gamepad), one deterministic Rust physics core flies the ball, and an amateur career takes a 17-year-old from a local handicap to the edge of the pro game.

Work in progress. The full README, with every decision and its reason, lands with the first playable hole.

## Run the physics tests

```bash
rustup run stable cargo test --release -p magnus-sim
```

The calibration tests check the flight and impact models against Trackman's 2023 PGA Tour averages (within 3% of carry for every club).
