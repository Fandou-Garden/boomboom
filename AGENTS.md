# Agent rules for boomboom

> Added during the Game Studio + RTK installation. This file did not exist before;
> nothing was overwritten. Existing shell rc, git config, npm scripts and test
> scripts are untouched.

## Command output: use RTK explicitly

`rtk` (Rust Token Killer, v1.2.1) is installed at `/Users/123jiaru/.local/bin/rtk`
and is on `PATH`. This agent has no PreToolUse command-rewrite hook, so commands
are **not** rewritten automatically. Prefix output-heavy commands explicitly:

```
rtk git status
rtk git diff
rtk rg "resolveHitDamage" dist/js/engine -g '*.js'
rtk ls dist/js/engine
rtk npm run test:engine
rtk tsc --noEmit -p server-node/tsconfig.json
bin/rtk git status          # project wrapper, same binary with a writable DB path
```

Rules:
- Never alias or wrap `git`, `npm`, `pnpm`, shell builtins or test scripts. Plain
  commands must keep working byte-for-byte unchanged.
- Compression must never hide an error. On a failure, re-run with the raw command
  or `rtk bypass <cmd>` and read the full output before acting.
- `rtk` only filters output; it does not change working directories, env for build
  tools, or exit codes of correctness checks.
- `rg` is not installed system-wide in this sandbox; use `rtk grep` / the agent's
  Grep tool, or `rtk rg` once ripgrep is available.
- Original full output is always retrievable: `rtk bypass <cmd>`, plain `<cmd>`,
  or redirect the raw command to a file under /tmp.

## Skills

- Project skills live in `.workbuddy-ai/skills/` (mirrored at `.claude/skills`).
- `ddtank-flash-to-js-migration`: Flash/AS/SWF -> pure JS game migration workflow.
- `ddtank-token-efficient-development`: token-safe search/read/verify rules.
- Game Studio skills are installed at the agent user level:
  `/Users/123jiaru/.workbuddy-ai/skills/`.

## Read these indexes first

- `docs/MIGRATION_INDEX.md` — asset, ActionScript, audio and JS-module mapping.
- `docs/TOKEN_EFFICIENT_INDEX.md` — already confirmed file/symbol locations.
- Read an index before searching the repository; do not re-scan unchanged files.
