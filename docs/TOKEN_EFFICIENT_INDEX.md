# 代码 / 工具索引 — token-efficient development（短索引）

维护者：`ddtank-token-efficient-development`。只记录**已确认**的文件位置、类名、
符号与资源对应关系。先读本文件 + `docs/MIGRATION_INDEX.md`，再决定是否搜索；
未变化的文件不重复分析。新增确认结论时追加一行，不重写整篇。

## 0. 工具与环境（已实测 2026-11-29）

| 项 | 结论 |
|---|---|
| OS / Shell | macOS 26.5.2 arm64 (Darwin 25.5.0) / `/bin/zsh`（WorkBuddy AI Claw 沙箱 runtime） |
| 当前 Agent | WorkBuddy AI（Claw 通道，Craft/Agent mode），属「其他 Agent」；同时存在 `~/.codex`、`~/.claude`、`~/.cursor` 用户级配置 |
| 命令执行 | Bash 工具，非交互；**无 PreToolUse 自动改写**，RTK 需显式调用 |
| RTK | v1.2.1，`/Users/123jiaru/.local/bin/rtk`（已在 PATH）；项目 wrapper `bin/rtk` |
| RTK 数据库 | `~/Library/Application Support/rtk/history.db` 在沙箱内 SQLite journal 失败，已改用 `/Users/123jiaru/.local/share/rtk/history.db`（`~/Library/Application Support/rtk/config.toml` 的 `[tracking] database_path`） |
| 缺失工具 | `rg`、`pnpm`、`ffdec`、`jpexs` 未安装；`node` v22.22.2、`npm` 10.9.7、`git` 2.39.2、`java`、`go`、`cargo`、`python3` 可用 |
| Agent 符号能力 | 优先用 Grep（限定目录/文件类型/关键词）、Glob、Read 的 offset/limit 局部读取、LSP（按需） |

## 1. 项目 skills（安装后）

| Skill | 位置 |
|---|---|
| `ddtank-flash-to-js-migration` | `.workbuddy-ai/skills/ddtank-flash-to-js-migration/SKILL.md`；用户级镜像 `~/.workbuddy-ai/skills/ddtank-flash-to-js-migration/SKILL.md` |
| `ddtank-token-efficient-development` | `.workbuddy-ai/skills/ddtank-token-efficient-development/SKILL.md`；用户级镜像 `~/.workbuddy-ai/skills/ddtank-token-efficient-development/SKILL.md` |
| Game Studio 9 个 skills | `~/.workbuddy-ai/skills/{game-studio,web-game-foundations,phaser-2d-game,three-webgl-game,react-three-fiber-game,game-playtest,sprite-pipeline,web-3d-asset-pipeline,game-ui-frontend}/SKILL.md`；共享参考 `~/.workbuddy-ai/references/`、脚本 `~/.workbuddy-ai/scripts/` |
| RTK 规则文件 | 项目 `AGENTS.md`（新建，未覆盖任何已有配置）；项目 `bin/rtk` |

## 2. 已确认的符号位置（不要重复搜索）

| 符号 / 结论 | 精确位置 |
|---|---|
| `resolveHitDamage`、`sumBoostPercent` | `dist/js/engine/damage.js` |
| `blastHit`（只做命中范围判定） | `dist/js/engine/physics.js` |
| 命中结算（blastHit + resolveHitDamage） | `dist/js/engine/actions.js` |
| `beginTurnLocked` / `rollWind` | `dist/js/engine/actions.js`；`dist/js/engine/match.js#beginTurn` |
| 常量 D=340 / POW=0.5 / WEAPON_ORDER / SKILL_DEFS | `dist/js/engine/constants.js` |
| 音效 id → mp3 映射表 | `dist/js/main.js`（`'008'`、`'039'`、`'100'`、`'107'`、`'110'`、`'116'` 等） |
| 地图清单 `MAP_MANIFEST` / 世界尺寸 1843×1020 | `dist/js/map-manifest.js` |
| 碰撞数据 12 个 map id | `dist/data/<id>.fore.map` 与 `.fore.map.gz` |
| 服务端伤害镜像 | `server-node/src/config.ts`、`server-node/src/engine-loader.ts`、`server-node/src/battle/engine-host.ts` |
| 旧存档迁移 | `server-node/migrations/006_two_weapons.sql` |
| 交接 / 源码 / 音频证据 | `docs/HANDOFF_SIMPLE_DAMAGE.md`、`docs/SOURCE_MAPPING.md`、`docs/AUDIO_MAPPING.md`、`docs/AUDIO_EVIDENCE.md`、`docs/WEAPON_MAPPING_EVIDENCE.md`、`docs/VALIDATION.md` |
| npm 脚本清单 | `package.json`（`test:engine`、`typecheck:server`、`test:browser*`、`build:static`、`serve:dist` 等） |

## 3. 显式 RTK 调用（已实测可用）

```
bin/rtk git status
bin/rtk git diff
bin/rtk ls dist/js/engine
bin/rtk grep "resolveHitDamage" dist/js/engine -g '*.js'
bin/rtk npm run test:engine
bin/rtk tsc --noEmit -p server-node/tsconfig.json
```

- 查看原始完整输出：`rtk bypass <cmd>`、直接跑原命令、或把原命令重定向到 `/tmp` 文件。
- 压缩输出只用于「已成功的批量输出」；一旦出现失败/异常，必须读原始输出。
- 批量素材转换写脚本（`scripts/`），脚本内部处理，不把素材内容读进上下文。
- 搜索一律限定目录 + 文件类型 + 关键词；禁止无原因整文件读取大文件
  （`README-ZH.md` 45KB、`PROGRESS.md` 66KB、`参考FPS_game.html` 1.4MB 尤其不要整读）。

- Rust/WASM AI 搜索（2026-12-01）：`dist/js/search-wasm.js`、`rust/ballistic-search/src/port.rs`；构建 `scripts/build-search-wasm.sh`；回归 `tests/rust_search.test.mjs`、`tests/browser_wasm_search.cjs`；实测见 `docs/RUST_SEARCH_OPTIMIZATION.md`。
