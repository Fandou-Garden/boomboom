# 22/33 角色皮肤接入交付（2026-12-03）

> 下文保留初版接入与测量记录。当前 v5 角色美术、独立投掷动作及重建方式见 [美术更新](ART_POLISH.md)。

## 改动文件

| 文件 | 改动 |
|---|---|
| `scripts/build_2233_character_assets.py` | 同尺度无道具身体、脚底对齐、蓝色中间调调整，所有可达帧在构建时校验非空 |
| `art-source/2233-generated/output/character-{22,33}-sheet.png` + `manifest.json` | 重建产物（1482×285，16 个可达帧全部有像素） |
| `dist/assets/skins/` | 6 个运行时资源：两张图集、两张头像、两张房间全身像 |
| `dist/js/skins.js` | 新增：default/22/33 的 ID 与资源表、normalizeSkinId 回退 |
| `dist/js/battle-assets.js` | `loadBattleImages(weaponId, generation, skinId)`；playerSheet 用皮肤图且失败回退默认；enemySheet 始终独立用默认图 |
| `dist/js/main.js` | 战斗头像与结算读取本局加载成功的皮肤，载入中途转场时沿用本局外观 |
| `dist/js/renderer.js` | 22/33 身体与背负武器分层，待机静止，准备和投掷按阶段倾转 |
| `dist/js/server-mode.js` | 房主位皮肤选择按钮（默认/22/33）；`boomboom.skin.v1` 本地偏好；renderRoom 立即刷新房主位；startBattleRun 开战瞬间读皮肤；PvE 转场沿用本局冻结值 |
| `dist/styles-room.css` | 皮肤按钮样式 |
| `tests/skins_loading.mjs` | 静态站专项：四组组合、首屏零战斗资源、28/29 像素、失败回退、连续 5 次无累积 |
| `tests/skins_node.mjs` | Node 版专项：房间入口点选、手机横屏截图、蓄力起始帧证据 |

## 实际运行入口与使用

1. 房间 → 房主头像上方的「默认 / 22 / 33」按钮点选，房主位立即换人。
2. 选武器（司马砸缸 / 黑白家电任一形态）、选地图 → 开始战斗。
3. 战斗中用现有角度/蓄力/发射操作；回房后可换角色再开一局。
4. 站点版与 Node 版共用房间选皮肤入口。PvE 首领拥有独立外观。

## 本轮参考

- 33 的白色发顶、蓝色下半刘海和发梢以这三张图为准。 [精选美图首图](https://i0.hdslb.com/bfs/article/b7999d547693294303a0086de8475adb6ddd8dc0.jpg@530w_1044h.webp) [表情包正文配图](https://i1.hdslb.com/bfs/article/5063e752066d74f4275503156cb27b19fb2647e0.jpg@1192w.avif) [Q 版专栏的二胡 33](https://i1.hdslb.com/bfs/article/5138531de0de33a0dad4b837addb6260d009d823.jpg@1192w.avif)
- 登录壁纸可对照两个人的发型和深浅层次。 [B站登录壁纸&2233美图](https://www.bilibili.com/opus/432691807319064794)
- Q 版与表情图可对照小尺寸下脸部、发饰和头身轮廓的辨识度。 [精选美图](https://www.bilibili.com/opus/353486597423133974) [表情包4](https://www.bilibili.com/opus/373590544766637526) [Q 版图](https://www.bilibili.com/opus/291271801409823991) [手机壁纸](https://www.bilibili.com/opus/225968120755121919)

动态中的插画用于对照，运行时贴图来自仓库现有底稿。

## WorkBuddy v2 验收记录

| 命令 | 结果 |
|---|---|
| `npm run check` | exit 0 |
| `npm test` | exit 0 |
| `npm run test:pve:api` | exit 0 |
| `node tests/skins_loading.mjs` | 全部通过；冷启动房间首屏 122 请求 / 4,321,108 B；四组组合 89–184 请求；28/29 像素断言通过；失败回退通过；连续 5 次开房请求 190/184/190/184/190（无累积） |
| `node tests/skins_node.mjs` | 通过；临时端口 + 临时 SQLite；蓄力起始帧实测为 28；截图 6 张 |

截图：`tests/screenshots/skins/{room,battle,charge-start}-{22,33}.png`（手机横屏 844×390）。
证据：蓄力 1% 时 `poses[0].frame === 28`，截图中人物可见、武器在身侧。

## 请求量说明

冷启动到房间首屏 122 请求 / 4,321,108 B（Chrome `requestfinished` 响应头 `content-length` 汇总，含缓存条件：同一浏览器实例内顺序测量）。开战按当前皮肤与武器只加载对应图集，未加载另一角色图集。连续 5 次开房请求数交替但无逐局累积。静态文件大小不是实测流量。

## 已知限制

- 行走和受击各复用一张姿势。现有模型仍需专用的蓄力、回身和放手动作帧才能提升动作表现。
- Boss 真实动作帧缺失（王城 PvE 既有缺口，见 `dist/js/engine/pve.js#PVE_MISSING_ASSETS`），与本次皮肤无关。
- 未覆盖项：未逐一验证全部 8 种武器形态（只测两种目标武器的普通形态）；未做多分辨率横屏（只测 844×390）。
