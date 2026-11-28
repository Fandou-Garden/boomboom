# 迁移索引 — Flash / ActionScript / SWF → 纯 JavaScript（短索引，禁止重复全仓库搜索）

维护者：`ddtank-flash-to-js-migration`。本文件只记录**已确认**结论。
所有路径来自 2026-11-29 对本仓库的实际扫描；与需求描述不一致时，以本文件的
「实际扫描结果」为准。未确认项明确标注，禁止按文件名猜测用途。

## 0. 仓库与基线

- 路径：`/Users/123jiaru/Desktop/project/game/boomboom`
- 分支 `main`，基线 commit `ee3e21c`；安装时工作区已有 32 项未提交改动（未提交、未推送）。
- 交接文档：`docs/HANDOFF_SIMPLE_DAMAGE.md`（两把武器 + 统一固定伤害）。
- 现行架构：纯 JS 引擎 `dist/js/engine/` + 浏览器渲染 `dist/js/`；`server-node/` 只是
  同源常量的 Node 服务端镜像。**不引入 Go/WASM 运行时**（仓库内 `scripts/gen_engine_assets.go`
  等仅为离线生成脚本，不参与浏览器运行）。

## 1. 资源索引（需求项 → 实际扫描结果）

| 需求项 | 需求路径 / 类名 | 实际扫描结果 | 状态 |
|---|---|---|---|
| 技能图标 | `_corei.swf`，类名 `Prop{Pic}Asset` | 本仓库 `*.swf` 数量 = **0**；`_corei.swf` 只作为原版 SWF 集合中的名字出现在 `docs/VALIDATION.md:302`、`docs/HANDOFF_PROMPT.md:42`。当前网页图标在 `dist/assets/items/`（`extreme-appliance.png`、`extreme-brick.png`、`baihu*.png` 等）与 `art-source/items/`。 | **待提取**：需从外部原版资源用 JPEXS/FFDec 打开 `_corei.swf` 后确认 `Prop{Pic}Asset`，不得凭图标名推断 |
| 武器素材 | `image/arm/<weapon-id>/` | 仓库内**无** `image/` 目录。实际为 `art-source/arm/television/`、`television2/`、`television3/`、`television4/`（每个含 `00.png`、`1/icon.png`、`1/0/game.png`、`1/0/show.png`、`1/1/game.png`）；另有 `dist/assets/weapon-appliance/`（thumb 系列 png）。武器 id 仅 `brick`、`appliance`（`WEAPON_ORDER`）。 | 已确认路径，武器 id ↔ 目录对应关系**未确认** |
| 地图画面 | `dist/assets/<map-id>/` | 无按 map-id 的子目录；`dist/assets/` 下只有 `ui/`、`room/`、`audio/`、`forge/`、`weapon-appliance/`、`items/` 六个子目录 + 平铺 png。地图资源清单与来源写在 `dist/js/map-manifest.js`（`MAP_MANIFEST`，`source: 'Tank.Flash/resource/v1.1/image/map/<id>/'`），生成脚本 `scripts/gen-map-assets.py`。 | 已确认清单位置；画面文件落地位置按 `map-manifest.js` 与 `main.js boot()` 再定位 |
| 地图碰撞 | `dist/data/<map-id>.fore.map` 或 `.gz` | **一致**：12 个 id = `1001 1002 1003 1008 1014 1035 1038 1049 1156 1157 1190 1192`，每个同时存在 `.fore.map` 与 `.fore.map.gz`。世界尺寸 1843×1020（`map-manifest.js`）。 | 已确认 |

## 2. 原版入口 → 当前纯 JS 实现

证据来源：`docs/SOURCE_MAPPING.md`、`docs/AUDIO_MAPPING.md`、`docs/AUDIO_EVIDENCE.md`、
`docs/WEAPON_MAPPING_EVIDENCE.md`、`docs/HANDOFF_SIMPLE_DAMAGE.md`。

