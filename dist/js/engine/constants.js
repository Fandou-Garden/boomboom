/**
 * Pure-JS port of server/game/config.go.
 *
 * “SOURCE” values are copied from the pinned Gunny checkout; “PORT” values are
 * coordinate/clock adapters for the browser world; “NEW” values are
 * browser-only features. Keep this file in lockstep with the Go server — it is
 * still the reference implementation.
 */

export const SOURCE_COMMIT = '057c71aab877b42ebf08258aa5c642adc6a039ec';

export const MAP_ID = 1156;
export const MAP_NAME = 'Atlantis';
export const WORLD_WIDTH = 1843;
export const WORLD_HEIGHT = 1020;
export const SOURCE_WIDTH = 1843;
export const BACKGROUND_TILE_WIDTH = 1447;
export const GROUND_BOTTOM = 1000;
export const SPAWN_PROBE_Y = 200;
export const PIXELS_PER_METRE = 20;

export const BEDROCK_Y = 1015;

export const PHYSICS_DT = 0.04;
export const FORCE_MAX = 2000.0;

export const MAP_GRAVITY = 10.0;
export const MAP_DRAG_INDEX = 2.0;

export const BALL_MASS = 10.0;
export const GRAVITY_FACTOR = 70.0;
export const WIND_FACTOR = 240.0;
export const AIR_RESIST_FACTOR = 1.0;
export const BLAST_RADIUS = 55.0;

export const TARGET_HIT_RADIUS = 36.0;

// ---------------------------------------------------------------------------
// 统一伤害规则 SIMPLE_DAMAGE_V1（2026-11-29 用户授权简化）
//
// 旧的 BASE_DAMAGE / ATTACK / BASE_GUARD / DEFENCE / GRADE / LUCKY /
// DAMAGE_PLUS / SHOOT_MINUS / CRITICAL_* 只是原版 MakeDamage /
// MakeCriticalDamage 的输入，现已**退出运行链路**：普通命中不再看攻击、
// 防御、护甲、幸运、暴击、距离衰减或命中部位。它们保留在这里仅作存档与
// 文档对照，运行时不得再用于计算伤害。
// ---------------------------------------------------------------------------
export const BASE_DAMAGE = 360.0;
export const ATTACK = 100.0;
export const BASE_GUARD = 80.0;
export const DEFENCE = 40.0;
export const GRADE = 10.0;
export const LUCKY = 0.0;
export const DAMAGE_PLUS = 1.0;
export const SHOOT_MINUS = 1.0;

export const CRITICAL_LUCKY = 180.0;
export const CRITICAL_REDUCE = 0.0;

/**
 * BASE_HIT_DAMAGE（D）= 340 —— 单个有效命中的**统一固定伤害**。
 *
 * 取值方法：先用「司马砸缸（brick）」在**明确基准状态**下算一次原版
 * MakeDamage——基础伤害 360、攻击 100、目标护甲 80 / 防御 40 / 等级 10、
 * 幸运 0、距离 0（直接命中）、无增伤技能、无强化：
 *   dr1 = 0.95×(80−3×10)/(500+80−3×10) = 0.086363636…
 *   dr2 = 0.95×(40−0)/(600+40−0)      = 0.059375
 *   raw = 360×(1+100×0.001)×(1−(dr1+dr2−dr1×dr2)) = 340.318125
 *   D    = trunc(340.318125) = 340
 * 之后运行时直接读这个固定值，不再调用上面的公式。
 *
 * 适用范围：玩家两把武器的普通弹、机器人普通弹、增伤技能后的命中、
 * 以及作为大招倍率的基数。大招固定额外 +50%（见 POW_DAMAGE_BONUS）。
 */
export const BASE_HIT_DAMAGE = 340;

/** 大招（必杀）固定增伤 50%：无其他增伤技能时命中造成 round(D × 1.5)。 */
export const POW_DAMAGE_BONUS = 0.5;

/** 伤害规则版本号，写进快照与存档，便于后续核对规则是否变更。 */
export const DAMAGE_RULE_VERSION = 'SIMPLE_DAMAGE_V1';

export const PLAYER_MAX_HP = 2000;
export const ENEMY_MAX_HP = 2000;

