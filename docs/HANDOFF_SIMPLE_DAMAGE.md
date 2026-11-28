# 交接说明：战斗简化任务（两把武器 + 统一固定伤害）

仓库：`/Users/123jiaru/Desktop/project/game/boomboom`（分支 `main`，基线 commit `ee3e21c`）
状态：**代码改动基本完成，核心逻辑已通过测试，尚未提交、尚未推远程。**

---

## 一、需求要点与落地结论

| 需求 | 落地方式 | 位置 |
|---|---|---|
| 只保留「极·黑白家电」「司马砸缸」 | 引擎武器表、房间/背包 UI、初始发放、奖励池、运行时注册、前端素材与音效预载全部收敛为 2 把 | `dist/js/engine/constants.js`（`WEAPON_ORDER`/`WEAPON_DEFS`/`BALL_DEFS`） |
| 普通伤害统一固定 D | **D = 340**，单一伤害入口 | `dist/js/engine/damage.js`（新增） |
| 技能只做明确简单增益 | 增伤牌百分比**相加**（+20% 与 +30% = +50%），攻击牌只管弹数/弹道、无伤害倍率 | `constants.js` 的 `SKILL_DEFS` |
| 大招固定 +50% | `round(D × 1.5) = 510` | `constants.js` 的 `POW_DAMAGE_BONUS = 0.5` |
| 彻底统一伤害入口 | 删除 `sourceDamage`/`sourceCriticalDamage`/暴击 RNG/距离衰减/攻击牌惩罚/机器人低攻击倍率；`physics.js` 只留命中范围判定 `blastHit()` | `dist/js/engine/{damage,physics,actions}.js` |
| 旧存档兼容 | 不删资产，已下线武器实例就地改为「司马砸缸」，金币/材料/其他存档全部保留 | `server-node/migrations/006_two_weapons.sql`（新增） |

**D = 340 的由来**：司马砸缸在基准状态（baseDamage 360、attack 100、目标 baseGuard 80 / defence 40 / grade 10 / lucky 0、距离 0、无增伤无强化）下算出 `raw = 340.318125`，`trunc` 后为 340。

### 关键常量一览

```js
// dist/js/engine/constants.js
export const BASE_HIT_DAMAGE = 340;      // 普通命中固定伤害 D
export const POW_DAMAGE_BONUS = 0.5;      // 大招额外 +50%（加算）
export const DAMAGE_RULE_VERSION = 'SIMPLE_DAMAGE_V1';
export const WEAPON_ORDER = ['brick', 'appliance'];
```

- **服务端镜像**：`server-node/src/config.ts` 的 `config.damage = { ruleVersion, baseHitDamage, powDamageBonus }`，通过 `/api/server/rules` 的 `publicRules()` 对外暴露，与前端同源（`server-node/src/engine-loader.ts` 直接 re-export 引擎常量）。
- **旧浏览器辅助模块**：`dist/js/physics.js` 的 `sourceDamage()` 返回 `cfg.baseHitDamage ?? 340`。
- **AI 估算**：`dist/js/ai.js` 的 `evaluateVolleyForForce` 与引擎同规则计算 `hitDamage`（仅用于 AI 选弹道，不参与结算）。

### 伤害公式（唯一入口）

```js
// dist/js/engine/damage.js
export function sumBoostPercent(boostIds = []) { /* 只累加 kind==='boost' 的 damageBonus */ }
export function resolveHitDamage({ base = BASE_HIT_DAMAGE, boostPercent = 0, pow = false } = {}) {
  const start = Number.isFinite(Number(base)) ? Number(base) : BASE_HIT_DAMAGE;
  const bonus = Number.isFinite(Number(boostPercent)) ? Number(boostPercent) : 0;
  const percent = bonus + (pow ? POW_DAMAGE_BONUS : 0);   // 百分比相加，不做隐藏乘算
  return Math.round(start * (1 + percent));
}
```

命中结算（`dist/js/engine/actions.js`）：

```js
const hit = blastHit(target, ix, iy, radius);
const damage = hit.inRange && target.alive
  ? resolveHitDamage({ boostPercent: p.boostPercent || 0, pow: !!p.pow })
  : 0;
impact.damage = damage;
```

---

## 二、已修改文件清单

**新增**
- `dist/js/engine/damage.js` — 唯一伤害入口
- `server-node/migrations/006_two_weapons.sql` — 旧存档武器迁移（不删资产）

**前端引擎**
- `dist/js/engine/constants.js`、`physics.js`（新增 `blastHit`）、`actions.js`、`match.js`（移除暴击 RNG，默认武器 brick）、`json.js`（`boostPercent` 取代 `damageScale`）

**前端表现**
- `dist/js/main.js`（预载精简、默认武器 brick、音效表只留 brick/appliance）、`renderer.js`（武器图回退、`POW_PROJECTILES` 清空）、`config.js`（`COMBAT.baseHitDamage/powDamageBonus`）、`physics.js`、`ai.js`、`server-mode.js`（房间图标两把）

**服务端**
- `server-node/src/config.ts`（`bot.attackScale = 1`，新增 `config.damage`）、`battle/engine-host.ts`（不再写 `actors[1].attack`，`baseDamage` 仅存档/展示）、`engine-loader.ts`、`original-data.ts`（`HIGH_QUALITY_WEAPONS` 只留两把 + `resolveHighQualityWeapon()` 兼容旧奖励盘）、`services.ts`（初始装备 brick、奖励领取归一）

