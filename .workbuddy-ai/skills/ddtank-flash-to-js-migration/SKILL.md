---
name: ddtank-flash-to-js-migration
description: 把弹弹堂 / Gunny 的 Flash、ActionScript 与 SWF 内容迁移为纯 JavaScript 浏览器游戏。用于技能图标、武器、地图、音效、战斗行为、弹道、地形破坏等原版功能迁移，以及 SWF 提取、原版代码核对、逐功能迁移与浏览器验证。Use when migrating any original Flash/AS/SWF feature into the pure-JS boomboom game.
---

# DDTank / Gunny Flash → 纯 JavaScript 迁移

## 适用范围

仓库 `/Users/123jiaru/Desktop/project/game/boomboom`：把原版 Flash/ActionScript/SWF
内容与行为，**逐个功能**迁移为纯 JavaScript 浏览器游戏。目标是复用原始美术与音效、
保持行为一致，而不是重写游戏。

## 固定工作流（严格按顺序，不得跳步）

1. **扫描并建立资源索引**
   - 先读 `docs/MIGRATION_INDEX.md` 与 `docs/TOKEN_EFFICIENT_INDEX.md`。
   - 只对「本次功能涉及的目录」做限定扫描（目录 + 文件类型 + 关键词），
     不得无原因全仓库搜索，不得重复分析未变化的文件。
   - 新确认的路径、类名、帧号、音效 id 追加到 `docs/MIGRATION_INDEX.md`。
2. **使用 JPEXS / FFDec 提取 SWF**
   - 从外部原版资源目录取得 SWF（本仓库当前 `*.swf` 数量 = 0）。
   - 本机 `java` 可用，但 `ffdec` / `jpexs` 命令未安装；不可用时明确记录阻塞，
     不得用「看起来像」的 png 代替 SWF 提取结果。
   - 导出 DefineSprite / DefineSound / 帧与类名，记录导出路径与校验值。
3. **定位 ActionScript 行为**
   - 在**原版代码**中定位真实触发点，例如 `RightPropBar.__itemClicked()`、
     `GameLiving.doUseItemAnimation()`、`ShootBombAction.executeImp()`、
     `EnergyView.as#__enterFrame`、`GameLocalPlayer.as#__shootTimer`、
     `SimpleBomb.bomb()` / `MakeDamage()`、`Map.Dig()`、`BaseGame.GetNextWind()`。
   - 读原版代码的对应行，不靠文件名、图标名或目录名推断用途。
4. **建立 Flash 类 / 帧 / 音效 ↔ JS 模块对应关系**
   - 写入 `docs/MIGRATION_INDEX.md` 第 2 节表格：原版入口 → 当前纯 JS 文件。
   - 一条对应关系至少包含：原版类名或方法、帧/标签或 SoundID、JS 文件与函数。
5. **每次只迁移一个完整功能**
   - 一个功能 = 一条可独立验证的行为（例如「技能选择音效」「某把武器的发射音」
     「某地图碰撞」「大招弹数」）。
   - 在动手前用一句话写出本轮范围；范围外文件不修改。
6. **运行游戏**
   - `npm run serve:dist`（静态 8077）或 `npm start` / `npm run start:server`。
   - 浏览器入口 `dist/index.html`，测试参数 `?test=1`。
7. **自动操作验证**
   - 用 puppeteer-core 脚本 `tests/browser_acceptance.cjs`、`browser_controls_audio.cjs`、
     `browser_mobile.cjs`、`browser_static.cjs` 或 `npm run test:browser`。
   - 自动完成进入战斗 → 选技能 → 蓄力 → 发射 → 命中 → 结算的动作链。
8. **检查截图、控制台错误和行为差异**
   - 截图对照 `docs/screenshots/` 与 `art-source/_reference/`，检查 HUD、弹坑、
     人物动作、武器表现。
   - 检查 console error / pageerror / 网络失败；与原版行为逐项比对差异。
   - 任何差异都要写明「原版是什么 / 当前是什么 / 是否本轮修复」。
9. **更新迁移记录**
   - 把已确认结论追加到 `docs/MIGRATION_INDEX.md` 第 3 节（简短索引），
     必要时更新 `docs/PROGRESS.md`。
   - 索引一旦写入，后续不得再对同一结论做全仓库搜索。
   - 运行 `bin/rtk git status` / `bin/rtk git diff` 确认只改了本轮范围。

## 必须维护的索引（见 `docs/MIGRATION_INDEX.md`）