| 入口 | 原版（Flash / AS / C# 服务端） | 当前纯 JS 实现 |
|---|---|---|
| 原版战斗入口 | `GameManager.as` → `GameView.as` → `MapView.as`（进入战斗、加载地图与 HUD）；`GameView.as` 创建 `FightControlBar.as` | `dist/js/main.js` boot → `dist/js/terrain.js` / `dist/js/engine/terrain.js` → `dist/js/renderer.js`、`dist/js/camera.js`；HUD = `dist/index.html#controls` + `main.js#setupEvents` |
| 人物发射前动作入口 | `EnergyView.as#__enterFrame`（按住空格蓄力）→ `sendShootAction(force)`；`GameLocalPlayer.as#__shootTimer` → `calcBombAngle()`；`ShootBombAction.executeImp()`；`Living.cs:1768 ShootImp()` | `dist/js/input.js`（按住/松开、角度夹紧）、`dist/js/engine/actions.js`（`fireLocked`/`beginTurnLocked`）、`dist/js/engine/physics.js`（`launch`/`muzzlePoint`）、`dist/js/config.js`（`CONTROLS.chargeRate`/`angleMin`/`angleMax`） |
| 技能选择音效入口 | `RightPropBar.__itemClicked()`（`RightPropBar.as:252`）、`PropShortCutView.as:90/97`、`WeaponPropBar.as:61`、`SoulPropBar.as:142` → SoundID `008` | `dist/assets/audio/sound-008-ui.mp3`；`dist/js/main.js` 的 SOUND 表 `'008': 'assets/audio/sound-008-ui.mp3'`；选 POW/技能点击瞬间播放，不等引擎回声 |
| 发射 / 命中 / 爆炸 / 大招音效入口 | 发射 = `ShootBombAction.executeImp()` 读 `BombConfig.xml` 的 `ShootSound`；爆炸 = `SimpleBomb.bomb()` 读 `BombSound`；POW 生效 = `GameLiving.as:1550 doUseItemAnimation()` → `039`；受击**无**独立 SoundID（不播放） | `dist/js/main.js` SOUND 表：`110` 家电发射、`116` 司马砸缸发射、`100` 家电爆炸、`107` 砖爆炸、`039` 道具/POW；文件在 `dist/assets/audio/sound-*.mp3`；`dist/js/audio-scenes.js` 管 BGM/场景音。命中扣血不额外播放 |
| 地形破坏 | 原版 `Map.Dig()` 用 `BallMgr.FindTile(bombId)` 的 Tile 形状 | `dist/js/terrain.js`、`dist/js/engine/terrain.js`、`dist/js/engine/crater-masks.js`、`dist/js/explosion.js`；`destination-out` 只擦除实际地形并回读 chunk alpha 更新 collision mask |
| 弹道 | `BombObject.cs:59 EulerVector.ComputeOneEulerStep`、`MoveTo()` 3px 子步 CCD、`SimpleBomb.cs:558 dt=0.04` | `dist/js/engine/physics.js`（`stepProjectile`、`stepProjectileWithCollision`、`EulerVector.computeOneEulerStep`、`blastHit` 只做命中范围判定）、`dist/js/physics.js`（浏览器辅助）、`dist/js/config.js#PHYSICS` |
| 风力 | `BaseGame.cs:1476-1501 GetNextWind()`；`PVPGame.cs:590-609 NextTurn()` 换边时 UpdateWind | `dist/js/engine/actions.js#beginTurnLocked`（`rollWind` 参数）、`dist/js/engine/match.js#beginTurn`、`dist/js/engine/rng.js`；开局 `[-2.5,2.5]` 是 NEW（`WIND.initialAbsMax`） |
| 伤害逻辑 | `SimpleBomb.cs:478-547 MakeDamage()`（旧公式，已下线） | **唯一入口** `dist/js/engine/damage.js` 的 `resolveHitDamage({base,boostPercent,pow})` 与 `sumBoostPercent()`；常量在 `dist/js/engine/constants.js`（`BASE_HIT_DAMAGE = 340`、`POW_DAMAGE_BONUS = 0.5`、`DAMAGE_RULE_VERSION = 'SIMPLE_DAMAGE_V1'`）；结算在 `dist/js/engine/actions.js`（`blastHit` + `resolveHitDamage`）；`dist/js/physics.js#sourceDamage()` 返回 `cfg.baseHitDamage ?? 340`；`dist/js/ai.js` 用同规则估算弹道 |
| 服务端镜像 | — | `server-node/src/config.ts`（`config.damage`、`bot.attackScale = 1`）、`server-node/src/engine-loader.ts`（re-export 引擎常量）、`server-node/src/battle/engine-host.ts`、`server-node/src/api.ts`；旧存档迁移 `server-node/migrations/006_two_weapons.sql` |
| 武器 / 技能表 | `BombConfig.xml` + `BallList.xml` + `TemplateAlllist.xml` | `dist/js/engine/constants.js`（`WEAPON_ORDER`、`WEAPON_DEFS`、`BALL_DEFS`、`SKILL_DEFS`）；`docs/AUDIO_MAPPING.md` 武器音效表、`docs/WEAPON_MAPPING_EVIDENCE.md` 极武器映射 |

