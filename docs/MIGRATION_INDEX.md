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

## 6. 2026-12-03 已确认：啵咕王城普通难度（只读原版核对后新增）

- 源码根目录实际为 `/Users/123jiaru/Desktop/project/game/Gunny`。`/Users/123jiaru/Desktop/project/game/boom_img` 为只读素材与碰撞出处。
- `GuluKingdomNormalGame.OnCreated()` 确认普通任务序：`1172 → 1173 → 1176`；首期按用户要求跳过 1172 杂兵关，保留 1173 巴罗夫 → 1176 国王。
- `CNM1173`：`SetMap(1073)`，NPC 1103（Baroff，Living003，血 17000，出生 (770,-1500) 落到 (770,301)，朝左），死亡即胜。
- `CNM1176`：`SetMap(1076)`，NPC 1105（Living004，血 30000）死亡后切 1106（Living005，血 20000）；只有第二阶段死亡才是最终胜利。
- `PVEGame` 原版仅整局结束 `Stop()` 时 `TakeCard()` 一次；多关中间胜利不发放实物。JS 接入沿用“中间转场、最终一次结算”。
- `LoadMapsItems.xml` 解压确认 1073/1076 的 `ForePic=""`、`DeadPic="dead"`；`dead.map` 为 `[int32 w][int32 h][MSB-first rows]` 碰撞位图（1073:1500×811，1076:1784×992），重采样到引擎 1843×1020 后保留 dead 层碰撞与坑洞规则。

## 7. 2026-12-03 验收：啵咕王城 + 加载优化

- 命令：`npm run check`、`npm test`、`npm run test:pve`（= `tests/server/pve-e2e.mjs` + `tests/pve_loading.mjs`）。
- 服务端临时端口/临时 SQLite 实测：副本 ID 非法拒绝；客户端提交的 `stageId/mapId` 被忽略；同一 battle 从 1073/1103 推进到 1076/1105 → 1106；巴罗夫死亡时 `winner=null` 且 `reward_boards=0`；最终胜利只生成 1 张奖励盘；失败无奖励盘且可重开首关；回房保留普通地图 1001；普通对战无 `pve` 字段；SSE 收到 `pve_stage` / `pve_phase` / `pve_attack`。
- 浏览器实测（Chrome `requestfinished` 响应头 `content-length` 汇总，**不是**静态文件体积）：
  - Node 冷启动→房间首屏：113 请求 / 4,201,695 bytes；战斗图/炮弹/完整地图/NPC 请求为 0。
  - Node 点 PvE→巴罗夫就绪：191 请求 / 6,074,979 bytes；断言无 1076、无另一武器家族逐帧图。
  - Node 巴罗夫→国王转场：12 请求 / 1,382,550 bytes；只加载 1076 前景/背景/碰撞，不重复 1073 前景。
  - 静态站三段：121 / 4,317,037；189 / 5,837,817；12 / 1,179,154 bytes，断言同上。
- 2026-12-03 复跑（补齐 `dist/data/1073|1076.fore.map(.gz)` 后）：Node 三段 113/4,201,872、191/6,074,979、12/1,382,550；静态站三段 121/4,317,214、114/3,232,069、91/3,796,144。请求数随浏览器磁盘缓存命中波动；本文与上方数字均为真实 `requestfinished` 汇总，只用于对照，不是固定基线。
- 静态文件大小（单独口径，不能当实测流量）：旧 `boot()` 八武器去重清单 253 文件 / 1,369,521 bytes（1.306 MiB）；当前默认司马砸缸单武器战斗图清单 38 文件 / 324,697 bytes。
- 素材缺口不改判：`Living003/004/005` 的 SWF 存在但本环境无 FFDec/JPEXS，不能导出真实动作帧/锚点；具体路径与影响登记在 `dist/js/engine/pve.js# PVE_MISSING_ASSETS`，未生成替身图。

### 简单 PvE

| 副本 | 房间至结算 | Gunny 对照入口 |
| --- | --- | --- |
| 琥珀蚁巢 | `1901` 两批卫蚁 → `1902` 晶壳蚁后 → 翻牌 | `Game.Server/GameServerScript/AI/Game/AntCaveSimpleGame.cs:13` 载入 2001、2002。`AI/Messions/DCSM2001.cs:125` 判定小兵阶段。`AI/Messions/DCSM2002.cs:68` 创建蚁后，`:99` 判定关卡结束 |
| 齿轮王城 | `1911` 两批守卫 → `1912` 铜钟城主 → 翻牌 | `Game.Server/GameServerScript/AI/Game/GuluKingdomSimpleGame.cs:13` 载入 1072、1073。`AI/Messions/CSM1072.cs:62` 创建杂兵，`:194` 判定小兵阶段。`AI/Messions/CSM1073.cs:70` 创建首领，`:110` 判定关卡结束 |

源版的同屏分组在单人引擎里改为逐批登场，战场、敌人造型和简单难度数值采用本项目设计。`Game.Logic/PVEGame.cs:1724` 提供跨关重新初始化的顺序，回房、判胜和奖励使用现有 BoomBoom 入口。

`scripts/build_simple_pve_maps.py` 从同一张前景遮罩导出 WebP 透明区和引擎碰撞位图。场景切换沿用本局配装，只有进入具体关卡才加载它的地图。两关共用一场服务器战斗，战败和中间关没有奖励盘。验证入口是 `tests/engine/pve-simple.test.mjs` 与 `tests/server/pve-e2e.mjs`。

本轮本地 HTTP 加载数据、图集源帧、冷热缓存与回房释放证据见 [资源加载验收](RESOURCE_LOADING.md)。
