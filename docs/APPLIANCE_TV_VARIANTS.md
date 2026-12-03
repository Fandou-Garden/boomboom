# 黑白家电（television）四态外观 · 资源与源码核对表

> 形态 Ⅲ 的现行图标、背负、投掷和弹体是新版重绘，沿用本表的模板与 Ball ID。见 [美术更新](ART_POLISH.md)。

> 分支 `tv`。只做「极·黑白家电」四种外观 + 原版战斗表现，不新增强化系统、不加武器等级、不动其他武器。
> 依据源码 commit `057c71a`（与 `dist/js/engine/constants.js` 的 SOURCE_COMMIT 一致）。

## 1. 物品条目（TemplateAlllist.xml，zlib 解压）

| 用途 | TemplateID | 名称（上游） | Pic | Quality | Level | 属性(攻/防/敏/幸) |
|---|---|---|---|---|---|---|
| 基础（普通） | 7014 | Vip TV, tủ lạnh | `television` | 4 | 3 | 95/95/95/95 |
| 普通版同名 | 7111 | Điện gia dụng | `television` | 3 | 2 | 57/57/57/57 |
| 强化进阶 1 | 70141 | VIP-Tivi Tủ lạnh | `television2` | 4 | 3 | 114/114/114/114 |
| 强化进阶 2 | 70142 | VIP-Tivi Tủ lạnh | `television3` | 4 | 3 | 148/148/148/148 |
| 强化进阶 3 | 70143 | VIP-Tivi Tủ lạnh | `television4` | 4 | 3 | 179/179/179/179 |
| 强化进阶 3（另一候选） | 70144 | VIP-Tivi Tủ lạnh | `television6` | 4 | 3 | 179/179/179/179 |

- `goldequiptemplateload_out.xml`：70142→70143 Pic `television4`、70144→70143 Pic `television4`，即进阶链的终点落回 `television4`。
- **结论**：四套外观候选绑定为 `television`(普通) / `television2`(形态二) / `television3`(形态三) / `television4`(形态四)。`television6` 是 RefineryLevel 3 的并列第二候选，本轮不采用。
- 说明：`7014x` 系列是 `itemstrengthengoodsinfo.xml` 强化进阶的**换模板形态**（GainEquip 链），不是独立的「品质等级」。本轮只用其 `Pic` 作为外观，**不接强化换模板逻辑**，四态外观只改图、不改等级/攻击/弹道/坑洞。

## 2. 弹丸与必杀（BallList.xml，zlib 解压）

| 用途 | Ball ID | Power | Radii | Crater | BombPartical | FlyingPartical | 音效(射/爆) | ActionType |
|---|---|---|---|---|---|---|---|---|
| 普通弹 | 321 | 1.0 | 55 | **321** | 321 | 28 | 110 / 100 | 0（投掷 SHOWTHROWS） |
| 必杀 | 331 | 1.5 | 65 | **331** | 331 | 29 | 109 / 099 | 0（投掷） |

- 当前 `constants.js` 里 appliance 用的是 `ball 321 → crater '50'`、`331 → crater '401'`（**通用坑，非原版**）。本轮改为 `321 → crater 321`、`331 → crater 331`。
- `WeaponBallManager.as`/`BallManager.as` 的资源命名：`Bomb{craterID}`(坑图) / `bullet{TemplateID}`(弹体) / `blastOutMovie{blastOutID}`(爆炸)。弹丸用 `bullet321`、爆炸 `blastOut321`，坑用 `Bomb321`（即 crater 321）。

## 3. 坑洞掩码（服务端权威 `.bomb` 文件）

`BallMgr.smethod_1`：`bomb\{ID}.bomb` 二进制 Tile（前 4 字节 width LE + 4 字节 height LE + `(w/8+1)*h` 字节 MSB-first 掩码）。实测解码：

| Ball | 文件 | 宽×高 | 实心位数 |
|---|---|---|---|
| 321 | `Road.Service/bin/Debug/net48/bomb/321.bomb` | 116×88 | 5289 |
| 331 | `Road.Service/bin/Debug/net48/bomb/331.bomb` | 132×100 | 6573 |