| 索引项 | 当前记录要点 |
|---|---|
| 技能图标 | `_corei.swf`，类名 `Prop{Pic}Asset`；本仓库 SWF 数为 0，需从外部原版用 JPEXS 提取；当前网页图标在 `dist/assets/items/`、`art-source/items/` |
| 武器素材 | 需求的 `image/arm/<weapon-id>/` 不存在；实际 `art-source/arm/television{,2,3,4}/`、`dist/assets/weapon-appliance/`；武器 id = `brick` / `appliance` |
| 地图画面 | 需求的 `dist/assets/<map-id>/` 不存在；实际清单 `dist/js/map-manifest.js#MAP_MANIFEST`、生成脚本 `scripts/gen-map-assets.py`、`dist/assets/` 平铺 + 6 个子目录 |
| 地图碰撞 | `dist/data/<map-id>.fore.map` 或 `.gz`；12 个 id 已确认（1001/1002/1003/1008/1014/1035/1038/1049/1156/1157/1190/1192） |
| 原版战斗入口 | `GameManager.as` → `GameView.as` → `MapView.as` → `FightControlBar.as` |
| 人物发射前动作入口 | `EnergyView.as#__enterFrame` / `sendShootAction(force)`、`GameLocalPlayer.as#__shootTimer` → `calcBombAngle()`、`ShootBombAction.executeImp()`、`Living.ShootImp()` |
| 技能选择音效入口 | `RightPropBar.__itemClicked()`（`:252`）、`PropShortCutView.as:90/97`、`WeaponPropBar.as:61`、`SoulPropBar.as:142` → SoundID `008` |
| 发射 / 命中 / 爆炸 / 大招音效入口 | `ShootBombAction.executeImp()`→ShootSound、`SimpleBomb.bomb()`→BombSound、`GameLiving.doUseItemAnimation()`→`039`；受击无独立 SoundID；网页 SOUND 表在 `dist/js/main.js`（110/116/100/107/039） |
| 地形破坏 / 弹道 / 风力 / 伤害逻辑入口 | 原版 `Map.Dig()`、`BombObject.MoveTo()`/`EulerVector`、`BaseGame.GetNextWind()`/`PVPGame.NextTurn()`、`SimpleBomb.MakeDamage()`；JS = `dist/js/engine/{terrain,crater-masks,physics,actions,match,damage,constants}.js`、`dist/js/{terrain,explosion,physics,config,main}.js` |
| 当前纯 JS 实现对应文件 | `docs/MIGRATION_INDEX.md` 第 2 节完整表；服务端镜像 `server-node/src/{config,engine-loader}.ts`、`battle/engine-host.ts` |

## 硬性规则（违反即停止本轮迁移）

- **禁止一次重写整个游戏**；一次只做一个完整功能，且必须可独立验证。
- **禁止根据文件名猜测资源用途**；必须先看原版代码与实际资源（SWF tag 流、
  `DefineSprite` 帧、`BombConfig.xml` / `BallList.xml` 配置、实际音效采样）。
- **先查原版代码和实际资源，再实现**；没有证据就标「未确认」，不写实现。
- **优先复用原始美术和音效**；有原版 SoundID 一律用原版采样，不用合成音替代。
- **每次修改后必须运行验证**（引擎测试 + 类型检查 + 浏览器自动操作 + 截图/控制台检查）；
  失败只读取相关错误与必要上下文，修完重跑。
- **已确认的结论写入简短索引**（`docs/MIGRATION_INDEX.md`），后续不得重复全仓库搜索。
- **保留纯 JavaScript 架构，不引入 Go/WASM**（`server/` 的 Go 与 `scripts/*.go`
  是离线生成/旧后端，不得变成浏览器运行时依赖）。
- **所有路径必须以项目实际扫描结果为准**；需求里给出的路径若与扫描不符，
  以扫描结果为准并在索引里记录差异。
- **不要覆盖已有 Skill 或项目已有修改**；工作区存在未提交改动，先 `git status` 确认范围。
- 命令输出优先用 `bin/rtk` / `rtk` 压缩，但失败时必须读原始完整输出，
  不允许为了省 token 省略验证或错误检查。

## 当前已定结论（不要重新推导）

- 只保留 `brick`（司马砸缸）与 `appliance`（极·黑白家电）两把武器。
- 普通命中固定 `D = 340`；增伤百分比相加；大招 `+50%` → 510。
- 唯一伤害入口 `dist/js/engine/damage.js#resolveHitDamage`；
  `physics.js` 只保留 `blastHit()` 命中范围判定。
- 已删除暴击 / 随机浮动 / 距离衰减 / 护甲防御 / 攻击牌惩罚 / 机器人低攻击倍率。
- 弹道、爆炸表现、地形破坏与伤害计算分离；大招保留原版 Special 弹、
  数量 / 散射 / 坑洞形状。
- 旧存档不删资产：下线武器实例迁移为司马砸缸（`server-node/migrations/006_two_weapons.sql`）。
