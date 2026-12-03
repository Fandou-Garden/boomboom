# 「守护天使」治疗副武器交付说明（2026-12-03）

## 1. Gunny 本机源码核对（只读）

三个 XML 都是 zlib 压缩，解压到 `/tmp/gunny-decompressed/` 后读取，原文件未改动。

| 核对项 | 本机结果 | 与用户此前记录 |
| --- | --- | --- |
| `Tank.Request/TemplateAlllist.xml:4505` | `TemplateID="17001"`，`Name="Thiên sứ ban phúc "`（越南语本地化），`Property1=64`（弹种）、`Property2=1`、`Property3=32`、`Property4=110`、`Property5=0`、`Property6=2`、`Property7=500`、`Property8=500`、`CategoryID=17` | Property3/4/7 一致；另有 Property1/2/5/6/8 |
| 精确名称「守护天使」 | **不存在**。全表无「守护天使」，也无「天使之赐」中文条目 | 按约定 BoomBoom 显示「守护天使」，对应 Gunny 17001 |
| `Tank.Request/bombconfig.xml:151` | `<Item TemplateID="17001" Common="64" CommonAddWound="64" CommonMultiBall="64" Special="64" />` | 一致（全用 64 号治疗弹） |
| `Tank.Request/BallList.xml:59` | `ID="64" Power="0" Radii="60" Crater="" Amount="1" ShootSound="023" BombSound="093"` | 一致：半径 60、单发、无炮坑、发射音 023 |
| `Game.Logic/Phy/Object/Player.cs:2814-2851` `UseSecondWeapon()` | `Property3==31` 走护甲分支，否则 `SetCurrentWeapon()` + `OnPlayerCure()`；`ShootCount=1`；`m_energy -= Property4`；`deputyWeaponResCount--`；实际回血在投掷落点结算 | 一致 |
| `Player.cs:474,2323` 次数初始化 | `deputyWeaponResCount = StrengthenLevel + 1`；基础 +0 → 1 次 | 一致 |
| `Game.Logic/Phy/Object/BombType.cs` | `CURE = 3`；`BallMgr.cs:57` 把 ball 64 映射为 `BombType.CURE` | 一致 |
| `SimpleBomb.cs:66,91` | `m_radius = info.Radii`（60）；`playersAround = FindHitByHitPiont(GetCollidePoint(), m_radius)` | 治疗半径取弹种 Radii，一致 |
| `SqlDataProvider/Data/BallInfo.cs:58` | ID 64 在 `IsSpecial()` 列表 → `SimpleBomb.cs:74` `digMap=false`，无地形破坏 | 一致 |
| `SimpleBomb.cs:183-245` `BombType.CURE` | `num2 = Property7 * 1.1^StrengthenLevel * num`；`num = 0.4`（爆点处还有玩家）或 `1.0`；再加公会 `ConsortionAddBloodGunCount` 与宠物 `IncreaseAngelicPoint`；对 `playersAround` 所有玩家及 helper NPC 逐个 `AddBlood` | 有差异，见第 4 节 |
| `Game.Logic/Living.cs:674-685` `AddBlood` | `m_blood += value; if (m_blood > m_maxBlood) m_blood = m_maxBlood;` | 满血封顶，一致 |

**结论**：用户记录全部核对成立；唯一显著出入是本机 Gunny 是越南语包，17001 的显示名不是中文「天使之赐」，也没有「守护天使」。

## 2. 改动文件（均为现有工作区内容的延续/补全）

**副武器与治疗弹核心（已有草稿，逐条核对后保留）**
- `dist/js/engine/constants.js`：`GUARDIAN_ANGEL`（17001/64/500/110/1 次）、ball 64 的 `BALL_DEFS` 条目
- `dist/js/engine/actions.js`：`planVolley` 的 cure 分支、`armDeputyLocked()`、`recoverHealthLocked()` 增加 `deputyWeaponId`、落点结算回血（伤害/挖坑为 0）
- `dist/js/engine/match.js`：`deputyWeapon` 初始化、`case 'heal'` 改为装填、POW/技能/飞机互斥
- `dist/js/engine/snapshot.js`、`dist/js/engine/index.js`：权威快照下发 `deputyWeapon`
- `dist/js/main.js`：H 键与心形按钮、血量/体力/次数/按钮反馈、发射音 023、帮助文案
- `dist/js/net-client.js`：权威状态同步、装填去重、治疗浮字 `+实际值`、无炮口特效
- `dist/js/server-mode.js`、`server-node/src/services.ts`、`server-node/src/engine-loader.ts`：进房独立显示副武器，仍保留 8 个主武器
- `dist/index.html`、`dist/styles.css`、`dist/styles-room.css`：心形按钮与房间副武器槽样式

