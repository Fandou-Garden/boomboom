#!/bin/sh
# Build a deployable static archive with index.html at the zip root.
#
# JS remains the authoritative engine; the archive includes the prebuilt Rust
# AI-search accelerator with automatic JS fallback. No compiler is needed here.
# The legacy Go WASM runtime and online server are excluded.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
OUT="${1:-$ROOT/gunny-static.zip}"
rm -f "$OUT"
(cd "$ROOT/dist" && zip -qr "$OUT" . -x '.*' -x '*/.*' -x 'screenshots/*' -x 'wasm/game.wasm' -x 'wasm/wasm_exec.js' -x 'offline-api.js')
echo "STATIC ARCHIVE: $OUT"