- `Tile.Dig(cx, cy, surface, border)`：坑以命中点 `(cx,cy)` 为中心，`cx - w/2`、`cy - h/2` 落位，只移除已存在实心像素；末行 `y >= BEDROCK_Y` 不挖。落点 = 弹体碰撞点 `(m_x, m_y)`。
- `SimpleBomb.cs`：`digMap` 在 `IsSpecial()` 时为 false（必杀不挖坑），普通弹 digMap=true。**注意：必杀 331 不挖坑**，但仍需按 `m_shape`（Tile 331）表现；普通弹 321 才挖坑。→ 需按原版核对：必杀是否真挖坑由 `IsSpecial()` 决定，331 的 Power=1.5 但若被标 special 则 digMap=false。**待确认**：331 是否 `IsSpecial()` 为真（`IsSpecial()` 实现见 SqlDataProvider/Data/BallInfo.cs）。

## 4. 持武图层 / 动作（Source Flash）

- 角色持武：`renderer.js` 用 `images.weapons[actor.weapon]`（78×78 单帧），在 SHOWGUN/SHOT 时叠在角色前方，锚点 `weaponPivotX/Y`，投掷类走 `ACTOR_FRAMES.showthrows`，枪类 `showgun`。
- 原版持武真实资源在 `arm/{pic}/1/0/game.png`（1482×285 图集，普通弹动作）与 `arm/{pic}/1/1/game.png`（必杀动作），`1/0/show.png`（250×312 展示/待机图）。这些是**角色持武器动作图集**，非背包图标。
- 当前 boomboom 用的 `weapon-appliance.png` 只是 78×78 背包图标，**不是持武战斗图**。本轮需接入真正的持武动作（见下）。

## 5. 素材映射（boom_img 归档，已 sparse-checkout 核对）

四套（television / television2 / television3 / television4）文件完全一致：

| 用途 | 原仓库路径 | 尺寸 | 说明 |
|---|---|---|---|
| 背包图标 | `arm/{pic}/00.png` | 78×78 | 背包/列表图标 |
| 图标副本 | `arm/{pic}/1/icon.png` | 78×78 | 同 00.png |
| 展示/待机 | `arm/{pic}/1/0/show.png` | 250×312 | 房间预览、待机持武 |
| 普通弹动作 | `arm/{pic}/1/0/game.png` | 1482×285 | 战斗持武动作图集（1-bit 掩码 + 彩色版分离） |
| 必杀动作 | `arm/{pic}/1/1/game.png` | 1482×285 | 必杀持武动作图集 |

> 本地 `Gunny` 仓库 `Tank.Flash/resource/v1.1/image/arm/` 下 television2/3/4 只有 `00.png`（缺 1/0、1/1），完整资源从 boom_img 补齐。

## 6. 现状问题（待修）

1. `constants.js` appliance：ball 321/331 的 crater 用 50/401（通用），应改 321/331。
2. `weapon-appliance.png` 是 78×78 图标，非持武战斗图；缺真正的 4 套持武动作接入。
3. 房间武器列表 `server-mode.js` 的 `room.weapons` 直接映射 `weapon_instances`，appliance 只有一个入口，需加四态缩略图切换 + 独立外观字段。
4. 坑洞：需把 `321.bomb`/`331.bomb` 转成 `crater-321.png`/`crater-331.png` + 掩码，接入 `crater-masks.js` 与 `craterArtUrls`。

## 7. 待确认项（已逐项核实）

- **必杀 331 是否挖坑**：`SqlDataProvider/Data/BallInfo.cs` 的 `IsSpecial()` 是硬编码 switch，331 **不在**特殊列表内，返回 false → `digMap = !IsSpecial() = true`。**结论：331（必杀）也挖坑**，坑用 crater 331（132×100）。
- **四套外观确认**（四张 00.png 并排核对）：television=红CRT+青绿冰箱、television2=青绿CRT+白灰冰箱、television3=平板(水族屏)+灰法式门冰箱、television4=金色复古TV+金色冰箱。确为四套不同配色/造型，同一「TV+冰箱」概念。
- **game.png 帧布局**：1482×285，1-bit(1/0)=普通弹动作掩码、8-bit(1/1)=必杀动作彩色；均为角色持武/投掷动作图集（非单帧）。角色持武为通用 SHOWTHROWS 动作 + 武器叠层，不自创动作。
- **show.png 锚点**：250×312，内容偏右下角，为房间/背包展示图。