**本轮新增的回归断言**
- `tests/engine/match.test.mjs`：新增「守护天使入口互斥：非回合/无次数/飞机/POW/重复按键，出界结算为零」
- `tests/engine/pve-simple.test.mjs`：首领变身保持次数断言、跨关次数重置用例

未触碰用户既有的黑白家电美术回退、PvE 平衡/免坑/随从护墙改动，也未触碰 8100 服务与 Git 暂存区（暂存区始终为空）。

## 3. Gunny 依据 vs BoomBoom 操作适配

**有 Gunny 源码依据的行为**：副武器命名对应 17001；弹种 64；治疗量 500（+0）；消耗 110 体力；每图 1 次；副武器选中即扣次数/体力、切换当前弹种；单发；落点在 60px 范围内才回血；满血封顶；伤害 0；无炮坑；发射音 023；选中音 039。

**BoomBoom 操作适配**：Gunny 桌面端用 R，BoomBoom 的 R 已是 POW，故沿用 H 键与现有心形按钮；普通瞄准/蓄力/发射流程打出一发；POW、飞机（F）、技能牌与治疗弹互斥；客户端按权威快照刷新血条、体力、次数与按钮；浮字显示 `+实际回血量`。

## 4. 原版与本次单人自疗的差异（明确不在实现范围）

1. **0.4 命中系数**：原版 `num = 0.4` 当爆点处仍有玩家，`1.0` 否则；本次固定按基础 500（满血封顶），不施加 0.4 惩罚。
2. **强化与加成**：原版乘 `1.1^StrengthenLevel`，并加公会 `ConsortionAddBloodGunCount` 与宠物 `IncreaseAngelicPoint`；本次仅基础 +0。
3. **多人命中**：原版遍历 `playersAround`，对同队玩家和 helper NPC 分别回血；本次只回玩家自己，敌人与 PvE 附属实体不受治疗。
4. **特殊弹 10009**：原版对 ID 10009 有按生命上限百分比的独立治疗分支；64 号弹走的是 Property7 分支，本次只实现后者。
5. **回合语义**：原版 `UseSecondWeapon` 还递增 `m_useitemCount`、加 `Property5` 延迟并发包；BoomBoom 以「装填后正常发射」结束回合，不额外占用一次行动。

## 5. 验收结果

**命令（临时端口 + 临时 SQLite，未动 8100）**

| 命令 | 结果 |
| --- | --- |
| `npm run check` | 通过（`tsc --noEmit` + 全部 JS `node --check`） |
| `npm test` | 109 + 2 全通过，0 失败 |
| `npm run test:server` | 7/7 通过 |
| `npm run test:pve:api` | 通过（端口 54030、临时库 `/tmp/ddt-pve-api-PsalFg`，双关推进、阶段切换、事件广播均正常） |
| `npm run test:map` | 通过（1156 前景图像与碰撞位图 0 差异） |

**关于「104 通过 2 失败」**：未能复现。git HEAD 基线（独立 worktree）为 104/104 通过；改动前当前工作区为 107/107 通过；补测后 109/109 通过。`pve-simple.test.mjs:67` 的普通弹挖坑断言在基线与当前都通过，无需修复，因此未扩大改动范围。

**真实浏览器实测（临时 Node 服务 + 静态站，Chrome headless）**

| 场景 | 结果 |
| --- | --- |
| Node 普通对战，H + 空格 | 生命 1300→1800；实际回血 500；伤害 0；挖坑 0；装填音 039；发射音 023 |
| Node 啵咕王城（1073），H + 空格 | 生命 1300→1800；回血 500；伤害 0；挖坑 0 |
| 接近满血 | 1990→2000，实际回血 10，封顶正确 |
| 打远 | 1850→1850，落点 out，回血 0，不挖坑 |
| Node 触屏心形按钮 | 1300→1800，回血 500 |
| 静态版触屏心形按钮 | 1300→1800，回血 500 |
| 静音 | 仍正确回血 1300→1800，音频事件数 0 |

**引擎回归覆盖**：重复按键不重复扣体力；体力不足/无次数/非玩家回合不装填；POW 与飞机互斥；同图首领变身保持次数；跨关重新给 1 次；重开恢复 1 次。

注：仓库自带的 `tests/browser_controls_audio.cjs` 在本机先失败于与治疗无关的待机帧断言（`idle player must stay on STAND frame 26, got 0`，属黑白家电美术回退范围），故本次用上面的聚焦脚本完成治疗链路实测，未改该测试。

## 6. 未检查 / 风险

- 未跑完整 `npm run test:browser` 全套；只跑了聚焦治疗脚本、引擎/服务端/API/地图测试。
- 0.4 系数、强化与宠物/公会加成为有意省略（见第 4 节），若以后要做「强化版守护天使」需补规则与来源依据。
- 本轮未改任何美术回退或 PvE 平衡文件；`docs/GULU_NOCRATER_CARD.md` 等非本轮文件保持原样。
