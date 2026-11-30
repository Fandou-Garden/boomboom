# 两把武器资源清单（黑白家电 / 司马砸缸）

扫描时间：2026-11-29。来源仓库：
`/Users/123jiaru/Desktop/project/game/origin_boomboom`（原始源码）
与 `/Users/123jiaru/Desktop/project/game/boom_img`（美术资源）。
本文件只写**已核对**的事实；未确认项单列，禁止按目录名/文件名推断。

## 1. 识别链（配置 → 弹体 → 音效）

| 项 | 极·黑白家电 | 司马砸缸 |
|---|---|---|
| Pic 目录 | `television` | `brick` |
| 模板 ID（VIP / 普通） | `7014` / `7111` | `7010` / `7107` |
| 变体模板 | `70141`–`70144`（television2/3/4/6） | `70101`–`70104`（brick2/3/4/6） |
| 普通弹 Common | `321` | `381` |
| 连射弹 CommonMultiBall | `3211` / `3212` | `3811` / `3812` |
| 大招 Special | `331` | `391` |
| 大招 SpecialII | `881` | `951` |
| 发射音 ShootSound | `110`（大招 `109`） | `116`（大招 `113`） |
| 爆炸音 BombSound | `100`（大招 `099`） | `107`（大招 `105`） |
| 坑洞 Crater | `321` / 大招 `331` | `381` / 大招 `391` |
| 飞行粒子 FlyingPartical | `28`（连射 188/189，大招 111） | `27`（连射 168/169，大招 125） |
| 爆炸粒子 BombPartical | `321` / 大招 `331` | `381` / 大招 `391` |
| 半径 Radii / 大招 | `55` / `65` | `55` / `65` |
| 质量 Mass / Weight / Wind / Drag | `10 / 70 / 240 / 1` | 同左 |
| 旋转 | `IsSpin=false, SpinV=0` | `IsSpin=false, SpinV=90, SpinVA=0.96` |

配置来源：`Tank.Request/TemplateAlllist.xml`（zlib）、`bombconfig.xml`（zlib）、
`BallList.xml`（zlib）；解压后按 `TemplateID` / `ID` 取值。

## 2. 已同步到本项目的文件

### 2.1 美术（`art-source/arm/`，来自 boom_img）

| 武器 | 目录 | 文件 |
|---|---|---|
| 黑白家电 | `television/` | `00.png`、`1/icon.png`、`1/0/game.png`、`1/0/show.png`、`1/1/game.png` |
| 黑白家电变体 | `television2/` `television3/` `television4/` | 同上结构 |
| 司马砸缸 | `brick/` | `00.png`；`1/` `3/` `5/` `7/` `9/` 各含 `icon.png`、`0/game.png`、`0/show.png`、`1/game.png` |
| 司马砸缸变体 | `brick2/` `brick3/` `brick4/` | 同上结构 |

尺寸（实测）：

- `icon.png` 78×78（背包/武器栏图标）
- `show.png` 250×312（展示大图）
- `1/0/game.png` **249 字节，整幅空白**（帧 0 为空）
- `1/1/game.png` 1482×285，**多帧图集**，才是角色持武器可见的那一帧

> 结论：取「游戏内持武器图」必须用 `1/1/game.png`，不能用 `1/0/game.png`。
> 图集网格（每格尺寸/帧数）**尚未确认**，需用原版 `LocalPlayer` 的 arm 帧定义或
> FFDec 导出的帧序列核对，禁止按 1482/285 猜格数。

### 2.2 战斗即时可用副本（`dist/assets/`）

| 文件 | 来源 | 尺寸 |
|---|---|---|
| `weapon-appliance/icon.png` | `arm/television/1/icon.png` | 78×78 |
| `weapon-appliance/show.png` | `arm/television/1/0/show.png` | 250×312 |
| `weapon-appliance/game-alt.png` | `arm/television/1/1/game.png` | 1482×285 |
| `weapon-appliance/game.png` | `arm/television/1/0/game.png` | 空白帧 |
| `weapon-brick/*` | `arm/brick/1/*` | 同上 |
| `weapon-appliance.png` / `weapon-brick.png` | 既有运行时图标 | 78×78 |
| `projectile-appliance.png` / `projectile-brick.png` | 既有运行时弹丸 | 53×39 / 31×38 |

