/**
 * 浏览器与 Node 共用的副本规则表。
 *
 * SOURCE（只读核对）：
 * - ../Gunny/Game.Server/GameServerScript/AI/Game/GuluKingdomNormalGame.cs:12
 *   SetupMissions("1172,1173,1176")。首期按需求跳过 1172 杂兵关。
 * - CNM1173.cs:67,77-90：map 1073 / NPC 1103 / (770,301) / 血 17000，死亡即胜。
 * - CNM1176.cs:87,96,140-199：map 1076 / NPC 1105 血 30000 → 1106 血 20000。
 * - NPCInfoList.xml：1103 Living003、1105 Living004、1106 Living005。
 *
 * 这里只描述规则与素材出处，不依赖 DOM / Node；两端通过同一张表校验副本 ID、
 * 选择地图/NPC、驱动预警与阶段切换。缺失素材不伪造，只在 missingAssets 登记。
 */
import { BASE_HIT_DAMAGE, clamp } from './constants.js?v=69';
import { searchAngleRange, solveShotInRange } from './ai.js?v=73';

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
  'amber-nest': Object.freeze({
    id: 'amber-nest', label: '琥珀蚁巢', subtitle: '简单 · 蚁群与蚁后',
    source: 'AntCaveSimpleGame.cs / DCSM2001.cs / DCSM2002.cs',
    stages: Object.freeze(['amber-tunnels', 'amber-chamber']),
  }),
  'clockwork-keep': Object.freeze({
    id: 'clockwork-keep', label: '齿轮王城', subtitle: '简单 · 守卫与城主',
    source: 'GuluKingdomSimpleGame.cs / CSM1072.cs / CSM1073.cs',
    stages: Object.freeze(['keep-courtyard', 'keep-tower']),
  }),
});

const nestShot = Object.freeze({ kind: 'shot', telegraph: '准备喷射酸液', windupMs: 720, angle: 47 });
const keepShot = Object.freeze({ kind: 'shot', telegraph: '正在校准火炮', windupMs: 760, angle: 49 });
const enemyHitRects = Object.freeze({
  // 啵咕王城原创首领：与 pve-art.js 的轮廓尺寸对齐，锚点相对脚底。
  captain: Object.freeze({ x: -32, y: -64, w: 64, h: 64 }),
  king: Object.freeze({ x: -38, y: -78, w: 76, h: 78 }),
  'king-possessed': Object.freeze({ x: -38, y: -78, w: 76, h: 78 }),
  scout: Object.freeze({ x: -30, y: -36, w: 60, h: 40 }),
  'ant-guard': Object.freeze({ x: -35, y: -42, w: 70, h: 50 }),
  queen: Object.freeze({ x: -45, y: -62, w: 90, h: 70 }),
  lookout: Object.freeze({ x: -25, y: -37, w: 60, h: 40 }),
  'keep-guard': Object.freeze({ x: -30, y: -44, w: 70, h: 50 }),
  warden: Object.freeze({ x: -40, y: -73, w: 80, h: 80 }),
});

function wave(npcId, bossName, hp, visual, x) {
  return Object.freeze({ npcId, bossName, hp, visual, spawn: Object.freeze({ x, direction: -1 }) });
}