export const HEAL_AMOUNT = 1000;
export const HEALS_PER_ROUND = 1;
export const ENERGY_MAX = 100.0;
export const ENERGY_PER_VOLLEY = 12.0;
export const ENERGY_PER_HIT = 20.0;
export const ENERGY_PER_HEAL = 8.0;
// Stamina is a real resource: skills cost stamina, and each new turn restores
// a slice of it. It never regenerates while idling (that would make the cost
// meaningless within a single turn).
export const STAMINA_MAX = 2000.0;
export const STAMINA_MOVE_COST = 60.0;
export const STAMINA_IDLE_REGEN = 0.0;
// Kept for API compatibility only. Turns reset to STAMINA_MAX instead of
// accumulating, so this value is no longer added anywhere.
export const STAMINA_TURN_RESTORE = 0.0;
// Every skill slot holds this many cards per turn; each press spends one.
export const SKILL_USES_PER_ROUND = 3;
// POW no longer uses a global multiplier/radius/crater: SOURCE BallList.xml
// gives every ball its own Power/Radii/Crater/Amount, and POW fires the
// weapon's Special ball (see BALL_DEFS).

export const ANGLE_MIN = 15.0;
export const ANGLE_MAX = 65.0;
export const START_ANGLE = 45.0;

export const MOVE_SPEED = 90.0;
export const MOVE_STEP_X = 3;
export const MOVE_STEP_Y = 7;

export const CHARGE_RATE = 600.0;
export const MIN_FIRE_FORCE = 20.0;
export const MIN_CHARGE_SECONDS = 0.08;

export const RESOLVE_DELAY = 2.0;
export const HEAL_DELAY = 0.9;
export const ENEMY_MOVE_SECONDS = 0.72;
export const ENEMY_MOVE_SPEED = 64.8;
export const ENEMY_THINK_SECONDS = 0.9;
export const ENEMY_AIM_SECONDS = 0.48;
// 出手时间：原版战斗约 15 秒；本项目按用户要求放宽到 60 秒。
export const COUNTDOWN_SECONDS = 60.0;
export const MAX_FLIGHT_SECONDS = 14.0;

export const FIXED_WIND = true;

export const WEAPON_GRIP_X = 19.0;
export const WEAPON_GRIP_Y = -31.0;
export const WEAPON_BARREL_LENGTH = 86.0;
export const ACTOR_WIDTH = 112.0;
export const ACTOR_HEIGHT = 92.0;
export const FALL_GRAVITY = 950.0;
export const FALL_MAX_SPEED = 1100.0;
export const DAMAGE_FLOAT_SECONDS = 1.15;

export const SPAWN_X = [240, 1640];

export const DEFAULT_PLAYER_WEAPON = 'brick';
export const DEFAULT_ENEMY_WEAPON = 'brick';

// 2026-11-29 用户决定：运行时只保留两把武器 —— 极·黑白家电 与 司马砸缸。
// 其余武器的模板、弹道、素材与音效全部退出注册表，不再加载。
export const WEAPON_ORDER = [
  'brick', 'appliance',
];

// SOURCE: GameAdmin/Backup/XMLReader/XMLImport/BallList.xml.
// radii = 爆炸半径(px)，crater = 坑洞美术 id，amount = 每轮弹数，
// actionType = 持武/开火姿态(0 投掷 / 1 举枪)。
// 原版 BallList 的 Power（伤害倍率）已从配置中剥离：伤害改为统一固定值，
// 大招固定 +50%（POW_DAMAGE_BONUS），避免在 1.5 倍之外重复增伤。
// 只保留两把武器用到的 4 条弹丸行。
export const BALL_DEFS = {
  381: { id: '381', radii: 55, crater: '4', amount: 1, actionType: 0 },
  391: { id: '391', radii: 65, crater: '401', amount: 1, actionType: 0 },
  321: { id: '321', radii: 55, crater: '321', amount: 1, actionType: 0 },
  331: { id: '331', radii: 65, crater: '331', amount: 1, actionType: 0 },
};

export function ballFor(id) {
  const key = String(id);
  return BALL_DEFS[key] || { id: key, radii: BLAST_RADIUS, crater: '50', amount: 1, actionType: 1 };
}

