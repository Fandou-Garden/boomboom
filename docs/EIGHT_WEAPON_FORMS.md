# 八种原版武器形态 —— 映射与资源证据

> 核对日期：2026-11-29 · 分支 `feat/eight-original-weapon-forms`
> 原始配置：`origin_boomboom/Gunny/.../Tank.Request/TemplateAlllist.xml`（zlib 压缩，解压后读取）、
> `GameAdmin/Backup/XMLReader/XMLImport/bombconfig.xml`、同目录 `BallList.xml`
> 原始美术归档：`inetpub/wwwroot/Resource/image`（下称 `IMAGE_ROOT`）
> 原始客户端源码（只读参考）：`Source Flash/src/ddt/**`、服务端 `Game.Logic/**`

本文替代旧文档里「9 张极武器候选卡」的推测式映射。**运行时只有八把武器**：
两个家族（极·黑白家电 / 极·司马砸缸）各四个 `RefineryLevel` 形态，四个形态是**四把独立武器**，
不再有升级流程，房间直接选。

## 1. 数据链路

```
TemplateAlllist.xml  TemplateID + Pic + RefineryLevel
        │
        ▼
bombconfig.xml       Common / CommonAddWound / CommonMultiBall / Special / SpecialII
        │
        ▼
BallList.xml         Radii + Crater + Amount + ActionType + FlyingPartical
                     ShootSound / BombSound
        │
        ▼
bomb/blastout/blastout<ID>.swf     符号 bullet<ID>（飞行弹体）、shootMovie<ID>（出手）
bomb/bullet/bullet<BombPartical>.swf 符号 blastOutMovie<BombPartical>（命中爆炸，51 帧）
bomb/crater/<Crater>/{crater,craterBrink}.png（挖坑）
arm/<Pic>/1/{icon.png, 0|1/game.png, 0/show.png}（图标 / 手持 / 展示）
```

每一步都是**读配置得到**，不是手写推测；需要复核时重跑：

```bash
BOOM_IMG_ROOT=/path/to/boom_img/inetpub/wwwroot/Resource/image \
FFDEC_JAR=/path/to/ffdec.jar \
python3 scripts/extract_weapon_assets.py            # 重新导出并写 manifest + ball-assets.js
```

## 2. 八形态映射表

| 稳定 key | TemplateID | Pic | Common | AddWound | MultiBall | Special | SpecialII | Radii(普/大) | Crater(普/大) | 角度 | 开火动作 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `stelevision-1` | 7023 | `Stelevision` | 321 | 3212 | 3211 | 331 | 881 | 55 / 65 | 321 / 331 | 50–70（初 60） | 投掷 |
| `stelevision-2` | 70231 | `Stelevision2` | 322 | 3222 | 3221 | 332 | 882 | 55 / 65 | 321 / 331 | 50–70（初 60） | 投掷 |
| `stelevision-3` | 70232 | `Stelevision3` | 323 | 3232 | 3231 | 333 | 883 | 55 / 65 | 321 / 331 | 50–70（初 60） | 投掷 |
| `stelevision-4` | 70233 | `Stelevision4` | 324 | 3242 | 3241 | 334 | 884 | 55 / 65 | 321 / 331 | 50–70（初 60） | 投掷 |
| `sbrick-1` | 7019 | `Sbrick` | 381 | 3812 | 3811 | 391 | 951 | 55 / 65 | 381 / 391 | 20–65（初 42） | 投掷 |
| `sbrick-2` | 70191 | `Sbrick2` | 382 | 3822 | 3821 | 392 | 952 | 55 / 65 | 381 / 391 | 20–65（初 42） | 投掷 |
| `sbrick-3` | 70192 | `Sbrick3` | 383 | 3832 | 3831 | 393 | 953 | 55 / 65 | 381 / 391 | 20–65（初 42） | 投掷 |
| `sbrick-4` | 70193 | `Sbrick4` | 384 | 3842 | 3841 | 394 | 954 | 55 / 65 | 381 / 391 | 20–65（初 42） | 投掷 |

