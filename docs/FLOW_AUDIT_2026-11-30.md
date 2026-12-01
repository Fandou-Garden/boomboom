# 全流程对照清单（2026-11-30）

对照方式：原版以 `origin_boomboom/Source Flash/src/` + `Game.Logic/` +
`Tank.Request/*.xml` 为准，网页版以 `dist/` 当前代码为准，验收都在真实
Chrome（浏览器触屏模拟，非真机）里走普通玩家入口。

图例：**已修** = 本轮改代码并实测；**已核实** = 复现不到或本来就对，
附上实测数据；**待办** = 本轮没做完。

## 1. 加载 → 进房

| 环节 | 原版 | 网页版入口 | 结论 |
| --- | --- | --- | --- |
| 首屏加载 | `ddt_loading` + `LoadingManager` | `dist/index.html#loading` + `boot()` | 已核实：加载页 → 100% → 淡出，无黑屏空面板 |
| 进房 | `room/MatchRoomView.as`、`BaseRoomState` | `server-mode.js` `#ddtRoom` | 已核实：服务端版首屏即房间，无双份弹窗 |
| 离线入口 | 无（原版必须连服务端） | `main.js` `boot()`：无 `?map=` 时直接开选图面板 | **待办**：离线入口仍是「加载 → 选图」，没有房间层；与「加载 → 个人房间」的要求有差距（改动量大，本轮未做） |
| 版本号 | 无 | `config.js BUILD_VERSION` / `index.html` / `server-mode.js` | **已修**：三处统一 v3.0.14（此前战斗 HUD 显示 v3.0.9、房间显示 v3.0.13） |

## 2. 选图 / 选武器

| 环节 | 原版 | 网页版入口 | 结论 |
| --- | --- | --- | --- |
| 封面加载 | `ChallengeChooseMapView.as` + `BaseMapItem.as`：卡片与预览复用同一张 `samll_map_s.jpg` | `main.js` `buildMapPicker()` + `map-manifest.js` | 已核实：首屏 12 张 thumb 各请求 1 次（12 个请求），完整地图资源 0 个请求 |
| 点选只改选择 | `BaseMapItem` 只切选中态 | `.map-option` click → `selectedMapId` + `paintMapPicker()` | 已核实：连点 A/B/C 期间完整资源请求数 = 0 |
| 开始才加载 | 进战场前 `RoomLoadingState` 按选中地图加载 | `enterBattle(mapId)` | 已核实：点「进入战场」后只请求所选地图 3 件（back.jpg / fore.webp / fore.map.gz），其他地图 0 请求 |
| 选武器卡片 | `PropBar` 武器格 | `buildWeaponPicker()` | **已修**：8 张卡片 107–113px，标签整串 173px 压到邻卡；改为「极·黑白家电 /（普通形态）」两行，实测无溢出；文案「十三件」改为当前八件 |

## 3. 开战 → 战斗输入

| 环节 | 原版 | 网页版入口 | 结论 |
| --- | --- | --- | --- |
| 资源就绪才计时 | `RoomLoadingState` 加载完才进 `GameView` | `enterBattle()` await `game.ready()`；服务端 `room/start` 在其后 | 已核实：点击开始 → 可操作 146ms（本地静态托管），开局计时在 `game.ready()` 之后 |
| 空格轻按 | `EnergyView.__enterFrame()` 松手即 `sendShootAction(_force)`，无最短按住时间 | `engine/match.js` `charge_release` | **已修**：去掉 `MIN_CHARGE_SECONDS` 门槛，轻按以 `MIN_FIRE_FORCE=20` 发一炮；长按正常蓄力；松手只发一炮 |
| 点完技能立刻短按 | 同上（技能是道具，不影响蓄力路径） | 同一路径 | **已修**：35ms 轻按 → `playerShots+1`，技能卡照扣（extra1 3→2、体力 240→130） |

## 4. 技能 / 体力

