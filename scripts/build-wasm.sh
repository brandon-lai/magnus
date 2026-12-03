#!/bin/sh
# Builds the sim for the browser worker and the server verifier, then copies it to
# public/sim/. Paths are remapped so the bytes depend only on the source and the pinned
# toolchain: scripts/check-wasm.mjs rebuilds from scratch and compares hashes.
set -eu
cd "$(dirname "$0")/.."
ROOT=$(pwd)
OUT=${CARGO_TARGET_DIR:-$ROOT/target}
export RUSTFLAGS="--remap-path-prefix=$ROOT=/magnus --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo --remap-path-prefix=${RUSTUP_HOME:-$HOME/.rustup}=/rustup -C strip=symbols"
sh scripts/cargo.sh build --quiet --release --target wasm32-unknown-unknown -p magnus-sim
DEST=${WASM_DEST:-$ROOT/public/sim/magnus_sim.wasm}
mkdir -p "$(dirname "$DEST")"
cp "$OUT/wasm32-unknown-unknown/release/magnus_sim.wasm" "$DEST"
echo "built $(wc -c < "$DEST" | tr -d ' ') bytes -> ${DEST#$ROOT/}"