* **Pic 大小写是原版真实文件名**，`Stelevision` 不能被写成 `television`，
  `Sbrick` 不能被写成 `brick`（`television*` / `brick*` 是低品质家族，本轮**禁止使用**）。
* **大招用 Special，SpecialII 只记录、不接 R 键**。原版 `Player.cs` 里
  `m_spBallId = ball.Special`，SpecialII 是另一条未启用的分支。
* 四个形态的 `Common` 弹不同（321/322/323/324、381/382/383/384），但 `Crater` 同家族相同
  （321/331、381/391）——炮弹图不同、坑洞图相同，这一点在 `BALL_DEFS` 里逐条体现。

## 3. 16 条炮弹映射（BallList.xml）

| Ball | FlyingPartical | Radii | Crater | Amount | ActionType | ShootSound | BombSound | BombPartical |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 321 | 28 | 55 | 321 | 1 | 0 | 110 | 100 | 321 |
| 322 | 48 | 55 | 321 | 1 | 0 | 110 | 100 | 321 |
| 323 | 72 | 55 | 321 | 1 | 0 | 110 | 100 | 321 |
| 324 | 73 | 55 | 321 | 1 | 0 | 110 | 100 | 321 |
| 331 | 29 | 65 | 331 | 1 | 0 | 109 | 099 | 331 |
| 332 | 49 | 65 | 331 | 1 | 0 | 109 | 099 | 331 |
| 333 | 74 | 65 | 331 | 1 | 0 | 109 | 099 | 331 |
| 334 | 75 | 65 | 331 | 1 | 0 | 109 | 099 | 331 |
| 381 | 27 | 55 | 381 | 1 | 0 | 116 | 107 | 381 |
| 382 | 27 | 55 | 381 | 1 | 0 | 116 | 107 | 381 |
| 383 | 56 | 55 | 381 | 1 | 0 | 116 | 107 | 381 |
| 384 | 57 | 55 | 381 | 1 | 0 | 116 | 107 | 381 |
| 391 | 26 | 65 | 391 | 1 | 0 | 113 | 105 | 391 |
| 392 | 53 | 65 | 391 | 1 | 0 | 113 | 105 | 391 |
| 393 | 58 | 65 | 391 | 1 | 0 | 113 | 105 | 391 |
| 394 | 59 | 65 | 391 | 1 | 0 | 113 | 105 | 391 |

注意三点：

1. **`FlyingPartical` 是 `Resource/partical/shape.swf` 里的符号编号，不是文件名**。
   运行时的飞行弹体来自 `bomb/blastout/blastout<ID>.swf` 的 `bullet<ID>` 位图，
   `FlyingPartical` 只作为「原版哪个粒子」的可追溯记录保留在 `BALL_DEFS` 里。
2. `BombSound` 的 `099` 是**带前导零的三位 ID**，采样文件名 `sound-099-*.mp3` 必须一起带零，
   否则会匹配到 `99`。这一点在 `sampleMap` 与 `tests/assets_case.test.mjs` 里都做了约束。
3. 大招不是「同弹加伤」：它换的是**另一颗 Ball**（Special），所以弹体图、爆炸组、坑洞、音效
   全部换成该 Special 弹自己的资源；伤害只是随之变成固定 1.5 倍。

## 4. SWF 符号 ↔ 浏览器资源

