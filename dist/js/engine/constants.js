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
// SOURCE: Living.as `public var maxEnergy:int = 240` + Player.PrepareNewTurn()
// `m_energy = (int)Agility / 30 + 240`. 体力每回合开局直接补满到 240（不受敏捷
// 加成影响时），只被道具消耗；原版走位不扣体力 —— ReduceEnergy() 在 C# 服务端
// 没有任何调用点，扣费只发生在 GameLocalPlayer.__useItem 的
// `localPlayer.energy -= Property4`。这里同样把走位消耗归零。
export const STAMINA_MAX = 240.0;
export const STAMINA_MOVE_COST = 0.0;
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

export const DEFAULT_PLAYER_WEAPON = 'sbrick-1';
export const DEFAULT_ENEMY_WEAPON = 'sbrick-1';

// 2026-11-29 八武器形态纠正：运行时只保留「极·黑白家电」「极·司马砸缸」
// 两个家族的四个 RefineryLevel 形态，当作八个独立可选武器。
// 其余武器模板、弹道、素材与音效全部退出注册表，不再加载。
//
// weaponKey 规范：`<family>-<form>`，family ∈ {stelevision, sbrick}，form ∈ 1..4。
//   stelevision-1..4 → 极·黑白家电（普通形态 / 形态Ⅱ / 形态Ⅲ / 形态Ⅳ）
//   sbrick-1..4       → 极·司马砸缸（普通形态 / 形态Ⅱ / 形态Ⅲ / 形态Ⅳ）
// 旧武器键 brick / appliance 仅用于旧存档迁移，运行时回退到 sbrick-1。
export const WEAPON_ORDER = [
  'stelevision-1', 'stelevision-2', 'stelevision-3', 'stelevision-4',
  'sbrick-1', 'sbrick-2', 'sbrick-3', 'sbrick-4',
];

// SOURCE: Tank.Request/BallList.xml（zlib 解压，实测核对）。
// radii = 爆炸半径(px)，crater = 坑洞美术 id，amount = 每轮弹数，
// actionType = 持武/开火姿态(0 投掷 / 1 举枪)。
// bombPartical = 命中爆炸动画资源 ID（bullet<bombPartical>.swf）；
// flyingPartical = 飞行炮弹粒子/符号编号（非文件名）；
// shootSound / bombSound = 原版开炮 / 爆炸 SoundID（字符串保留前导零）；
// power = BallList Power（仅存档/文档对照，运行时伤害已剥离为统一固定值）。
// 普通炮弹 BombPartical/Crater 在同一家族内共享（321 / 381），大招共享（331 / 391），
// 只有 FlyingPartical 每形态不同。
export const BALL_DEFS = {
  // 极·黑白家电 普通（Common 321-324）
  321: { id: '321', radii: 55, crater: '321', amount: 1, actionType: 0, bombPartical: '321', flyingPartical: '28', shootSound: '110', bombSound: '100' },
  322: { id: '322', radii: 55, crater: '321', amount: 1, actionType: 0, bombPartical: '321', flyingPartical: '48', shootSound: '110', bombSound: '100' },
  323: { id: '323', radii: 55, crater: '321', amount: 1, actionType: 0, bombPartical: '321', flyingPartical: '72', shootSound: '110', bombSound: '100' },
  324: { id: '324', radii: 55, crater: '321', amount: 1, actionType: 0, bombPartical: '321', flyingPartical: '73', shootSound: '110', bombSound: '100' },
  // 极·黑白家电 大招（Special 331-334）
  331: { id: '331', radii: 65, crater: '331', amount: 1, actionType: 0, bombPartical: '331', flyingPartical: '29', shootSound: '109', bombSound: '099' },
  332: { id: '332', radii: 65, crater: '331', amount: 1, actionType: 0, bombPartical: '331', flyingPartical: '49', shootSound: '109', bombSound: '099' },
  333: { id: '333', radii: 65, crater: '331', amount: 1, actionType: 0, bombPartical: '331', flyingPartical: '74', shootSound: '109', bombSound: '099' },
  334: { id: '334', radii: 65, crater: '331', amount: 1, actionType: 0, bombPartical: '331', flyingPartical: '75', shootSound: '109', bombSound: '099' },
  // 极·司马砸缸 普通（Common 381-384）
  381: { id: '381', radii: 55, crater: '381', amount: 1, actionType: 0, bombPartical: '381', flyingPartical: '27', shootSound: '116', bombSound: '107' },
  382: { id: '382', radii: 55, crater: '381', amount: 1, actionType: 0, bombPartical: '381', flyingPartical: '27', shootSound: '116', bombSound: '107' },
  383: { id: '383', radii: 55, crater: '381', amount: 1, actionType: 0, bombPartical: '381', flyingPartical: '56', shootSound: '116', bombSound: '107' },
  384: { id: '384', radii: 55, crater: '381', amount: 1, actionType: 0, bombPartical: '381', flyingPartical: '57', shootSound: '116', bombSound: '107' },
  // 极·司马砸缸 大招（Special 391-394）
  391: { id: '391', radii: 65, crater: '391', amount: 1, actionType: 0, bombPartical: '391', flyingPartical: '26', shootSound: '113', bombSound: '105' },
  392: { id: '392', radii: 65, crater: '391', amount: 1, actionType: 0, bombPartical: '391', flyingPartical: '53', shootSound: '113', bombSound: '105' },
  393: { id: '393', radii: 65, crater: '391', amount: 1, actionType: 0, bombPartical: '391', flyingPartical: '58', shootSound: '113', bombSound: '105' },
  394: { id: '394', radii: 65, crater: '391', amount: 1, actionType: 0, bombPartical: '391', flyingPartical: '59', shootSound: '113', bombSound: '105' },
};

