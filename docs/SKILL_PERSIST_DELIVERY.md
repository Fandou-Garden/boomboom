# 技能点亮后持续拥有（2026-12-03）

## 规则变更

两种技能都改为"点亮后整局持续拥有"：

1. **战斗技能槽**（攻击+2、散射、增幅等 8 格）：点亮后不再按回合扣次数、出手后不再清空；再次点击同一技能取消点亮并退还体力。体力只在点亮时扣一次。
2. **翻牌技能**（飞机、冰冻弹、治疗、隐身等）：抽到后整局拥有，使用时不再扣 `draftInventory`，只扣体力；飞机仍是每回合一次。

对齐原版规则（`docs/RULE_EVIDENCE.md`）：原版每格道具不限次数，只受体力约束。此前项目的"每格每回合3张"上限与卡牌扣减已移除。

## 改动文件（技能相关）

| 文件 | 改动 |
|---|---|
| `dist/js/engine/constants.js` | `SKILL_USES_PER_ROUND` 3→1，仅作"已拥有"标志 |
| `dist/js/engine/match.js` | `skill` 命令改 toggle（点亮/取消+退体力）；`useDraftSkillLocked` 不扣库存 |
| `dist/js/engine/actions.js` | 出手与回合开始不再清空 `selectedSkill`/`selectedBuffs`；飞机不扣库存 |
| `dist/js/net-client.js` | `RemoteMatch.toggleSkill` 同步 toggle 语义与体力退还 |
| `dist/js/main.js` | 技能按钮 UI：去掉"剩 N 张"，改为"已点亮·再点取消"/"已拥有·点击点亮"；翻牌道具改为"· 已拥有 ·" |
| `tests/engine/match.test.mjs` | 更新为持续拥有语义的断言（含取消退体力、翻牌技能重复可用） |
| `tests/browser_controls_audio.cjs` | 开火后技能保持点亮的断言 |
| `tests/skill_scatter_hold.mjs` | 次数断言改为拥有标志 |
| `docs/RULE_EVIDENCE.md` | 差异说明同步 |

## 验证

- `npm run check` exit 0
- `npm test` exit 0（104+2 通过）
- `npm run test:pve:api` exit 0
- `npm run test:skins` exit 0
- 浏览器针对性验证（静态版，boost10）：初始 `[]` → 点亮 `["boost10"]`（uses=1、体力1950）→ 开火后仍 `["boost10"]` → 下一回合再点取消 `[]`（体力退还2000）。

## 已知问题（非本次引入）

- `tests/skill_scatter_hold.mjs` 依赖 scatter 初始解锁，但当前 `STARTING_SKILLS = SKILL_ORDER.slice(4)` 不含 scatter，HEAD 基线即失败（按下无效、uses=0）。本次只同步了断言数值，未修复该测试的前置解锁问题。
- `tests/browser_controls_audio.cjs` 有"待机帧 26 vs 0"断言，与当前 `renderer.js#stand=0` 不符，HEAD 基线即失败；且需先起 8077 服务与设置 `CHROME_PATH`。
- 工作区存在其他会话产生的未提交美术文件改动（电视三形态等），本次未触碰。