| 用途 | 原始 SWF | 符号 | 导出到 | 帧数 / 帧率 |
| --- | --- | --- | --- | --- |
| 飞行弹体 321/331/381/391…（16 个） | `bomb/blastout/blastout<ID>.swf`（部分文件是 `blastOut<ID>.swf`，见 §5） | `bullet<ID>` | `assets/balls/bullet-<ID>.png` | 1 帧 |
| 出手贴图 | 同上 | `shootMovie<ID>` | `assets/balls/shoot-<ID>.png` | 1 帧 |
| 出手火花 | 同上 | `fla.dianqikaipao_6` / `fla.banzhuankaipao_6` | `assets/balls/shoot-<ID>/000..050.png` | 51 帧 / 25fps |
| 命中爆炸 321 | `bomb/bullet/bullet321.swf` | `blastOutMovie321` | `art-source/ball-animation-frames/boom-321/` | 51 帧 / 24fps |
| 命中爆炸 331 | `bomb/bullet/bullet331.swf` | `blastOutMovie331` | `art-source/ball-animation-frames/boom-331/` | 51 帧 / 24fps |
| 命中爆炸 381 | `bomb/bullet/bullet381.swf` | `blastOutMovie381` | `art-source/ball-animation-frames/boom-381/` | 51 帧 / 24fps |
| 命中爆炸 391 | `bomb/bullet/bullet391.swf` | `blastOutMovie391` | `art-source/ball-animation-frames/boom-391/` | 51 帧 / 24fps |
| 挖坑 | `bomb/crater/<Crater>/crater.png` + `craterBrink.png` | —（位图） | `assets/crater-<ID>.png` + `assets/craterbrink-<ID>.png` | 1 帧 |
| 房间图标 | `arm/<Pic>/1/icon.png` | —（位图） | `assets/weapon-<key>.png` | 78×78 |
| 角色手持 | `arm/<Pic>/1/{0,1}/game.png` | —（13×3 图集） | `assets/arm/<key>-hold-{0,1}.png` | 1482×285 |
| 展示图 | `arm/<Pic>/1/0/show.png` | —（位图） | `assets/arm/<key>-show.png` | 250×312 |

导出用 FFDec（`java -jar ffdec.jar -export sprite|frame …`），**保存全部帧**，
不是只截第一帧；帧率从 SWF 头 RECT/帧率字段读出（`<H` / 256）。

`assets/balls/manifest.json` 是机器可读的对照表，包含每个 Ball 的
`swf / fps / symbol / frames / file|dir`，以及 `sourceShape`/`sourceBrink`
的**原始大小写路径**。

`scripts/build_battle_atlases.py` 读取 `sourceFrames` 下的原帧，为运行时生成 `dist/assets/balls/atlases/` 下的无损图集和 `effect-atlases.js`。

## 5. macOS 大小写陷阱（真实差异，不是假设）

同一批文件在原版归档里大小写并不统一：

| 文件 | 实际大小写 |
| --- | --- |
| 321 家族的出手 SWF | `bomb/blastout/blastout321.swf`（小写 `o`） |
| 381 家族的出手 SWF | `bomb/blastout/blastOut381.swf`（大写 `O`） |
| 381 的坑洞边缘 | `bomb/crater/381/craterBrink.png`（大写 `B`） |
| 321/331 的坑洞边缘 | `bomb/crater/321/craterbrink.png`（全小写） |

处理规则（`scripts/extract_weapon_assets.py`）：

1. 先扫描目录建**真实文件名索引**（`relpath → 实际名字`）；
2. 查找时按「数字 ID + 忽略大小写」匹配，**绝不猜路径**；
3. 产出文件名统一小写（`bullet-321.png`、`boom-381/`、`craterbrink-381.png`）；
4. manifest 保留原始路径与原始大小写，便于回溯；
5. 找不到就写进 `manifest.missing`，**不静默跳过、不用别的资源顶替**。

`tests/assets_case.test.mjs` 会逐段比对磁盘目录项，确保引用的每个资源在
**区分大小写的文件系统上也能命中**；同时断言产出文件名全小写、manifest 里
`Stelevision` / `Sbrick` 没有被改写成 `television` / `brick`。

## 6. 角色手持：`1/0` 是空壳

这两个家族的 `arm/<Pic>/1/0/game.png` 是**全透明空图集**（1482×285，PNG 仅 249 字节），
真正的持武像素只在 `1/1/game.png`。因此渲染器取 `arms[1] || arms[0]`：