export function ballFor(id) {
  const key = String(id);
  return BALL_DEFS[key] || { id: key, radii: BLAST_RADIUS, crater: '50', amount: 1, actionType: 1 };
}

// 八武器唯一目录：服务端与前端共用本表，禁止另维护一份漂移的武器表。
// 数值（TemplateID / Common / Special / AddWound / MultiBall / SpecialII）来自
// Tank.Request/TemplateAlllist.xml + bombconfig.xml，逐字段核对。
// SpecialII（881-884 / 951-954）在 bombconfig.xml 中不存在（本版无此字段），
// 仅按任务清单记录为参考，不接入 R 键大招；大招只使用 Special。
export const WEAPON_DEFS = {
  'stelevision-1': {
    id: 'stelevision-1', family: 'stelevision', form: 1,
    label: '极·黑白家电（普通形态）', trait: '高角 · 四维均衡',
    source: 'Template 7023 · Pic Stelevision · Ball 321/331 · Crater 321/331',
    templateId: 7023, originalTemplateId: 7014, pic: 'Stelevision', refineryLevel: 0,
    ballId: '321', specialBallId: '331', addWoundBallId: '3212', multiBallId: '3211', specialIIBallId: '881',
    projectile: 'stelevision', angleMin: 50, angleMax: 70, startAngle: 60, craterArt: '321',
    weaponSprite: 'weapon-stelevision-1',
  },
  'stelevision-2': {
    id: 'stelevision-2', family: 'stelevision', form: 2,
    label: '极·黑白家电（形态Ⅱ）', trait: '高角 · 四维均衡',
    source: 'Template 70231 · Pic Stelevision2 · Ball 322/332 · Crater 321/331',
    templateId: 70231, originalTemplateId: 70141, pic: 'Stelevision2', refineryLevel: 1,
    ballId: '322', specialBallId: '332', addWoundBallId: '3222', multiBallId: '3221', specialIIBallId: '882',
    projectile: 'stelevision', angleMin: 50, angleMax: 70, startAngle: 60, craterArt: '321',
    weaponSprite: 'weapon-stelevision-2',
  },
  'stelevision-3': {
    id: 'stelevision-3', family: 'stelevision', form: 3,
    label: '极·黑白家电（形态Ⅲ）', trait: '高角 · 四维均衡',
    source: 'Template 70232 · Pic Stelevision3 · Ball 323/333 · Crater 321/331',
    templateId: 70232, originalTemplateId: 70142, pic: 'Stelevision3', refineryLevel: 2,
    ballId: '323', specialBallId: '333', addWoundBallId: '3232', multiBallId: '3231', specialIIBallId: '883',
    projectile: 'stelevision', angleMin: 50, angleMax: 70, startAngle: 60, craterArt: '321',
    weaponSprite: 'weapon-stelevision-3',
  },
  'stelevision-4': {
    id: 'stelevision-4', family: 'stelevision', form: 4,
    label: '极·黑白家电（形态Ⅳ）', trait: '高角 · 四维均衡',
    source: 'Template 70233 · Pic Stelevision4 · Ball 324/334 · Crater 321/331',
    templateId: 70233, originalTemplateId: 70143, pic: 'Stelevision4', refineryLevel: 3,
    ballId: '324', specialBallId: '334', addWoundBallId: '3242', multiBallId: '3241', specialIIBallId: '884',
    projectile: 'stelevision', angleMin: 50, angleMax: 70, startAngle: 60, craterArt: '321',
    weaponSprite: 'weapon-stelevision-4',
  },
  'sbrick-1': {
    id: 'sbrick-1', family: 'sbrick', form: 1,
    label: '极·司马砸缸（普通形态）', trait: '广角 · 巨坑压制',
    source: 'Template 7019 · Pic Sbrick · Ball 381/391 · Crater 381/391',
    templateId: 7019, pic: 'Sbrick', refineryLevel: 0,
    ballId: '381', specialBallId: '391', addWoundBallId: '3812', multiBallId: '3811', specialIIBallId: '951',
    projectile: 'sbrick', angleMin: 20, angleMax: 65, startAngle: 42, craterArt: '381',
    weaponSprite: 'weapon-sbrick-1',
  },
  'sbrick-2': {
    id: 'sbrick-2', family: 'sbrick', form: 2,
    label: '极·司马砸缸（形态Ⅱ）', trait: '广角 · 巨坑压制',
    source: 'Template 70191 · Pic Sbrick2 · Ball 382/392 · Crater 381/391',
    templateId: 70191, pic: 'Sbrick2', refineryLevel: 1,
    ballId: '382', specialBallId: '392', addWoundBallId: '3822', multiBallId: '3821', specialIIBallId: '952',
    projectile: 'sbrick', angleMin: 20, angleMax: 65, startAngle: 42, craterArt: '381',
    weaponSprite: 'weapon-sbrick-2',
  },
  'sbrick-3': {
    id: 'sbrick-3', family: 'sbrick', form: 3,
    label: '极·司马砸缸（形态Ⅲ）', trait: '广角 · 巨坑压制',
    source: 'Template 70192 · Pic Sbrick3 · Ball 383/393 · Crater 381/391',
    templateId: 70192, pic: 'Sbrick3', refineryLevel: 2,
    ballId: '383', specialBallId: '393', addWoundBallId: '3832', multiBallId: '3831', specialIIBallId: '953',
    projectile: 'sbrick', angleMin: 20, angleMax: 65, startAngle: 42, craterArt: '381',
    weaponSprite: 'weapon-sbrick-3',
  },
  'sbrick-4': {
    id: 'sbrick-4', family: 'sbrick', form: 4,
    label: '极·司马砸缸（形态Ⅳ）', trait: '广角 · 巨坑压制',
    source: 'Template 70193 · Pic Sbrick4 · Ball 384/394 · Crater 381/391',
    templateId: 70193, pic: 'Sbrick4', refineryLevel: 3,
    ballId: '384', specialBallId: '394', addWoundBallId: '3842', multiBallId: '3841', specialIIBallId: '954',
    projectile: 'sbrick', angleMin: 20, angleMax: 65, startAngle: 42, craterArt: '381',
    weaponSprite: 'weapon-sbrick-4',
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
//
// 黑白家电背层：原版 TemplateAlllist.xml 里 7014/70141/70142/70143 是同一把
// VIP 电视的换模板形态，Pic 依次为 television/television2/television3/television4。
// 本作八形态运行时另有 7023/70231/70232/70233 代号，与上面一一对应。
// 战斗背层一律按 TemplateID 查 Pic，禁止按武器 key 猜，更不能把 7014 的
// 红绿基础版套到 70141/70142 上。
export const APPLIANCE_PIC_BY_TEMPLATE = Object.freeze({
  7014: 'television', 70141: 'television2', 70142: 'television3', 70143: 'television4',
  7023: 'television', 70231: 'television2', 70232: 'television3', 70233: 'television4',
});

export function appliancePicForTemplate(templateId) {
  return APPLIANCE_PIC_BY_TEMPLATE[Number(templateId)] || null;
}

for (const id of Object.keys(WEAPON_DEFS)) {
  const w = WEAPON_DEFS[id];
  w.actionType = ballFor(w.ballId).actionType;
  w.specialActionType = ballFor(w.specialBallId).actionType;
  w.holdStyle = w.actionType === 0 ? 'throw' : 'gun';
  // 原版美术路径，全部由 scripts/extract_weapon_assets.py 从 boom_img 导出：
  //   icon  = arm/<Pic>/1/icon.png         房间/背包武器图标
  //   hold* = arm/<Pic>/1/<dir>/game.png   13×3 的 114×95 持武贴图集（与角色帧对齐）
  //   show  = arm/<Pic>/1/0/show.png       展示图
  w.icon = `assets/weapon-${id}.png`;
  w.hold = [`assets/arm/${id}-hold-0.png`, `assets/arm/${id}-hold-1.png`];
  w.show = `assets/arm/${id}-show.png`;
  // 战斗背层 Pic 只由 TemplateID 决定（见 APPLIANCE_PIC_BY_TEMPLATE）。
  w.armPic = appliancePicForTemplate(w.originalTemplateId ?? w.templateId);
  // 飞行炮弹是 BallID 对应的 bullet<ID>，不是武器图标；大招用自己的 Special 弹。
  w.projectileArt = `assets/balls/bullet-${w.ballId}.png`;
  w.specialProjectileArt = `assets/balls/bullet-${w.specialBallId}.png`;
  w.bombPartical = ballFor(w.ballId).bombPartical;
  w.specialBombPartical = ballFor(w.specialBallId).bombPartical;
  w.explosionArt = `assets/balls/boom-${w.bombPartical}`;
  w.specialExplosionArt = `assets/balls/boom-${w.specialBombPartical}`;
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
    // SOURCE TemplateAlllist.xml TemplateID=10001 Property4=110
    staminaCost: 110,
  },
  scatter: {
    id: 'scatter', label: '三向散射', kind: 'attack', badge: '×3',
    offsets: [0, -5, 5], forceScales: [1.0, 0.9, 1.1],
    sequential: false, craterArt: '401', source: true,
    // SOURCE TemplateAlllist.xml TemplateID=10003 Property4=110
    staminaCost: 110,
  },
  extra1: {
    id: 'extra1', label: '攻击 +1', kind: 'attack', badge: '+1',
    offsets: [0, 0], forceScales: [1.0, 1.0],
    sequential: true, craterArt: '401', source: true,
    // SOURCE TemplateAlllist.xml TemplateID=10002 Property4=110
    staminaCost: 110,
  },
  boost50: { id: 'boost50', label: '伤害增幅 50%', kind: 'boost', badge: '50', damageBonus: 0.50, craterArt: '', source: false, staminaCost: 85 },  // 10004 Property4=85
  boost40: { id: 'boost40', label: '伤害增幅 40%', kind: 'boost', badge: '40', damageBonus: 0.40, craterArt: '', source: false, staminaCost: 80 },  // 10005 Property4=80
  boost30: { id: 'boost30', label: '伤害增幅 30%', kind: 'boost', badge: '30', damageBonus: 0.30, craterArt: '', source: false, staminaCost: 70 },  // 10006 Property4=70
  boost20: { id: 'boost20', label: '伤害增幅 20%', kind: 'boost', badge: '20', damageBonus: 0.20, craterArt: '', source: false, staminaCost: 55 },  // 10007 Property4=55
  boost10: { id: 'boost10', label: '伤害增幅 10%', kind: 'boost', badge: '10', damageBonus: 0.10, craterArt: '', source: false, staminaCost: 50 },  // 10008 Property4=50
};

export function clamp(v, lo, hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

export function degToRad(d) {
  return (d * Math.PI) / 180;
}
