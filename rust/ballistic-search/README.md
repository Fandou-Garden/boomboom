# Ballistic search (Rust/WASM)

Optional browser Worker accelerator generated with [rust-anything](https://github.com/erkamyaman/rust-anything) 5.1.0 (`bindings` end state). JS still owns the match, RNG and final trajectory. See [the implementation and validation report](../../docs/RUST_SEARCH_OPTIMIZATION.md).

## Rebuild the shipped browser module

From the repository root, with Rust 1.97.0 and wasm-bindgen-cli 0.2.130 installed:

```sh
rustup target add --toolchain 1.97.0 wasm32-unknown-unknown
npm run build:search:wasm
npm run test:search
npm run test:browser:search
```

`WASM_BINDGEN=/path/to/wasm-bindgen` selects a CLI outside PATH. Commit the updated `dist/wasm/search` artifacts together with source changes. Static packaging uses these prebuilt artifacts and needs no Rust installation.

## Repeat the migration checks

Install rust-anything 5.1.0 in an isolated tool directory, then run from the repository root:

```sh
export RUSTUP_TOOLCHAIN=1.97.0
rust-anything gate rust/ballistic-search
rust-anything bench rust/ballistic-search
```

The recorded 321 cases and their provenance are checked in. To intentionally refresh the baseline after a JS engine change:

```sh
node tests/rust_search_inputs.mjs --write /tmp/boomboom-search-inputs.jsonl
rust-anything record rust/ballistic-search --inputs /tmp/boomboom-search-inputs.jsonl
rust-anything gate rust/ballistic-search
npm run build:search:wasm
npm run test:search
npm run test:browser:search
```

Edit `src/port.rs` for the algorithm. Other Rust source files and `index.cjs` are generated bridge helpers. The reference in `../search-reference/search.js` calls the original engine, not a copied JS algorithm. Do not change recorded expected values to conceal a mismatch. A change to engine physics/constants requires these checks even if the tool's own import fingerprint does not flag it.

The port keeps the current fixed physics constants. Its separate seeded tests compare the shipped browser artifact against the JS engine. The tool's held-out fuzz step does not support this WASM bridge; a passing gate alone is not exhaustive proof.