* 图集是 13 列 × 3 行、格 114×95，与角色身体图集**逐格对齐**；
* 绘制时用与身体完全相同的变换与**同一帧号**，只按朝向做 `scale(direction)` 镜像，
  所以两套朝向共用一份数据，不会出现「身体朝左、武器朝右」；
* `icon.png`（78×78）只用于房间卡片与 HUD，**绝不当作飞行炮弹**。

## 7. 运行时设计

| 事项 | 落地位置 |
| --- | --- |
| 唯一武器目录（前端 + 服务端共用一份） | `dist/js/engine/constants.js` 的 `WEAPON_DEFS` / `WEAPON_ORDER` / `BALL_DEFS`；Go 侧 `server/game/config.go` 同源同值 |
| 房间只暴露 8 项 | `server-node/src/services.ts` 的 `weaponRows()` 按 `WEAPON_ORDER` 过滤排序 |
| 稳定 `weaponKey` | `stelevision-1..4` / `sbrick-1..4`，存档只存这个 key |
| 开局冻结 | `Match.Command({type:'select_weapon'})` 在 `Stats.PlayerShots > 0` 后拒绝 |
| 服务端决定 Common / Special | 客户端只能发 `pow: true`，**不能提交 Ball ID**；Ball 由服务端按 `weapon + pow` 选 |
| 刷新保留 | 武器实例落在 `weapon_instances` + 房间 `equipped`，刷新后从 `/api/server/room` 读回 |
| 旧存档回退 | 已装备项不在 8 项目录内 → 清零并装备 `sbrick-1`；旧实例保留在库但不进运行时目录 |
| 旧武器键 | `select_weapon` 直接拒绝（`unknown weapon`）；装备接口返回 `400 weapon-retired` |

## 8. 伤害模型（SIMPLE_DAMAGE_V1）

* 普通弹：每次有效命中固定 **340**；
* 大招：换 Special 弹后固定 **510**（= round(340 × 1.5)）；
* 固定伤害只从服务端**单一函数**进入（`dist/js/engine/damage.js#resolveHitDamage`、
  Go `server/game/actions.go` 的 `resolveImpactLocked`），不看强化等级、品质、攻防、距离、暴击；
* 一颗炮弹只走一次命中结算（`p.resolved` 守卫），所以「直接碰撞 + 爆炸」不会重复扣血；
* 机器人走同一个入口，没有机器人专属倍率。

## 9. 验证

```bash
cd server && go test ./game/                     # 8 形态目录 / 固定伤害 / Special 弹 / 嵌入地形
npm run typecheck:server                         # 服务端 TS
npm run test:engine                              # 引擎 + 资源大小写（含 assets_case）
node --test tests/server/e2e.test.mjs            # 服务端 e2e
node --test tests/server/migration.test.mjs      # 迁移 007
node --test tests/server/forge-rules.test.mjs    # 铁匠铺 / 下线武器
GAME_URL="http://127.0.0.1:8100/?test=1" node tests/eight_weapons.cjs    # 八武器 × 普通/大招
GAME_URL="http://127.0.0.1:8100/?test=1" sh scripts/node.sh tests/tv_smoke.cjs
GAME_URL="http://127.0.0.1:8077/?test=1" sh scripts/node.sh tests/browser_acceptance.cjs
sh scripts/node.sh tests/browser_static.cjs      # 离线站点版（纯 JS 引擎）
```

`tests/eight_weapons.cjs` 逐把武器断言：冻结的 weaponKey、普通弹坑洞（321/381）、
大招坑洞（331/391）、伤害 340 / 510、播放对应 `blastOutMovie` 爆炸、无未捕获 JS 错误、无 404，
并把 16+ 张截图写到 `dist/screenshots/eight-weapons/`。

## 10. 缺失资源

**MISSING = 0**（`manifest.missing = []`，由 `tests/assets_case.test.mjs` 持续守卫）。
本次没有用武器图标、通用圆球、同图改色或其它武器资源顶替任何一项。
