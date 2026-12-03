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


export const PHYSICS_DT = 0.04;
export const FORCE_MAX = 2000.0;

export const MAP_GRAVITY = 10.0;
export const MAP_DRAG_INDEX = 2.0;

export const BALL_MASS = 10.0;
export const GRAVITY_FACTOR = 70.0;
export const WIND_FACTOR = 240.0;
export const AIR_RESIST_FACTOR = 1.0;
export const BLAST_RADIUS = 55.0;

// GameCharacter.THROWS contains five frames; both weapon SWFs run at 25 fps.
export const THROW_FRAME_SECONDS = 1 / 25;
export const THROW_RELEASE_SECONDS = 5 * THROW_FRAME_SECONDS;
export const THROW_ANIM_SECONDS = THROW_RELEASE_SECONDS + 5 * THROW_FRAME_SECONDS;
export const CHARGE_RELEASE_HOLD_SECONDS = 0.16;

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

export const PLAYER_NAME = 'BOOM';
export const ENEMY_NAME = '豆包';
export const PLAYER_MAX_HP = 2000;
export const ENEMY_MAX_HP = 2000;

export const HEAL_AMOUNT = 1000;
export const HEALS_PER_ROUND = 0;
// Gunny TemplateAlllist.xml 17001 and bombconfig.xml Common=64, at +0.
export const GUARDIAN_ANGEL = Object.freeze({
  id: 'guardian-angel',
  label: '守护天使',
  templateId: 17001,
  ballId: 64,
  healAmount: 500,
  staminaCost: 110,
  usesPerMap: 1,
});
export const ENERGY_MAX = 100.0;
export const ENERGY_PER_VOLLEY = 12.0;
export const ENERGY_PER_HIT = 20.0;
export const ENERGY_PER_HEAL = 8.0;
// 本版本每个玩家回合补满 2000 体力，道具继续按模板扣费。
export const STAMINA_MAX = 2000;
export const STAMINA_MOVE_COST = 0.0;
export const STAMINA_IDLE_REGEN = 0.0;
// Kept for API compatibility only. Turns reset to STAMINA_MAX instead of
// accumulating, so this value is no longer added anywhere.
export const STAMINA_TURN_RESTORE = 0.0;
// Once unlocked a skill slot is owned for the rest of the match: no per-turn
// card limit. skillUses is kept as an unlocked flag (1 owned / 0 locked).
export const SKILL_USES_PER_ROUND = 1;
// POW no longer uses a global multiplier/radius/crater: SOURCE BallList.xml
// gives every ball its own Power/Radii/Crater/Amount, and POW fires the
// weapon's Special ball (see BALL_DEFS).

export const ANGLE_MIN = 15.0;
export const ANGLE_MAX = 65.0;
export const START_ANGLE = 45.0;

export const MOVE_SPEED = 90.0;
export const MOVE_STEP_X = 3;
export const MOVE_STEP_Y = 7;

export const CHARGE_RATE = 400; // Five seconds from zero to full power.
export const CHARGE_SWEEP_SECONDS = FORCE_MAX / CHARGE_RATE;
export const MIN_FIRE_FORCE = 20.0;
export const MIN_CHARGE_SECONDS = 0.08;
// charge_release 可携带客户端采样的按住时长；与引擎自己累计的蓄力时间相差
// 超过这个值就不采信，改用引擎时间（防客户端自定结算结果）。
export const CHARGE_RELEASE_TOLERANCE = 0.25;

/**
 * 蓄力曲线（前端 HUD 与权威引擎共用）：0～5 秒以 400 力度/秒从 0 升到 2000，
 * 5 秒处直接反弹，5～10 秒以同速回落到 0。elapsed ≥ 10 秒由 Match 判定跳过回合。
 */
export function chargeForce(elapsed) {
  const t = Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0;
  const ramp = t * CHARGE_RATE;
  return ramp <= FORCE_MAX ? ramp : Math.max(0, 2 * FORCE_MAX - ramp);
}

export const RESOLVE_DELAY = 2.0;
export const HEAL_DELAY = 0.9;
export const ENEMY_MOVE_SECONDS = 0.72;
export const ENEMY_MOVE_SPEED = 64.8;
export const ENEMY_THINK_SECONDS = 0.9;
export const ENEMY_AIM_SECONDS = 0.48;
// 出手时间：原版战斗约 15 秒；本项目按用户要求放宽到 60 秒。
export const COUNTDOWN_SECONDS = 60.0;
export const MAX_FLIGHT_SECONDS = 14.0;
export const DRAFT_SECONDS = 30;
export const DRAFT_INTERVAL = 1;
export const DRAFT_ROUNDS = 5;

