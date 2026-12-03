# 啵咕王城快速优化（2026-12-03）

## 本轮修了什么（按提示词优先级）

### 1. 首领 visual / 命中框贯通（第一眼可见 + 真实命中）
- `dist/js/engine/pve.js`：1103 设 `visual:'captain'`、hitRect `(-32,-64,64,64)`；1105 `visual:'king'`、1106 `visual:'king-possessed'`、hitRect `(-38,-78,76,78)`。原 hitRect 留在各 phase 定义，`placePveEnemy` 改为用 `m.pve.hitRect`，阶段切换 `advancePveLocked` 同步更新 hitRect。
- `dist/js/pve-art.js`：新增 captain（宽肩甲+单角+肩炮）与 king（披风+王冠，二阶段加冷光裂纹）两种原创轮廓。Renderer 的 PvE 分支现在对王城生效，不再画默认角色。
- `physics.js` 本就用 `target.hitRect || PLAYER_HIT_RECT`，设置后命中判定自动切到真实框。

### 2. 玩家近/远战术站位
- 两关都配置 `playerSpawns`：远侧源坐标 x=160、近侧 x=520。
- `placePvePlayer()` 按 sourceScale 换算、验证地面支撑，落点失效保留默认出生。
- 默认取远侧；普通对战仍走 `SPAWN_X`。
- 实测（真实碰撞图）：1073 远侧世界 x=197/y=717、近侧 x=639/y=693；1076 远侧 x=165/y=741、近侧 x=537/y=739，均有实体地面。危险区 x≈909±319（1073）、x≈775±372（1076）——**远侧在区外、近侧在区内**，符合截图的战术站位语义。

### 3. 玩家回合常驻危险区预警
- `snapshot.js` 的 `warningRange` 现在优先取敌方出手预警，否则取 `m.pve.warningRange` 常驻值；`applyPveSetup` 用 killRange 换算生成常驻区。
- 玩家在自己回合即可看到黄色危险带并选择站位。

### 4. 治疗平衡（从"抹掉进度"到"可突破"）
- 国王一阶段治疗 7000 → **1200**（原值留 `sourceHeal:7000` 对照），并加 `maxUses:2` 整场限次，`pve.healsUsed` 计数；满血不触发。
- 治疗仍独占一次敌方行动，在 resolve 时真实改权威 HP。

### 5. 巴罗夫召唤 + 国王二阶段护墙
- 新增 `summon` action（巴罗夫，1109 啵咕援兵，420 HP，上限 2）与 `wall` action（国王二阶段，双侧墙各 300 HP / 3 回合寿命）。
- 权威状态在 `m.pve.allies` / `m.pve.walls`，有唯一 ID、地面支撑、命中框、生命周期；发射事件 `pve_summon` / `pve_wall` / `pve_wall_expired` / `pve_extra_hit` / `pve_extra_destroyed`。
- 随从在玩家回合对近处玩家压制（160 伤害）；护墙每回合递减寿命。玩家实弹经 `blastHit` 可对两者造成伤害并清除。
- `renderer.js#_drawPveExtras` 绘制护墙与随从；`snapshot.js` 输出 allies/walls 供前端。

## 改前 → 改后（探针证据）

| 项 | 改前 | 改后 |
|---|---|---|
| 1073 巴罗夫 | `visual=null`, hitRect 空, 玩家 x=240 | `captain`, hitRect 64×64, 玩家 x=197（远）/639（近） |
| 1076 国王一阶段 | `visual=null`, hitRect 空 | `king`, hitRect 76×78 |
| 1076 国王二阶段 | `visual=null`, hitRect 空 | `king-possessed`, hitRect 76×78 |
| 危险区 | 仅 enemy_aim 可见，玩家回合读不到 | 玩家回合常驻可见，近侧在区内/远侧在区外 |
| 治疗 | 7000/次，无限次 | 1200/次，整场 2 次 |
| 召唤/护墙 | 无 | 随从最多 2、护墙双侧各 300HP/3 回合，可命中清除 |
| 实战命中 | — | 求解角 64°/力度 1050，impact=actor，扣 340 HP，走新 hitRect |

## 验证

- `npm run check`、`npm test`（104+2 全过）、`npm run test:pve:api`、`npm run test:skins`、`npm run test:pve:browser` 全 exit 0。
- `python3 tests/verify_map_parity.py 1073 / 1076`：mismatches 0，地图像素与碰撞位图一致。
- 探针：三阶段 visual/hitRect、近远站位与危险区、召唤上限、护墙双侧生成、真实蓄力弹道命中推进，均通过。

## 未完成 / 未覆盖

- **近/远站位未接房间 UI 选择**：`placePvePlayer` 已支持按配置放置，但本轮默认取远侧，没有让玩家在房间点选近侧的入口。近侧可通过直接调用 `placePvePlayer(match, stage.playerSpawns[1])` 到达（探针已验证）。
- **随从/护墙的弹体碰撞只做爆炸溅射判定**：`blastHit` 扩展到了候选实体，但没有做"弹体飞行中直接撞墙停止"的连续碰撞；墙更像是可被炸掉的高亮屏障，不是实体挡板。提示词要求的三种轨迹（阻挡/越过/消失后）未全部覆盖。
- **首期仍跳过 1172 杂兵关**；联机与多难度未做。
- **原创首领只有静态轮廓**：idle/移动/蓄势/发射/受击/变身/退场各动作没有逐帧动画，靠 HUD 文案和 flash 表达。真实 SWF 动作帧仍缺 FFDec/JPEXS 导出（见 `PVE_MISSING_ASSETS`）。
- 未做完整 15–25 次出手的端到端通关录像；本轮用真实弹道探针验证了单次命中推进，完整通关仍依赖既有调血流程测试。