### 2.3 炮弹 / 爆炸 / 坑洞源文件（`art-source/bomb/`）

| 类型 | 文件 |
|---|---|
| 炮弹 SWF | `bullet/bullet321.swf`、`bullet331.swf`、`bullet381.swf`、`bullet391.swf`、`bullet881.swf`、`bullet951.swf` |
| 爆炸 SWF | `blastout/blastout321.swf`、`blastout3211.swf`、`blastout3212.swf`、`blastout331.swf`、`blastout381.swf`、`blastout3811.swf`、`blastout3812.swf`、`blastout391.swf`、`blastout881.swf`、`blastout951.swf` |
| 坑洞 PNG | `crater/321/`、`crater/331/`、`crater/381/`、`crater/391/`（各含 `crater.png`、`craterbrink.png`） |

运行时坑洞图已存在：`dist/assets/crater-{321,331,381,391}.png` 与
`craterbrink-{321,331,381,391}.png`。

### 2.4 音效

| 音效 | 状态 | 文件 |
|---|---|---|
| 家电发射 110 | ✅ | `dist/assets/audio/sound-110-fire-appliance.mp3` |
| 家电爆炸 100 | ✅ | `dist/assets/audio/sound-100-boom-appliance.mp3` |
| 砸缸发射 116 | ✅ | `dist/assets/audio/sound-116-fire-brick.mp3` |
| 砸缸爆炸 107 | ✅ | `dist/assets/audio/sound-107-boom-brick.mp3` |
| 家电大招发射 109 | ✅ 已补 | `sound-109-fire-special-appliance.mp3`（FFDec 从 `audio.swf` 导出 `62_Sound109.mp3`） |
| 家电大招爆炸 099 | ✅ 已补 | `sound-099-boom-special-appliance.mp3`（`89_Sound099.mp3`） |
| 砸缸大招发射 113 | ✅ 已补 | `sound-113-fire-special-brick.mp3`（`58_Sound113.mp3`） |
| 砸缸大招爆炸 105 | ✅ 已补 | `sound-105-boom-special-brick.mp3`（`83_Sound105.mp3`） |

代码侧无需改动：`dist/js/main.js` 的 `specialFireSamples` / `specialBoomSamples`
已把 `stelevision-*` → 109 / 099、`sbrick-*` → 113 / 105，`play()` 在 `pow` 为真时
自动选用；本次只是补齐缺失的采样文件。

## 3. 缺口与阻塞（不猜、不替代）

1. **大招音效 109 / 099 / 113 / 105**：`Resource/sound/` 只有 BGM（050–065、1001+），
   SFX 在 `audio.swf` 的 DefineSound 里；需要 FFDec 导出 + FLV(Nellymoser) 转 MP3。
   本机原先无 `ffmpeg`，也没有 `ffdec`。
2. **连射弹 SWF `bullet3211/3212/3811/3812`**：源仓库不存在这四个文件；
   连射走 `FlyingPartical 188/189/168/169`，属粒子而非独立炮弹，
   不能用 `bullet321` 顶替。
3. **大招弹体 PNG**：`bullet881/951.swf`、`blastout881/951.swf` 已有源文件，
   但尚未导出为运行时 PNG。
4. **brick 的 `1/3/5/7/9` 子目录含义未确认**：可能是形态/品质/朝向变体，
   禁止当成强化等级。当前运行时默认取 `1/`。
5. **图集网格未确认**：`1/1/game.png` 的帧数与每格尺寸需要原版帧定义核对。

## 4. 复现方式

```
python3 scripts/sync_weapon_assets.py
```

脚本只做「存在则跳过」的复制，不删除、不覆盖；输出 copied / missing 两份清单。