## 8. 收尾决定（当前实现口径）

按"最小可运行闭环、不做多余优化"的要求，本期只交付以下范围，其余全部搁置：

- **做**：房间武器列表仍只有「极·黑白家电」一个入口；装备该武器时显示四张缩略图（普通 / 形态二 / 形态三 / 形态四），点击即切换房间预览，外观写入 `weapon_instances.appearance` 独立字段并持久化。
- **做**：战斗中四态**统一**使用现有默认资源 `assets/weapon-appliance.png`（持武）与 `assets/projectile-appliance.png`（弹丸），不做四套持武/弹丸替换。
- **做**：坑洞沿用原版 `321.bomb` / `331.bomb` 解码出的 `crater-321.png` / `crater-331.png` 与掩码；四态共用同一套弹道、伤害、爆炸、挖坑规则。
- **不做**：四套 `show.png` 裁切、2× 清晰化战斗图集、四态持武/弹丸/爆炸差异、`game.png` 帧拆分与锚点接入、任何生成式重绘。
- **不做**：不修改 Go 服务、不改物理与数值、不新增强化或武器等级系统。

## 9. 战斗美术四态盘点（2026-11-30 实测核对）

按 `TemplateAlllist.xml → bombconfig.xml → BallList.xml → SWF 内部符号` 链路核对。
XML 为 zlib 压缩，解压后读取。所有路径均为本地 `boom_img/inetpub/wwwroot/Request`
与 `Resource/image`，已导出到 `dist/assets/`。

### 9.1 映射链（四态）

| 形态 | TemplateID | Pic | 普攻 / 大招 Ball | 飞行粒子 | 爆炸 BombPartical | 坑 Crater |
|---|---|---|---|---|---|---|
| Ⅰ | 7014 / 7023 | `Stelevision` | 321 / 331 | 28 / 29 | 321 / 331 | 321 / 331 |
| Ⅱ | 70141 / 70231 | `Stelevision2` | 322 / 332 | 48 / 49 | 321 / 331 | 321 / 331 |
| Ⅲ | 70142 / 70232 | `Stelevision3` | 323 / 333 | 72 / 74 | 321 / 331 | 321 / 331 |
| Ⅳ | 70143 / 70233 | `Stelevision4` | 324 / 334 | 73 / 75 | 321 / 331 | 321 / 331 |

- `bombconfig.xml`：7014→Common 321/Special 331，70141→322/332，70142→323/333，70143→324/334（`70 2x` 换模板形态同值）。
- `BallList.xml`：321–324 均 `ActionType=0`（投掷）、Radii 55、BombPartical **321**、Crater **321**；331–334 均 Radii 65、BombPartical **331**、Crater **331**。→ **四形态共享普攻爆炸 321 与大招爆炸 331**，不硬凑四份。
- `WeaponBallManager` 换弹种（加伤 3212/3222…、多弹 3211/3221…、必杀Ⅱ 881/882…）的 BombPartical/Crater 同样落在 321/331，无需独立爆炸坑美术。

### 9.2 FFDec 对 `blastout321.swf` 的符号核对（第一形态）

`java -jar ffdec.jar -export sprite` 导出全部 sprite：

| sprite 符号 | 帧数 | 角色 | 结论 |
|---|---|---|---|
| `blastOut321_fla.dianqikaipao_6` | 51 | 出手火花 | 开炮电花，非武器本体 |
| `blastOut321_fla._1_5` | 11 | **武器本体** | 带 FrameLabel `start@0 / shot@3 / end@7`；f004–f006 是红色 CRT 电视本体，f007–f008 电花，其余残影/空帧 |
| `shootMovie321` | 1 | 开炮闪光 | **单帧，不是武器本体**——不能拿它当蓄力时的背层武器 |
| `bullet321` | 1 | 飞行弹体 | 脱手后独立弹体，与本体动画分离 |

