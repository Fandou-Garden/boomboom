# 王城免坑与翻牌效果对齐（2026-12-03 续）

## 用户反馈与核对结果

用户指出「副本是全免坑效果的」，并要翻牌效果参考源码优化。

### 免坑：修复前确实不对
只读探针（真实 1073/1076 碰撞图 + 真实 fireLocked 命中）：
- 修复前：1073 开一炮 `solidCount 581757→580403`，`removed=354`，`craters=2` —— 王城在挖坑。
- 修复后：两关 `solidCount` 不变、`removed=0`、`craters=0`、`impact.noHole=true` —— 整场免坑。

改动：`dist/js/engine/actions.js` 命中结算处，王城（`dungeonId === 'gulu-kingdom'`）双方炮弹只结算伤害不 carve；简单副本（琥珀蚁巢/齿轮王城）仍保留各自挖坑玩法，不动其既有测试。

依据：提示词第 65 行指出 Gunny 的 `dead` Tile 默认不可挖，BoomBoom 此前把掩码放进可变地形属于玩法差异。本轮按用户要求把王城 dead 层视为不可挖实体地形。

测试：`tests/engine/pve-simple.test.mjs` 新增「啵咕王城整场免坑：实弹命中不改地形位图」，两关都用真实蓄力+实弹验证。

### 翻牌：参考源码的风格对齐
源码核对（`Gunny/.../LuckyCard.as` + `gameOver.xml`）：翻中牌依次播 `cardMc` 5 帧翻转、`lightFrame` 35 帧光效、`starMc` 14 帧星光。

改动：`dist/styles.css` 给 `.result-card.is-picked .card-inner::after` 加 CSS 渐变实现的「光带扫过 + 星点闪现」动画（900ms，与 5 帧翻牌衔接），不新增图片请求；`prefers-reduced-motion` 下关闭。

未改动的翻牌规则（明确记录，避免误称源码等价）：牌数 9 / 3 列 / 5 秒 / 胜 3 选、败 2 选是本项目单机规则；源码小牌为 9/3/5s/最多选 1、大牌 21/7/15s/2 选，且失败不发牌。两端（静态与 Node）继续沿用现有九宫格与服务端事务防重。

## 验证

- `npm run check`、`npm test`（107+2 全过）、`npm run test:pve:api`、`npm run test:pve:browser`、`npm run test:skins` 全 exit 0。
- 免坑探针：barlow/king 两关地形像素不变、坑洞数 0、noHole 标志为 true。
- `git diff --check` 通过。

## 范围说明

本轮只把「免坑」限定在啵咕王城；如果你要的是所有副本（含琥珀蚁巢/齿轮王城）都免坑，需再改一处条件并更新那两个副本的既有测试。
