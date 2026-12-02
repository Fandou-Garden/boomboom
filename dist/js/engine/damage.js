/**
 * 统一伤害入口（SIMPLE_DAMAGE_V1）。
 *
 * 规则（2026-11-29 用户授权简化）：
 *  - 普通炮弹每次**有效命中**固定造成 BASE_HIT_DAMAGE（=340）点伤害。
 *  - 机器人与玩家同值，没有机器人专属低攻击倍率。
 *  - 增伤技能：在 D 上应用该技能明确标注的倍率；同一回合多个增伤技能
 *    按百分比**相加**（+20% 与 +30% 合计 +50%），不做隐藏乘算。
 *  - 大招（必杀）固定额外 +50%，与增伤技能同池相加；
 *    无其他增伤技能时每个有效命中 round(D × 1.5) = 510。
 *  - 不看武器品质、强化等级、人物攻击/防御/护甲/幸运、暴击、随机浮动、
 *    距离衰减或命中部位。
 *  - 多发 / 连击 / 散射按各自弹丸的真实碰撞结算：每发独立调用本入口，
 *    所以一次命中事件只会结算一次伤害。
 *
 * 伤害计算与弹道、爆炸表现、地形破坏完全分离：这里只算数字，
 * 不碰弹道参数与坑洞参数。
 */
import { BASE_HIT_DAMAGE, DAMAGE_RULE_VERSION, DRAFT_SKILLS, POW_DAMAGE_BONUS, SKILL_DEFS } from './constants.js?v=69';

export { DAMAGE_RULE_VERSION };

/**
 * 汇总本回合已选增伤技能的百分比。
 * 只认 kind === 'boost' 的技能；攻击牌（extra1/extra2/scatter）没有倍率。
 */
export function sumBoostPercent(boostIds = []) {
  let percent = 0;
  for (const id of boostIds) {
    const def = SKILL_DEFS[id] || DRAFT_SKILLS[id];
    if (!def || def.kind !== 'boost') continue;
    const bonus = Number(def.damageBonus);
    if (Number.isFinite(bonus)) percent += bonus;
  }
  return percent;
}

/**
 * 唯一的伤害计算函数。所有命中（普通弹 / 必杀弹 / 机器人 / 溅射）都走这里。
 *
 * @param {object} options
 * @param {number} [options.base]        基础固定伤害，默认 BASE_HIT_DAMAGE（D）
 * @param {number} [options.boostPercent] 增伤技能百分比之和（0.2 + 0.3 = 0.5）
 * @param {boolean} [options.pow]        是否为大招（必杀弹）
 * @returns {number} 本次有效命中的伤害点数
 */
export function resolveHitDamage({ base = BASE_HIT_DAMAGE, boostPercent = 0, pow = false } = {}) {
  const start = Number.isFinite(Number(base)) ? Number(base) : BASE_HIT_DAMAGE;
  const bonus = Number.isFinite(Number(boostPercent)) ? Number(boostPercent) : 0;
  const percent = bonus + (pow ? POW_DAMAGE_BONUS : 0);
  return Math.round(start * (1 + percent));
}