export const PVE_STAGES = Object.freeze({
  'amber-tunnels': Object.freeze({
    id: 'amber-tunnels', dungeonId: 'amber-nest', mapId: '1901', mapName: '树脂地道', simple: true,
    phases: Object.freeze([
      wave('amber-scout', '琥珀斥候', 580, 'scout', 1086),
      wave('amber-guard', '铜壳卫蚁', 620, 'ant-guard', 1246),
    ]),
    patterns: Object.freeze([nestShot]),
    next: 'amber-chamber',
  }),
  'amber-chamber': Object.freeze({
    id: 'amber-chamber', dungeonId: 'amber-nest', mapId: '1902', mapName: '晶柱蚁室', simple: true,
    bossId: 'amber-queen', bossName: '晶壳蚁后', hp: 1280, visual: 'queen',
    spawn: Object.freeze({ x: 1330, direction: -1 }),
    patterns: Object.freeze([
      nestShot,
      Object.freeze({ kind: 'pulse', telegraph: '蚁后扬起尾刺，黄色区域即将震荡', windupMs: 1250, range: 300, damage: 240 }),
      Object.freeze({ ...nestShot, angle: 54 }),
    ]),
    next: null,
  }),
  'keep-courtyard': Object.freeze({
    id: 'keep-courtyard', dungeonId: 'clockwork-keep', mapId: '1911', mapName: '外庭机桥', simple: true,
    phases: Object.freeze([
      wave('keep-lookout', '机桥哨卫', 600, 'lookout', 1170),
      wave('keep-guard', '铸甲卫士', 660, 'keep-guard', 1320),
    ]),
    patterns: Object.freeze([keepShot]),
    next: 'keep-tower',
  }),
  'keep-tower': Object.freeze({
    id: 'keep-tower', dungeonId: 'clockwork-keep', mapId: '1912', mapName: '钟塔平台', simple: true,
    bossId: 'keep-warden', bossName: '铜钟城主', hp: 1450, visual: 'warden',
    spawn: Object.freeze({ x: 1410, direction: -1 }),
    patterns: Object.freeze([
      keepShot,
      Object.freeze({ kind: 'heal', telegraph: '城主关闭炮口，准备修复护甲', windupMs: 1050, heal: 210 }),
      Object.freeze({ ...keepShot, angle: 56 }),
    ]),
    next: null,
  }),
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
    // 单人有效生命：原版 17000 在固定 D=340 下需 50 次普通命中，
    // 与 15–25 次有效出手的节奏不符；按单人密度缩放，保留原值于 sourceHp。
    sourceHp: 17000,
    visual: 'captain',
    sourceSize: Object.freeze({ w: 1500, h: 811 }),
    spawn: Object.freeze({ x: 770, y: 301, direction: -1 }),
    hitRect: Object.freeze({ x: -32, y: -64, w: 64, h: 64 }),
    // 玩家可到达的两种站位：远侧安全、近侧高风险。坐标按地图源尺寸记录，
    // 引擎按 sourceScale 换算，普通对战仍用 SPAWN_X。
    playerSpawns: Object.freeze([
      Object.freeze({ id: 'far', label: '远侧', x: 160, direction: 1 }),
      Object.freeze({ id: 'near', label: '近侧', x: 520, direction: 1 }),
    ]),
    killRange: Object.freeze({ min: 480, max: 1000 }),
    // NormalCaptainAi 对范围和单点分开结算。
    patterns: Object.freeze([
      Object.freeze({ kind: 'all', telegraph: '巴罗夫准备震击黄色区域', windupMs: 4000 }),
      Object.freeze({ kind: 'shot', telegraph: '巴罗夫准备投掷', windupMs: 1700, force: 1420, angle: 48 }),
      Object.freeze({ kind: 'summon', telegraph: '巴罗夫吹响号角，召唤援军', windupMs: 2200,
        npcId: '1109', allyName: '啵咕援兵', hp: 420, maxAllies: 2, damage: 160 }),
    ]),
    killWindupMs: 5000,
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
    killWindupMs: 4000,
    playerSpawns: Object.freeze([
      Object.freeze({ id: 'far', label: '远侧', x: 160, direction: 1 }),
      Object.freeze({ id: 'near', label: '近侧', x: 520, direction: 1 }),
    ]),
    phases: Object.freeze([
      Object.freeze({
        id: '1105', npcId: '1105', bossName: '啵咕国王', model: 'game.living.Living004',
        sourcePath: 'image/game/living/Living004.swf', script: 'GameServerScript.AI.NPC.NormalKingFirst',
        hp: 30000, sourceHp: 30000, visual: 'king',
        spawn: Object.freeze({ x: 890, y: 590, direction: -1 }),
        hitRect: Object.freeze({ x: -38, y: -78, w: 76, h: 78 }),
        // NormalKingFirst: 0=全体, 1=单点, 2=治疗 7000。
        patterns: Object.freeze([
          Object.freeze({ kind: 'all', telegraph: '国王准备震击黄色区域', windupMs: 3000 }),
          Object.freeze({ kind: 'shot', telegraph: '国王准备投掷', windupMs: 1500, force: 1450, angle: 46 }),
          // 原版 7000 对固定 D=340 的单人节奏不可突破；按单人密度缩放并限次。
          Object.freeze({ kind: 'heal', telegraph: '国王正在准备恢复生命', windupMs: 1000, heal: 1200, sourceHeal: 7000, maxUses: 2 }),
        ]),
      }),
      Object.freeze({
        id: '1106', npcId: '1106', bossName: '被控制的啵咕国王', model: 'game.living.Living005',
        sourcePath: 'image/game/living/Living005.swf', script: 'GameServerScript.AI.NPC.NormalKingSecond',
        hp: 20000, sourceHp: 20000, visual: 'king-possessed',
        spawn: Object.freeze({ x: 890, y: 590, direction: -1 }),
        hitRect: Object.freeze({ x: -38, y: -78, w: 76, h: 78 }),
        // NormalKingSecond 的点射改为使用已有的冰冻弹结算。
        patterns: Object.freeze([
          Object.freeze({ kind: 'all', telegraph: '国王准备震击黄色区域', windupMs: 3000 }),
          Object.freeze({ kind: 'shot', ballSkill: 'frost', telegraph: '国王准备发射冰冻弹', windupMs: 2000, force: 1500, angle: 44 }),
          Object.freeze({ kind: 'wall', telegraph: '国王展开护墙', windupMs: 1800,
            wallHp: 300, life: 3, damage: 120 }),
        ]),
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
  return Object.hasOwn(PVE_DUNGEONS, dungeonId) ? getPveStage(PVE_DUNGEONS[dungeonId].stages[0]) : null;
}

export function getPveStage(stageId) {
  return Object.hasOwn(PVE_STAGES, stageId) ? PVE_STAGES[stageId] : null;
}

export function nextPveStage(stageId) {
  const stage = getPveStage(stageId);
  return stage?.next ? PVE_STAGES[stage.next] : null;
}

export function pveMapLabel(mapId) {
  for (const stage of Object.values(PVE_STAGES)) {
    if (stage.mapId === String(mapId)) {
      return { id: stage.mapId, name: stage.mapName, trait: `${PVE_DUNGEONS[stage.dungeonId].label} · 副本` };
    }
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
  const first = stage.phases?.[0] || null;
  return {
    kind: 'pve',
    dungeonId,
    stageId: stage.id,
    mapId: stage.mapId,
    mission: stage.mission,
    bossId: stage.bossId || stage.phases?.[0]?.npcId || null,
    bossName: stage.bossName || stage.phases?.[0]?.bossName || '',
    hp: stage.hp || stage.phases?.[0]?.hp || 0,
    simple: !!stage.simple,
    visual: stage.visual || first?.visual || null,
    hitRect: stage.hitRect || first?.hitRect || null,
    killRange: stage.killRange ? { ...stage.killRange } : null,
    spawn: stage.spawn || first?.spawn || null,
    playerSpawns: stage.playerSpawns ? stage.playerSpawns.map((s) => ({ ...s })) : null,
    sourceSize: stage.sourceSize ? { ...stage.sourceSize } : null,
    phases: stage.phases ? stage.phases.map((phase) => ({ ...phase })) : null,
    next: stage.next || null,
    seed,
  };
}

export function placePveEnemy(m, spawn = null) {
  const enemy = m.actors[1];
  const { width, height } = m.terrain;
  const { x: sx, y: sy } = m.pve.sourceScale;
  const targetX = clamp(Math.round(spawn ? spawn.x * sx : width * 0.78), 1, width - 2);
  const hintY = Math.max(0, Math.round((spawn?.y || 0) * sy) - 200);
  const ground = m.terrain.findGroundY(targetX, hintY, height - 1);
  [enemy.x, enemy.y] = ground.ok ? [targetX, ground.y] : m.spawnColumnLocked(1);
  enemy.facing = spawn?.direction || -1;
  enemy.direction = enemy.facing;
  enemy.vy = 0;
  enemy.falling = false;
  enemy.grounded = true;
  // 命中框来自同一份阶段定义；simple 副本仍按 visual 查表。
  enemy.hitRect = m.pve.hitRect || enemyHitRects[m.pve.visual] || null;
  enemy.slope = m.terrain.slopeAt(enemy.x, enemy.y, 22);
  m.refreshSupportLocked(enemy);
  m.syncFacingLocked();
}

/** 把玩家放到关卡定义的战术站位；未定义时沿用普通对战出生点。 */
export function placePvePlayer(m, spawn = null) {
  if (!spawn) return;
  const { width, height } = m.terrain;
  const { x: sx } = m.pve.sourceScale;
  const player = m.actors[0];
  const targetX = clamp(Math.round(spawn.x * sx), 1, width - 2);
  const ground = m.terrain.findGroundY(targetX, 0, height - 1);
  if (!ground.ok) return;  // 落点失效时保留普通对战出生点
  player.x = targetX;
  player.y = ground.y;
  player.vy = 0;
  player.falling = false;
  player.grounded = true;
  player.facing = spawn.direction || 1;
  player.direction = player.facing;
  player.slope = m.terrain.slopeAt(player.x, player.y, 22);
  m.refreshSupportLocked(player);
  m.syncFacingLocked();
}

function simplePvePlan(m, job, stage) {
  const { pve, actors: [player, enemy] } = m;
  const attackIndex = pve.attackIndex++;
  let pattern = stage.patterns[attackIndex % stage.patterns.length];
  if ((pattern.kind === 'pulse' && Math.abs(player.x - enemy.x) > pattern.range)
    || (pattern.kind === 'heal' && (pve.repaired || enemy.hp === enemy.maxHp))) {
    pattern = stage.patterns[0];
  }
  const warningX = pattern.range ? enemy.x - pattern.range : null;
  m.emit('pve_attack', {
    dungeonId: pve.dungeonId, stageId: pve.stageId, npcId: enemy.id,
    kind: pattern.kind, telegraph: pattern.telegraph, windupMs: pattern.windupMs,
    warningX, warningW: pattern.range ? pattern.range * 2 : 0,
  });
  const weapon = m.enemyWeapon();
  const [min, max] = searchAngleRange(weapon);
  const angle = clamp(pattern.angle || weapon.startAngle, min, max);
  const shot = pattern.kind === 'shot' ? solveShotInRange(
    job.shooter, job.target, job.wind, m.terrain, angle,
    Math.max(min, angle - 3), Math.min(max, angle + 3), job.maxSeconds, job.forceMax,
  ) : { angle, force: 1200, direction: enemy.facing };
  if (pattern.kind === 'shot' && attackIndex % 3 === 0) shot.force *= 0.88;
  return { ...shot, pveAction: pattern };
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
 * 预警与动作采用同一份计划，范围和坐标换算到当前引擎地图。
 */
export function createPveAiSolver(engine) {
  return (job, done) => {
    const m = engine?.match;
    if (!m?.pve) { done(null); return; }
    const stage = getPveStage(m.pve.stageId);
    if (!stage) { done(null); return; }
    if (stage.simple) { done(simplePvePlan(m, job, stage)); return; }
    const phase = m.pve.phases?.[m.pve.phaseIndex] || null;
    const patterns = phase?.patterns || stage.patterns || [];
    if (!patterns.length) { done(null); return; }
    const { pve, actors: [, enemy] } = m;
    const playerX = job.target.x;
    const scale = pve.sourceScale.x;
    const minX = stage.killRange.min * scale;
    const maxX = stage.killRange.max * scale;
    const inKillRange = playerX > minX && playerX < maxX;
    let action = inKillRange
      ? {
        kind: 'pulse', telegraph: '首领将重击黄色区域', windupMs: stage.killWindupMs,
        centerX: (minX + maxX) / 2, range: (maxX - minX) / 2, damage: BASE_HIT_DAMAGE,
      }
      : patterns[pve.attackIndex++ % patterns.length];
    // 治疗限次且满血不触发；次数在整场共享，避免治疗循环抹掉玩家进度。
    pve.healsUsed = pve.healsUsed || 0;
    if (action.kind === 'heal' && (enemy.hp >= enemy.maxHp || pve.healsUsed >= (action.maxUses || 2))) {
      action = patterns[0];
    }
    if (action.kind === 'summon' && (pve.allies?.length || 0) >= (action.maxAllies || 2)) {
      action = patterns[0];
    }
    if (action.kind === 'wall' && (pve.walls?.length || 0) > 0) {
      action = patterns[0];
    }
    if (action.kind === 'all') {
      action = { ...action, kind: 'pulse', range: 1000 * scale, damage: BASE_HIT_DAMAGE / 2 };
    }
    const center = action.centerX ?? enemy.x;
    m.emit('pve_attack', {
      dungeonId: pve.dungeonId, stageId: pve.stageId,
      npcId: enemy.id, kind: action.kind, telegraph: action.telegraph, windupMs: action.windupMs,
      warningX: action.range ? center - action.range : null, warningW: action.range ? action.range * 2 : 0,
    });
    done({
      angle: action.angle ?? 50,
      force: action.force ?? 1400,
      direction: enemy.facing,
      expected: null,
      pveAction: action,
    });
  };
}

export default {
  PVE_DUNGEON_ID, PVE_DUNGEONS, PVE_STAGES, PVE_MISSING_ASSETS,
  validatePveStart, firstPveStage, getPveStage, nextPveStage,
  pveMapLabel, isPveMap, pveEngineSetup, placePvePlayer, placePveEnemy, createPveAiSolver,
};
