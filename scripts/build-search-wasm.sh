#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
export RUSTUP_TOOLCHAIN="${RUSTUP_TOOLCHAIN:-1.97.0}"
WASM_BINDGEN="${WASM_BINDGEN:-wasm-bindgen}"
cargo build --manifest-path "$ROOT/rust/ballistic-search/Cargo.toml" --locked --release --target wasm32-unknown-unknown
"$WASM_BINDGEN" "$ROOT/rust/ballistic-search/target/wasm32-unknown-unknown/release/ballistic_search.wasm" --target web --out-dir "$ROOT/dist/wasm/search" --out-name ballistic_search