export const FIXED_WIND = true;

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
const PROP_BALL_DEFS = {
  1: { id: '1', radii: 60, crater: '', amount: 1, actionType: 0, bombPartical: '1', shootSound: '023', bombSound: '093' },
  3: { id: '3', radii: 60, crater: '', amount: 1, actionType: 0, bombPartical: '3', shootSound: '023', bombSound: '096' },
  4: { id: '4', radii: 120, crater: '4', amount: 1, actionType: 1, bombPartical: '4', shootSound: '069', bombSound: '088' },
  64: { id: '64', radii: 60, crater: '', amount: 1, actionType: 0, bombPartical: '64', shootSound: '023', bombSound: '093' },
};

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
  return BALL_DEFS[key] || PROP_BALL_DEFS[key] || { id: key, radii: BLAST_RADIUS, crater: '50', amount: 1, actionType: 1 };
}

// 八武器唯一目录：服务端与前端共用本表，禁止另维护一份漂移的武器表。
//
// angleMin/angleMax 是玩家可调范围（HUD、瞄准线、fireLocked 夹紧共用），
// 2026-12-02 按家族扩大 2.5 倍：黑白家电 35°～85°，司马砸缸 −22.5°～90°
// （正前方 0°，正角向上，负角朝前下方）。searchAngleMin/Max 保留原版区间，
// 只给机器人搜索用（Rust port.rs 仍拒绝 < 0° 的搜索下界）。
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
    projectile: 'stelevision', angleMin: 35, angleMax: 85, startAngle: 60, searchAngleMin: 50, searchAngleMax: 70, craterArt: '321',
    weaponSprite: 'weapon-stelevision-1',
  },
  'stelevision-2': {
    id: 'stelevision-2', family: 'stelevision', form: 2,
    label: '极·黑白家电（形态Ⅱ）', trait: '高角 · 四维均衡',
    source: 'Template 70231 · Pic Stelevision2 · Ball 322/332 · Crater 321/331',
    templateId: 70231, originalTemplateId: 70141, pic: 'Stelevision2', refineryLevel: 1,
    ballId: '322', specialBallId: '332', addWoundBallId: '3222', multiBallId: '3221', specialIIBallId: '882',
    projectile: 'stelevision', angleMin: 35, angleMax: 85, startAngle: 60, searchAngleMin: 50, searchAngleMax: 70, craterArt: '321',
    weaponSprite: 'weapon-stelevision-2',
  },
  'stelevision-3': {
    id: 'stelevision-3', family: 'stelevision', form: 3,
    label: '极·黑白家电（形态Ⅲ）', trait: '高角 · 四维均衡',
    source: 'Template 70232 · Pic Stelevision3 · Ball 323/333 · Crater 321/331',
    templateId: 70232, originalTemplateId: 70142, pic: 'Stelevision3', refineryLevel: 2,
    ballId: '323', specialBallId: '333', addWoundBallId: '3232', multiBallId: '3231', specialIIBallId: '883',
    projectile: 'stelevision', angleMin: 35, angleMax: 85, startAngle: 60, searchAngleMin: 50, searchAngleMax: 70, craterArt: '321',
    weaponSprite: 'weapon-stelevision-3',
  },
  'stelevision-4': {
    id: 'stelevision-4', family: 'stelevision', form: 4,
    label: '极·黑白家电（形态Ⅳ）', trait: '高角 · 四维均衡',
    source: 'Template 70233 · Pic Stelevision4 · Ball 324/334 · Crater 321/331',
    templateId: 70233, originalTemplateId: 70143, pic: 'Stelevision4', refineryLevel: 3,
    ballId: '324', specialBallId: '334', addWoundBallId: '3242', multiBallId: '3241', specialIIBallId: '884',
    projectile: 'stelevision', angleMin: 35, angleMax: 85, startAngle: 60, searchAngleMin: 50, searchAngleMax: 70, craterArt: '321',
    weaponSprite: 'weapon-stelevision-4',
  },
  'sbrick-1': {
    id: 'sbrick-1', family: 'sbrick', form: 1,
    label: '极·司马砸缸（普通形态）', trait: '广角 · 巨坑压制',
    source: 'Template 7019 · Pic Sbrick · Ball 381/391 · Crater 381/391',
    templateId: 7019, pic: 'Sbrick', refineryLevel: 0,
    ballId: '381', specialBallId: '391', addWoundBallId: '3812', multiBallId: '3811', specialIIBallId: '951',
    projectile: 'sbrick', angleMin: -22.5, angleMax: 90, startAngle: 42, searchAngleMin: 20, searchAngleMax: 65, craterArt: '381',
    weaponSprite: 'weapon-sbrick-1',
  },
  'sbrick-2': {
    id: 'sbrick-2', family: 'sbrick', form: 2,
    label: '极·司马砸缸（形态Ⅱ）', trait: '广角 · 巨坑压制',
    source: 'Template 70191 · Pic Sbrick2 · Ball 382/392 · Crater 381/391',
    templateId: 70191, pic: 'Sbrick2', refineryLevel: 1,
    ballId: '382', specialBallId: '392', addWoundBallId: '3822', multiBallId: '3821', specialIIBallId: '952',
    projectile: 'sbrick', angleMin: -22.5, angleMax: 90, startAngle: 42, searchAngleMin: 20, searchAngleMax: 65, craterArt: '381',
    weaponSprite: 'weapon-sbrick-2',
  },
  'sbrick-3': {
    id: 'sbrick-3', family: 'sbrick', form: 3,
    label: '极·司马砸缸（形态Ⅲ）', trait: '广角 · 巨坑压制',
    source: 'Template 70192 · Pic Sbrick3 · Ball 383/393 · Crater 381/391',
    templateId: 70192, pic: 'Sbrick3', refineryLevel: 2,
    ballId: '383', specialBallId: '393', addWoundBallId: '3832', multiBallId: '3831', specialIIBallId: '953',
    projectile: 'sbrick', angleMin: -22.5, angleMax: 90, startAngle: 42, searchAngleMin: 20, searchAngleMax: 65, craterArt: '381',
    weaponSprite: 'weapon-sbrick-3',
  },
  'sbrick-4': {
    id: 'sbrick-4', family: 'sbrick', form: 4,
    label: '极·司马砸缸（形态Ⅳ）', trait: '广角 · 巨坑压制',
    source: 'Template 70193 · Pic Sbrick4 · Ball 384/394 · Crater 381/391',
    templateId: 70193, pic: 'Sbrick4', refineryLevel: 3,
    ballId: '384', specialBallId: '394', addWoundBallId: '3842', multiBallId: '3841', specialIIBallId: '954',
    projectile: 'sbrick', angleMin: -22.5, angleMax: 90, startAngle: 42, searchAngleMin: 20, searchAngleMax: 65, craterArt: '381',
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
}

