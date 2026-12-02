/**
 * 啵咕王城普通难度：浏览器与 Node 共用的副本规则表。
 *
 * SOURCE（只读核对）：
 * - origin_boomboom/Game.Server/GameServerScript/AI/Game/GuluKingdomNormalGame.cs:12
 *   SetupMissions("1172,1173,1176")。首期按需求跳过 1172 杂兵关。
 * - CNM1173.cs:67,77-90：map 1073 / NPC 1103 / (770,301) / 血 17000，死亡即胜。
 * - CNM1176.cs:87,96,140-199：map 1076 / NPC 1105 血 30000 → 1106 血 20000。
 * - NPCInfoList.xml：1103 Living003、1105 Living004、1106 Living005。
 *
 * 这里只描述规则与素材出处，不依赖 DOM / Node；两端通过同一张表校验副本 ID、
 * 选择地图/NPC、驱动预警与阶段切换。缺失素材不伪造，只在 missingAssets 登记。
 */

export const PVE_DUNGEON_ID = 'gulu-kingdom';

export const PVE_DUNGEONS = Object.freeze({
  [PVE_DUNGEON_ID]: Object.freeze({
    id: PVE_DUNGEON_ID,
    label: '啵咕王城',
    subtitle: '普通 · 双首领样板',
    source: 'GuluKingdomNormalGame.cs:12（1172→1173→1176）',
    stages: Object.freeze(['barlow', 'king']),
    skippedMissions: Object.freeze(['1172']),
  }),
});

export const PVE_STAGES = Object.freeze({
  barlow: Object.freeze({
    id: 'barlow',
    dungeonId: PVE_DUNGEON_ID,
    mission: '1173',
    mapId: '1073',
    mapName: '巴罗夫宝库',
    npcIds: Object.freeze(['1103']),
    bossId: '1103',
    bossName: '啵咕队长·巴罗夫',
    model: 'game.living.Living003',
    sourcePath: 'image/game/living/Living003.swf',
    script: 'GameServerScript.AI.NPC.NormalCaptainAi',
    hp: 17000,
    sourceSize: Object.freeze({ w: 1500, h: 811 }),
    spawn: Object.freeze({ x: 770, y: 301, direction: -1 }),
    hitRect: Object.freeze({ x: 34, y: -35, w: 11, h: 18 }),
    killRange: Object.freeze({ min: 480, max: 1000 }),
    warningX: 480,
    warningW: 520,
    // NormalCaptainAi.OnStartAttacking: 0=全体, 1=单点, 2=召唤（首期省略召唤物）。
    patterns: Object.freeze([
      Object.freeze({ kind: 'all', telegraph: '超级无敌大地震……', windupMs: 1000, force: 1180, angle: 52 }),
      Object.freeze({ kind: 'single', telegraph: '砸你家玻璃。', windupMs: 1700, force: 1420, angle: 48 }),
      Object.freeze({ kind: 'summon', telegraph: '啵咕们！！给我些帮助！', windupMs: 3500, force: 1000, angle: 45 }),
    ]),
    killTelegraph: '超级肉弹！！',
    killWindupMs: 3000,
    next: 'king',
  }),
  king: Object.freeze({
    id: 'king',
    dungeonId: PVE_DUNGEON_ID,
    mission: '1176',
    mapId: '1076',
    mapName: '王城之夜',
    npcIds: Object.freeze(['1105', '1106']),
    sourcePath: 'image/game/living/Living004.swf + image/game/living/Living005.swf',
    killRange: Object.freeze({ min: 390, max: 1110 }),
    sourceSize: Object.freeze({ w: 1784, h: 992 }),
    warningX: 390,
    warningW: 720,
    phases: Object.freeze([
      Object.freeze({
        id: '1105', npcId: '1105', bossName: '啵咕国王', model: 'game.living.Living004',
        sourcePath: 'image/game/living/Living004.swf', script: 'GameServerScript.AI.NPC.NormalKingFirst',
        hp: 30000, spawn: Object.freeze({ x: 890, y: 590, direction: -1 }),
        hitRect: Object.freeze({ x: -21, y: -79, w: 72, h: 51 }),
        // NormalKingFirst: 0=全体, 1=单点, 2=治疗 7000。
        patterns: Object.freeze([
          Object.freeze({ kind: 'all', telegraph: '要地震喽！！', windupMs: 1000, force: 1200, angle: 50 }),
          Object.freeze({ kind: 'single', telegraph: '送你一个球~你可要接好啦', windupMs: 1500, force: 1450, angle: 46 }),
          Object.freeze({ kind: 'heal', telegraph: '扭啊扭~扭啊扭~~', windupMs: 1000, heal: 7000, force: 1100, angle: 44 }),
        ]),
        killTelegraph: '君临天下！！', killWindupMs: 3000,
      }),
      Object.freeze({
        id: '1106', npcId: '1106', bossName: '被控制的啵咕国王', model: 'game.living.Living005',
        sourcePath: 'image/game/living/Living005.swf', script: 'GameServerScript.AI.NPC.NormalKingSecond',
        hp: 20000, spawn: Object.freeze({ x: 890, y: 590, direction: -1 }),
        hitRect: Object.freeze({ x: -21, y: -79, w: 72, h: 51 }),
        // NormalKingSecond: 0=全体, 1=霜弹点射, 2=防护墙（首期只做预警）, 3=范围暴击。
        patterns: Object.freeze([
          Object.freeze({ kind: 'all', telegraph: '要地震喽！！', windupMs: 1000, force: 1210, angle: 50 }),
          Object.freeze({ kind: 'frost', telegraph: '来尝尝这个吧', windupMs: 2000, force: 1500, angle: 44 }),
          Object.freeze({ kind: 'wall', telegraph: '绝望吧，看我的水晶防护墙！', windupMs: 1000, force: 1050, angle: 42 }),
          Object.freeze({ kind: 'critical', telegraph: '看你们能还经得起几下！！', windupMs: 1500, force: 1600, angle: 54 }),
        ]),
        killTelegraph: '君临天下！！', killWindupMs: 3000,
      }),
    ]),
    next: null,
  }),
});