## 3. 已确认结论（后续直接使用，不要重复全仓库搜索）

- 两把武器：`brick`（司马砸缸）、`appliance`（极·黑白家电），顺序见 `WEAPON_ORDER`。
- 普通命中固定 `D = 340`；增伤百分比**相加**；大招 `+50%` → `round(340×1.5)=510`；
  公式只在 `resolveHitDamage`。
- 已删除暴击 / 随机浮动 / 距离衰减 / 护甲防御 / 攻击牌伤害惩罚 / 必杀弹额外倍率 /
  机器人 0.35 攻击倍率；同一次命中只结算一次。
- 弹道、爆炸表现、地形破坏与伤害计算分离；大招保留原版 Special 弹数量/散射/坑洞。
- 音效：有原版 SoundID 的一律用原版采样；`067`/`014` 借用 `CardCountDown.as` 翻牌倒计时，
  不是战斗专属 SoundID；`008` 也用于翻牌点击。
- 地图碰撞文件已随仓库提供，无需重新生成。
- 本仓库没有 `.swf` 文件；任何 SWF 提取必须指向外部原版资源目录。
- 本机有 `java`（`/usr/bin/java`），但 `ffdec` / `jpexs` 命令未安装；`rg` 未安装，
  `pnpm` 未安装。

## 4. 待确认 / 禁止猜测

- `Prop{Pic}Asset` 与 `_corei.swf` 中帧号、图标 id 的对应关系尚未在本仓库验证。
- `art-source/arm/television*` 与 `brick`/`appliance` 的对应未按原版代码确认。
- 需求中的 `image/arm/<weapon-id>/`、`dist/assets/<map-id>/` 在本仓库不存在，
  不得把它们写成已存在路径。
- 任何新增迁移必须先在本文件追加「已确认」行，再改代码。

## 5. 验证入口（每次修改后必须运行）

- 引擎：`npm run test:engine`、`npm test`（`sh server/test.sh` + 4 个 node test）。
- 类型：`npm run typecheck:server`、`rtk tsc --noEmit -p server-node/tsconfig.json`。
- 浏览器：`npm run test:browser`（visual / controls / mobile，puppeteer-core，
  需 `GAME_URL=http://127.0.0.1:8077/?test=1` 且 `npm run serve:dist`）。
- 服务端：`npm run test:server`、`npm run test:server:browser`。
- 静态构建：`npm run build:static` + `npm run test:browser:static`。
- 截图/控制台：检查 `docs/screenshots/` 与浏览器验收脚本输出，比对行为差异。
