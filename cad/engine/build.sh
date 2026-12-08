#!/usr/bin/env bash
# Builds the engine module: pkg/ for the app (browser/WebView), pkg-node/ for the contract test.
# Needs the Rust in rust-toolchain.toml (rustup installs it) and the wasm-bindgen CLI at the
# version Cargo.toml pins: cargo install wasm-bindgen-cli --version 0.2.129
set -euo pipefail
cd "$(dirname "$0")"

export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}"
export CARGO_INCREMENTAL="${CARGO_INCREMENTAL:-0}"
cargo build --profile wasm-release

wasm=target/wasm32-unknown-unknown/wasm-release/flashcraft_cad_engine.wasm
want=$(sed -n 's/^wasm-bindgen = "=\(.*\)"/\1/p' Cargo.toml)
have=$(wasm-bindgen --version | awk '{print $2}')
if [[ "$want" != "$have" ]]; then
  echo "wasm-bindgen CLI is $have, Cargo.toml pins $want: cargo install wasm-bindgen-cli --version $want" >&2
  exit 1
fi
wasm-bindgen --remove-name-section --target web --out-dir pkg --out-name flashcraft_cad_engine "$wasm"
wasm-bindgen --remove-name-section --target nodejs --out-dir pkg-node --out-name flashcraft_cad_engine "$wasm"
# The repository is "type": "module"; wasm-bindgen's nodejs target is CommonJS.
echo '{ "type": "commonjs" }' > pkg-node/package.json

# The tag this module was built from, for the app's About line and the update check.
sed -n 's/^solidcraft-engine = .*tag = "\([^"]*\)".*/\1/p' Cargo.toml > pkg/SOLIDCRAFT_VERSION
ls -l pkg/flashcraft_cad_engine_bg.wasm | awk '{printf "pkg: %.1f MB raw", $5/1048576}'
gzip -9 -c pkg/flashcraft_cad_engine_bg.wasm | wc -c | awk '{printf ", %.1f MB gzip\n", $1/1048576}'
