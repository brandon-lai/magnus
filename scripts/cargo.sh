#!/bin/sh
# Runs cargo from the pinned toolchain (rust-toolchain.toml), whether or not cargo is on
# PATH. Homebrew's rustup doesn't link the proxies, so put the toolchain's bin first.
if command -v rustup >/dev/null 2>&1; then
  BIN=$(dirname "$(rustup which cargo --toolchain 1.100.1 2>/dev/null)")
  if [ -x "$BIN/rustc" ]; then PATH="$BIN:$PATH" exec "$BIN/cargo" "$@"; fi
fi
if command -v cargo >/dev/null 2>&1; then exec cargo "$@"; fi
echo "No Rust toolchain: install rustup (https://rustup.rs), then rerun." >&2
exit 127