| 环节 | 原版 | 网页版入口 | 结论 |
| --- | --- | --- | --- |
| 消耗显示 | `PropCell.as` `showThew` → `ToolPropTip.as` 显示 `Property4` | `.skill-cost` 角标 + `aria-label` | **已修**：按 `TemplateAlllist.xml` 的 Property4 逐项对齐（110/110/110/85/80/70/55/50），手机常驻显示 |
| 实际扣费 | `GameLocalPlayer` `energy -= Property4` | `engine/match.js` `skill` 分支 | 已核实：显示值与实际扣费逐项相等；240 → 130 → 20；不足时提示需要值并标红 |
| 体力池 | `Living.maxEnergy=240`，`PrepareNewTurn()` 每回合补满 | `STAMINA_MAX` | **已修**：2000 → 240 |
| 走位扣体力 | 无（`ReduceEnergy()` 在 C# 无调用点） | `STAMINA_MOVE_COST` | **已修**：60/s → 0 |
| 手机图标尺寸 | `PropCell` 61px 图铺 61px 格 | `.skill-rail` @media | **已修**：667×375 / 844×390 都是 44px 格 + 30px 图（比例 0.68，与原版一致），不溢出、不重叠 |

## 5. 飞机（飞行 / 传送弹 10016）

| 环节 | 原版 | 网页版入口 | 结论 |
| --- | --- | --- | --- |
| 图标 | `corei.swf` Prop2Asset（10016/Pic=2） | `assets/skill-10016.png` | 已核实：逐字节相同 |
| 选中 | `LocalPlayer.useFlyImp()`：点一次选中、每回合一次 | `useCarryShortcut()` | 已核实：触屏点一次即 `carryArmed=true`、`aria-pressed=true`、再点不取消 |
| 音效时机 | 点击 008 / 道具动画 039 / 出手 **023** / 落点 **096**（`BallList.xml` **ID=3**，非模板 10016 的 114/102） | `sound.play('select'/'carry'/'fire'/'explosion')` | 2026-12-01 更正：飞行弹是 `Bomb.FLY_BOMB=3`；原记录误用 10016 弹配置 |

## 6. 暂停 / 结束 / 结算

| 环节 | 原版 | 网页版入口 | 结论 |
| --- | --- | --- | --- |
| 进入暂停 | `GameViewBase` ESC → 系统菜单并冻结 | 新增 `#pause` 按钮 + Esc | **已修** |
| 冻结范围 | 服务端 tick 停 | `scenePaused()` + `server-node/session.ts` `paused` | **已修**：站点版 countdown 59.238 恒定、飞行中炮弹 x=335 静止；服务端版 `/api/state` countdown 暂停 1.5s 恒定 |
| 结束本局回房 | 退出战斗释放会话 | `quitBattleFromPause()` | **已修**：服务端 `leaveBattle()` → `phase=idle`、房间层可见；站点版释放引擎回选图 |
| 结算只一次 | `TakeOutCardController` 单次 | `maybeShowPendingResult()` + `pendingResult` 清空 | 已核实（代码路径）：`pendingResult` 取一次即清空，暂停时推迟而不是重复 |

## 7. 性能（本机 headless Chrome，844×390 DPR2，静态托管）

| 指标 | 数值 |
| --- | --- |
| 首屏传输量 | 5.64 MB / 366 个请求（含全部共享图集与 12 张封面） |
| 点「进入战场」后新增 | ≈7.0 MB（所选地图 back.jpg + fore.webp + fore.map.gz） |
| 点击开始 → 可操作 | 146 ms (本地) |
| 首炮 + 首爆帧间隔 | p50 16.7 ms / p95 16.8 ms / max 16.8 ms，>50ms 帧 0 |
| 连续操作 2392 帧 | p50 16.7 ms，long task 0 ms |

结论：本机没有测到长帧，因此本轮没有为「首炮/首爆卡顿」做优化改动
（没有数据支撑的改动等于瞎改）。真机弱网/低端机的首屏 5.64MB 仍是最大负担，
下一轮可用 CPU 4× 节流 + 4G 限速复测再决定要不要拆分首屏图集。

## 8. 本轮新发现、未修（下一轮第一项）

**房间换图后开战，地图对不上（可稳定复现，服务端版）**

复现：房间 → 点地图框 `#ddtRoom .room-map-set` → 选第 4 张卡（`data-map=1003`）
→ 点「确定」→ 点「开始」。

实测：`GET /api/server/room` 的 `room.mapId` 变成 **1002**（点的是 1003，偏了一张），
随后战斗内的 `snapshot().mapId` 是 **1156**（更早的默认图）。

初步定位方向：`dist/js/server-mode.js` 的卡片点选/确定取值疑似用了列表索引而不是
卡片自身的 `data-map`；`startBattle()` 用 `state.room?.mapId` 作为进场地图，
而该副本在选图后没有随服务端 room 事件更新，于是「服务端 1002 / 客户端 1156」
两边不同图。这条属于「选图 → 开战」主链路，优先级高于本轮其他表现类问题。