export const WEAPON_DEFS = {
  brick: {
    id: 'brick', label: '司马砸缸', trait: '广角 · 巨坑压制', source: 'Template 7010/7107 · Pic brick · Ball 381/391',
    pic: 'brick', ballId: '381', specialBallId: '391', projectile: 'brick',
    angleMin: 20, angleMax: 65, startAngle: 42, craterArt: '4',
    weaponSprite: 'weapon-brick',
  },
  appliance: {
    id: 'appliance', label: '极·黑白家电', trait: '高角 · 四维均衡', source: 'Template 7014 · Pic television · Ball 321/331 · Crater 321/331',
    pic: 'television', ballId: '321', specialBallId: '331', projectile: 'appliance',
    angleMin: 50, angleMax: 70, startAngle: 60, craterArt: '321',
    weaponSprite: 'weapon-appliance',
  },
};

// SOURCE: PrepareShootAction.doPrepareToShootAction() — ball.actionType 0 uses
// GameCharacter.SHOWTHROWS (throw), 1 uses SHOWGUN (aim the gun). POW uses the
// Special ball's own action type.
//
// holdStyle 决定战斗中武器挂在人物的哪个位置：
//   'throw' —— ActionType 0。武器挂在人物后肩上方（GameCharacter.weaponX/Y），
//              准备时播 SHOWTHROWS(28,29,30)，出手时播 THROWS(31..35)。
//   'gun'   —— ActionType 1。武器举在人物身前并随准星旋转，沿用原版 SHOWGUN。
for (const id of Object.keys(WEAPON_DEFS)) {
  const w = WEAPON_DEFS[id];
  w.actionType = ballFor(w.ballId).actionType;
  w.specialActionType = ballFor(w.specialBallId).actionType;
  w.holdStyle = w.actionType === 0 ? 'throw' : 'gun';
}

export function weaponFor(id) {
  return WEAPON_DEFS[id] || WEAPON_DEFS[DEFAULT_PLAYER_WEAPON];
}

export const SKILL_ORDER = [
  'extra2', 'scatter', 'extra1',
  'boost50', 'boost40', 'boost30', 'boost20', 'boost10',
];

// SIMPLE_DAMAGE_V1：攻击牌（extra1/extra2/scatter）**只决定弹数与弹道**，
// 不再带任何伤害倍率；增伤牌（boost*）只带一个明确的百分比倍率，
// 同一回合多个增伤牌按百分比相加。
export const SKILL_DEFS = {
  extra2: {
    id: 'extra2', label: '攻击 +2', kind: 'attack', badge: '+2',
    offsets: [0, 0, 0], forceScales: [1.0, 1.0, 1.0],
    sequential: true, craterArt: '401', source: true,
    staminaCost: 500,
  },
  scatter: {
    id: 'scatter', label: '三向散射', kind: 'attack', badge: '×3',
    offsets: [0, -5, 5], forceScales: [1.0, 0.9, 1.1],
    sequential: false, craterArt: '401', source: true,
    staminaCost: 450,
  },
  extra1: {
    id: 'extra1', label: '攻击 +1', kind: 'attack', badge: '+1',
    offsets: [0, 0], forceScales: [1.0, 1.0],
    sequential: true, craterArt: '401', source: true,
    staminaCost: 400,
  },
  boost50: { id: 'boost50', label: '伤害增幅 50%', kind: 'boost', badge: '50', damageBonus: 0.50, craterArt: '', source: false, staminaCost: 400 },
  boost40: { id: 'boost40', label: '伤害增幅 40%', kind: 'boost', badge: '40', damageBonus: 0.40, craterArt: '', source: false, staminaCost: 350 },
  boost30: { id: 'boost30', label: '伤害增幅 30%', kind: 'boost', badge: '30', damageBonus: 0.30, craterArt: '', source: false, staminaCost: 300 },
  boost20: { id: 'boost20', label: '伤害增幅 20%', kind: 'boost', badge: '20', damageBonus: 0.20, craterArt: '', source: false, staminaCost: 250 },
  boost10: { id: 'boost10', label: '伤害增幅 10%', kind: 'boost', badge: '10', damageBonus: 0.10, craterArt: '', source: false, staminaCost: 200 },
};

export function clamp(v, lo, hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

export function degToRad(d) {
  return (d * Math.PI) / 180;
}