/** 客户端不得提交关卡 ID；只有服务端/本地引擎可以从 first stage 开始。 */
export function validatePveStart(payload) {
  const dungeonId = String(payload?.dungeonId || '');
  if (!Object.hasOwn(PVE_DUNGEONS, dungeonId)) {
    return { ok: false, error: `未知副本 ${dungeonId || '(空)'}` };
  }
  const stageId = payload?.stageId == null ? null : String(payload.stageId);
  const first = PVE_DUNGEONS[dungeonId].stages[0];
  if (stageId != null && stageId !== first) {
    return { ok: false, error: '客户端只能从副本首关开始' };
  }
  return { ok: true, dungeonId, stageId: first };
}

export function firstPveStage(dungeonId) {
  const dungeon = PVE_DUNGEONS[dungeonId];
  return dungeon ? PVE_STAGES[dungeon.stages[0]] : null;
}

export function getPveStage(stageId) {
  return PVE_STAGES[String(stageId || '')] || null;
}

export function nextPveStage(stageId) {
  const stage = getPveStage(stageId);
  return stage?.next ? PVE_STAGES[stage.next] : null;
}

export function pveMapLabel(mapId) {
  for (const stage of Object.values(PVE_STAGES)) {
    if (stage.mapId === String(mapId)) return { id: stage.mapId, name: stage.mapName, trait: '啵咕王城 · 副本' };
  }
  return null;
}

export function isPveMap(mapId) {
  return pveMapLabel(mapId) !== null;
}

/** 交给 GunnyEngine.init 的第 6 个参数；两端完全一致。 */
export function pveEngineSetup(dungeonId, stageId, seed = null) {
  const stage = getPveStage(stageId);
  if (!stage || stage.dungeonId !== dungeonId) return null;
  return {
    kind: 'pve',
    dungeonId,
    stageId: stage.id,
    mapId: stage.mapId,
    mission: stage.mission,
    bossId: stage.bossId || stage.phases?.[0]?.npcId || null,
    bossName: stage.bossName || stage.phases?.[0]?.bossName || '',
    hp: stage.hp || stage.phases?.[0]?.hp || 0,
    sourceSize: stage.sourceSize ? { ...stage.sourceSize } : null,
    phases: stage.phases ? stage.phases.map((phase) => ({ ...phase })) : null,
    next: stage.next || null,
    seed,
  };
}