export function weaponFor(id) {
  return WEAPON_DEFS[id] || WEAPON_DEFS[DEFAULT_PLAYER_WEAPON];
}

export const SKILL_ORDER = [
  'extra2', 'scatter', 'extra1',
  'boost50', 'boost40', 'boost30', 'boost20', 'boost10',
];
export const STARTING_SKILLS = SKILL_ORDER.slice(4);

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

// New tools take amounts, duration and stamina from Gunny/Tank.Request/TemplateAlllist.xml.
// Team effects include the caster, the only living ally in a 1v1.
export const DRAFT_SKILLS = {
  carry: { templateId: 10016, label: '飞机', description: '发射纸飞机，把自己传送到落点。', staminaCost: 0 },
  teamHeal: { templateId: 10009, label: '群体恢复', description: '给己方每人恢复 300 生命。', heal: 300, staminaCost: 170 },
  hide: { templateId: 10010, label: '单人隐身', description: '隐身 3 回合，受击后解除。', hiddenTurns: 3, staminaCost: 50 },
  teamHide: { templateId: 10011, label: '群体隐身', description: '己方隐身 2 回合，受击后解除。', hiddenTurns: 2, staminaCost: 150 },
  heal500: { templateId: 10012, label: '生命恢复', description: '为自己恢复 500 生命。', heal: 500, staminaCost: 150 },
  frost: { templateId: 10015, label: '冰冻弹', description: '命中后冻结 2 回合，下一次受击解除冻结。', ballId: 1, staminaCost: 150 },
  guide: { templateId: 10017, label: '引导', description: '炮弹下落时靠近对手会转向，伤害减半。', staminaCost: 120 },
  rage: { templateId: 10018, label: '激怒', description: '增加 50% 能量。', energy: 50, staminaCost: 120 },
  boost5: { templateId: 10019, label: '伤害 +5%', description: '本次攻击伤害增加 5%。', kind: 'boost', damageBonus: 0.05, staminaCost: 20 },
  noHole: { templateId: 10021, label: '免坑', description: '下一次自身行动前，中弹附近的地形免于破坏。', staminaCost: 50 },
  nuke: { templateId: 10022, label: '核弹', description: '换成爆炸半径 120 的炮弹，扩大炮坑。', ballId: 4, staminaCost: 110 },
  extra2: { ...SKILL_DEFS.extra2, templateId: 10001, description: '解锁 1 号槽。本局可为一次攻击追加两发。' },
  scatter: { ...SKILL_DEFS.scatter, templateId: 10003, description: '解锁 2 号槽。本局可使用三向散射。' },
  extra1: { ...SKILL_DEFS.extra1, templateId: 10002, description: '解锁 3 号槽。本局可为一次攻击追加一发。' },
  boost50: { ...SKILL_DEFS.boost50, templateId: 10004, description: '解锁 4 号槽。本局可增加本次攻击 50% 伤害。' },
};

export function clamp(v, lo, hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

export function degToRad(d) {
  return (d * Math.PI) / 180;
}