**测试（已改）**
- `tests/engine/match.test.mjs`、`parity.test.mjs`、`embed.test.mjs`、`tests/physics.test.mjs`
- `tests/server/e2e.test.mjs`、`forge-rules.test.mjs`、`migration.test.mjs`、`browser-e2e.mjs`、`real-play.mjs`、`stability.mjs`、`backup-restore.mjs`、`turn-feedback.mjs`、`tests/browser_controls_audio.cjs`

---

## 三、测试现状（实测）

| 命令 | 状态 |
|---|---|
| `npm run typecheck:server` | ✅ 0 错误 |
| `npm test`（引擎 + 物理，62 项） | ✅ 全绿 |
| `npm run test:server`（7 项） | ✅ 全绿（修掉机器人倍率断言后） |
| `npm run test:server:real`（真实玩家流程 13 项） | ✅ 全绿（修了房间弹层交互） |
| `npm run test:server:backup` | ✅ 全绿 |
| `npm run test:server:stability`（10 局） | 🔄 **待验证**：原 150s 单局硬截止在固定伤害 340 后不再够用（机器人 2000 血需约 6 次有效命中）。已把截止放宽到 360s、发射次数 30→40，并加每发 `enemyHp/phase` 日志。**下一个 AI 需实跑确认 10 局全结算**；若仍超时，说明 AI 求解弹道命中率不足，需要调 `solveShotForWeapon` 或接受更宽的截止 |
| `npm run test:server:browser`（19 项） | ❓ 未跑 |
| `npm run test:browser`（visual/controls/mobile，含手机横屏） | ❓ 未跑 |

数值抽样实测（node 直跑引擎）：普通命中 `damage 340 / hp 1660 / crater '4' / removed 3730`；大招 `damage 510 / hp 1490 / crater '401' / large`。

---

## 四、剩余待办（交接给下一个 AI）

1. **跑完剩余回归**：`npm run test:server:browser`、`npm run test:server:stability`、`npm run test:browser`（visual / controls / mobile，手机横屏完整打一局）。
   - 注意：`tests/browser_controls_audio.cjs` 与 `tests/server/turn-feedback.mjs` 本轮刚把 `fruit` 换成 `brick`（采样号 114/102 → **116/107**），如果还有 `fruit` 残留断言需一并核对。
   - `tests/server/migration.test.mjs` 里保留的 `'fruit'` 是**故意**用来构造旧存档，**不要改**。
2. **验收截图**：两把武器房间、战斗画面、大招/普通弹挖坑差异、铁匠铺、旧存档迁移后房间。
3. **更新文档**：`README-SERVER.md`、`docs/PROGRESS.md`、`docs/AUDIO_MAPPING.md`（音效表已精简为 brick/appliance），记录 D=340、`SIMPLE_DAMAGE_V1`、技能倍率配置位置。
4. **重生成并校验 `SOURCE_MANIFEST.sha256`**。
5. **提交**（推送与否听用户指令；用户此前明确要求过直接强推 `main`）。

### 已知遗留（非本轮引入，供参考）
- `tests/engine/embed.test.mjs` 原来的「脚点上方 20px 首个实心像素」启发式会把「站在低矮洞穴/浮空岛下方的合法悬垂」误判成下陷，已改成精确不变量（`!isSolid(x, y-1)` + 脚下有地形）。
- 房间地图列表收在 `#roomMapPicker` 弹层里（`hidden`），旧脚本直接点 `[data-action="map"]` 会失败——`real-play.mjs` 已改为先点 `[data-action="toggle-map-picker"]`。

---

## 五、给下一个 AI 的执行提示词

> 你接手 `/Users/123jiaru/Desktop/project/game/boomboom`（分支 `main`）的「战斗简化任务」收尾。
> 需求：只保留「极·黑白家电」「司马砸缸」两把武器；所有普通伤害统一固定 **D = 340**；增伤技能百分比**相加**；大招固定 **+50%**（= 510）；机器人与玩家同为 D；删除暴击/距离衰减/复杂伤害公式；旧存档不删资产地迁移到司马砸缸。
> **代码改动已完成**（见 `docs/HANDOFF_SIMPLE_DAMAGE.md`），核心常量在 `dist/js/engine/constants.js`（`BASE_HIT_DAMAGE=340`、`POW_DAMAGE_BONUS=0.5`、`WEAPON_ORDER=['brick','appliance']`），唯一伤害入口在 `dist/js/engine/damage.js`（`resolveHitDamage`），服务端镜像在 `server-node/src/config.ts` 的 `config.damage`。
> 你的任务是：① 跑完剩余回归（`npm run test:server:browser`、`npm run test:server:stability`、`npm run test:browser`，含手机横屏完整一局）并修复失败；② 产出验收截图；③ 更新 `README-SERVER.md` / `docs/PROGRESS.md` / `docs/AUDIO_MAPPING.md`；④ 重生成 `SOURCE_MANIFEST.sha256`；⑤ 提交（推送按用户指令）。
> 约束：不得删除 `Gunny / boom_img` 参考仓库文件；站点版与服务端版共用 `dist/js/engine/`，必须改同一份核心；服务端模式下命中与伤害由服务端决定，前端只渲染、不提交伤害数字。
> 已通过：`npm test` 62/62、`npm run test:server` 7/7、`npm run test:server:real` 13/13、`npm run test:server:backup`、`npm run typecheck:server`。