- 结论：真正的武器本体是 `blastOut321_fla._1_5`（11 帧，含 start/shot/end 标签），**`shootMovie321` 只有 1 帧火花**；房间 `icon.png`（78×78 紫底卡片）绝不进战斗。
- 战斗背层另走原版 `arm/<Pic>/1/1/game.png`（1482×285，13×3×114×95 纯武器图集，红绿基础版家电本体，无紫卡），与角色同坐标/缩放/翻面绘制。

### 9.3 逐项素材盘点（原始路径 / 符号 / 适用形态 / 验证）

| 项目 | 原始路径 / 符号 | 适用形态 | 导出位置 | 验证 |
|---|---|---|---|---|
| 房间图标 | `arm/<Pic>/1/icon.png`（78×78 紫底卡） | ⅠⅡⅢⅣ 各一 | `assets/weapon-stelevision-{1..4}.png` | ✅ 存在（仅 HUD，不进战斗） |
| 展示图 | `arm/<Pic>/1/0/show.png`（250×312） | ⅠⅡⅢⅣ 各一 | `assets/arm/stelevision-{n}-show.png` | ✅ 存在（房间预览） |
| 背武/手持图集 | `arm/<Pic>/1/0/game.png` + `1/1/game.png`（1482×285） | ⅠⅡⅢⅣ 各一 | `assets/arm/stelevision-{n}-hold-{0,1}.png` | ✅ 存在，战斗背层用 `1/1` |
| 蓄力准备/抡臂出手 | `blastout<Ball>_fla._<n>_5`（11/14 帧，start/shot/end） | ⅠⅡⅢⅣ 普攻+大招各一 | `assets/balls/weapon-32{n}/`、`weapon-33{n}/` | ✅ 321/331 帧标签已核对；四态帧齐全 |
| 普攻飞行弹体 | `blastout32<n>.swf → bullet32<n>` | ⅠⅡⅢⅣ 各一 | `assets/balls/bullet-32{n}.png` | ✅ 存在 |
| 大招飞行弹体 | `blastout33<n>.swf → bullet33<n>` | ⅠⅡⅢⅣ 各一 | `assets/balls/bullet-33{n}.png` | ✅ 存在 |
| 出手火花 | `blastout<Ball> → dianqikaipao_6` | ⅠⅡⅢⅣ 普攻+大招各一 | `assets/balls/shoot-32{n}/`、`shoot-33{n}/` | ✅ 存在 |
| 命中爆炸 | `bullet321/bullet331 → blastOutMovie321/331` | **四态共享**（普攻 321 / 大招 331） | `dist/assets/balls/atlases/`，原帧在 `art-source/ball-animation-frames/` | ✅ 存在 |
| 坑洞/坑边 | `bomb/321.bomb`、`331.bomb` → crater | **四态共享**（普攻 321 / 大招 331） | `assets/crater-321.png`、`craterbrink-321.png`、`crater-331.png`、`craterbrink-331.png` | ✅ 存在 |

### 9.4 第一形态战斗验收（2026-11-30）

`tests/appliance_form1.mjs`（server-node + `?test=1`，左右各一发）：

- 待机：`appliance={pic:'television',frame:0,phase:'carry'}`，趴伏姿态背后露绿冰箱边缘；
- 蓄力：`phase='carry'` 持续显示，家电本体贴背后、随人物翻面、无紫卡/无红色替代图/无重影；
- 松手：`showthrows → throws → hidethrows` 连续帧序；
- 脱手：`bullet321` 飞行弹体出现，收招回到 `carry` 背层；
- 左右朝向各一发均 PASS，8 张截图留档 `tests/screenshots/appliance-form1-*`。
- 结论：第一形态普攻美术已在 `642f25f` 达标（四态统一走 `_drawApplianceBack`、Pic 由 TemplateID 查得 `television`），本轮为验证确认，未改动战斗绘制逻辑。