/**
 * 本轮素材缺口：NPCInfoList 指向的 SWF 存在，但仓库没有 FFDec/JPEXS，
 * 因此不能导出 Living003/004/005 的真实动作帧。这里明确登记，禁止拿别的 Boss 图顶替。
 */
export const PVE_MISSING_ASSETS = Object.freeze([
  Object.freeze({
    path: 'boom_img/inetpub/wwwroot/Resource/image/game/living/living003.swf',
    declared: 'image/game/living/Living003.swf（NPCInfoList.xml ID=1103）',
    impact: '巴罗夫没有真实动作帧/锚点；本轮只用引擎名称牌与预警文案，不画替身图。',
  }),
  Object.freeze({
    path: 'boom_img/inetpub/wwwroot/Resource/image/game/living/Living004.swf',
    declared: 'image/game/living/Living004.swf（NPCInfoList.xml ID=1105）',
    impact: '国王第一阶段没有真实动作帧/锚点；不画替身图。',
  }),
  Object.freeze({
    path: 'boom_img/inetpub/wwwroot/Resource/image/game/living/Living005.swf',
    declared: 'image/game/living/Living005.swf（NPCInfoList.xml ID=1106）',
    impact: '国王第二阶段没有真实动作帧/锚点；不画替身图。',
  }),
  Object.freeze({
    path: 'boom_img/inetpub/wwwroot/Resource/image/game/thing/BossBornBgAsset.swf',
    declared: 'CNM1173.cs:62 / CNM1176.cs:80',
    impact: 'Boss 出场背景与 boguoLeaderAsset/boguoKingAsset 前景层未导出；用现有 HUD 文本提示替代，不伪造。',
  }),
]);

/**
 * 把原版 BOSS 的“预警 → 延迟出手”映射到现有引擎的 aiSolver：
 * 只决定角度/力度并发出预警事件，弹道与伤害仍由 fireLocked/resolveHitDamage 权威结算。
 * 首期省略召唤物与冰冻状态，防护墙只保留预警文案，不伪造实体。
 */
export function createPveAiSolver(engine) {
  return (_job, done) => {
    const m = engine?.match;
    if (!m?.pve) { done(null); return; }
    const stage = getPveStage(m.pve.stageId);
    if (!stage) { done(null); return; }
    const phase = m.pve.phases?.[m.pve.phaseIndex] || null;
    const patterns = phase?.patterns || stage.patterns || [];
    if (!patterns.length) { done(null); return; }
    const playerX = Number(_job?.target?.x ?? 0);
    const inKillRange = playerX > stage.killRange.min && playerX < stage.killRange.max;
    const index = m.pve.attackIndex % patterns.length;
    m.pve.attackIndex += 1;
    const pattern = inKillRange
      ? {
        kind: 'kill', telegraph: phase?.killTelegraph || stage.killTelegraph,
        windupMs: phase?.killWindupMs || stage.killWindupMs,
        force: 1680, angle: 52,
      }
      : patterns[index];
    if (pattern.heal) {
      const enemy = m.actors[1];
      enemy.hp = Math.min(enemy.maxHp, enemy.hp + pattern.heal);
    }
    m.emit('pve_attack', {
      dungeonId: m.pve.dungeonId, stageId: m.pve.stageId,
      npcId: phase?.npcId || stage.npcIds?.[0], kind: pattern.kind,
      telegraph: pattern.telegraph, windupMs: pattern.windupMs || 1000,
      warningX: stage.warningX, warningW: stage.warningW,
    });
    done({
      angle: pattern.angle ?? 50,
      force: pattern.force ?? 1400,
      direction: -1,
      expected: null,
      solvedAngle: pattern.angle ?? 50,
      solvedForce: pattern.force ?? 1400,
    });
  };
}

export default {
  PVE_DUNGEON_ID, PVE_DUNGEONS, PVE_STAGES, PVE_MISSING_ASSETS,
  validatePveStart, firstPveStage, getPveStage, nextPveStage,
  pveMapLabel, isPveMap, pveEngineSetup, createPveAiSolver,
};
