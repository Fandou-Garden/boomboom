/**
 * Pure-JS port of server/game/actions.go — one volley's whole life:
 * fireLocked -> updateFlightLocked -> resolveImpactLocked -> queued shells ->
 * finishFlightLocked -> finishResolveLocked -> next turn. Also carries the
 * heal action.
 *
 * All functions take the Match instance as `m`; they are plain functions
 * (rather than methods) so the state lives in one class and the actions stay
 * readable next to their Go counterparts.
 */
import {
  BASE_HIT_DAMAGE, BLAST_RADIUS, COUNTDOWN_SECONDS, DRAFT_INTERVAL, DRAFT_SKILLS, ENERGY_MAX, ENERGY_PER_HIT,
  ENERGY_PER_VOLLEY, FORCE_MAX, GUARDIAN_ANGEL,
  HEAL_DELAY, MAX_FLIGHT_SECONDS, PHYSICS_DT, RESOLVE_DELAY,
  SKILL_DEFS, STAMINA_MAX,
  THROW_ANIM_SECONDS, THROW_RELEASE_SECONDS, ballFor, clamp,
} from './constants.js?v=80';
import { blastHit, blocksCrater, launch, muzzlePoint, stepProjectile } from './physics.js?v=76';
import { resolveHitDamage, sumBoostPercent } from './damage.js?v=69';
import { makeImpact } from './json.js?v=65';

/**
 * One volley's launch plan, shared by fireLocked() and the player-facing
 * force recommendation (dist/js/ai.js) so both clamp identically:
 *   1. clamp the BASE angle to the weapon's player range;
 *   2. add each lane's scatter offset AFTER that clamp (no re-clamp per shell);
 *   3. clamp every shell's force (safeForce × lane scale) to 1..FORCE_MAX.
 * Ball radius/crater come from the same BALL_DEFS row (Common, or Special for POW).
 */
export function planVolley({ angle, force, weapon, selectedSkill = '', skillPlayed = {}, pow = false, carry = false, ballSkill = null }) {
  const cure = ballSkill === 'cure';
  const ball = ballFor(cure ? GUARDIAN_ANGEL.ballId
    : carry ? 3 : DRAFT_SKILLS[ballSkill]?.ballId ?? (pow ? weapon.specialBallId : weapon.ballId));
  let offsets = [0];
  let scales = [1];
  let firedSkill = '';
  let waves = 1;
  if (pow && ball.amount > 1) {
    // SOURCE: BallList Amount=3 POW balls fire the same vector sequentially.
    waves = ball.amount;
  } else if (!carry && !cure && selectedSkill) {
    // Gunny AddAttackSpell changes ShootCount; AddBallSpell changes BallCount.
    const { extra1 = 0, extra2 = 0, scatter = 0 } = skillPlayed;
    waves += extra1 + 2 * extra2;
    if (scatter) {
      offsets = SKILL_DEFS.scatter.offsets;
      scales = SKILL_DEFS.scatter.forceScales;
    }
    firedSkill = scatter ? 'scatter' : selectedSkill;
  }
  const safeForce = clamp(force, 1, FORCE_MAX);
  const baseAngle = clamp(angle, weapon.angleMin, weapon.angleMax);
  // Every wave reuses these vectors. Recommendations only simulate the first one.
  const lanes = offsets.map((offset, i) => ({
    elevation: baseAngle + offset,
    force: clamp(safeForce * scales[i], 1, FORCE_MAX),
  }));
  return { ball, firedSkill, safeForce, baseAngle, lanes, shellCount: waves * lanes.length };
}

export function fireLocked(m, index, angle, force, holdSeconds = 0) {
  if (m.phase === 'over' || index < 0 || index > 1) return false;
  const a = m.actors[index];
  const target = m.actors[1 - index];
  if (!a || !target || !a.alive || !target.alive) return false;
  if (index === 0 && m.phase !== 'player') return false;
  if (index === 1 && m.phase !== 'enemy_aim' && m.phase !== 'enemy_move') return false;

  // 弹道方向与 facing 同源：都取「面向对手」。facing 另由
  // Match.syncFacingLocked() 每帧兜底，这里只是开火瞬间的即时保障。
  let direction = 1;
  if ((index === 0 ? target : m.enemyTargetLocked()).x < a.x) direction = -1;
  a.facing = direction;
  const weapon = m.weaponForActor(index);
  const carry = index === 0 && m.carryArmed && m.canCarry;
  const ballSkill = index === 0 ? m.ballSkill : m.aiPlan?.pveAction?.ballSkill ?? null;
  const guided = index === 0 && m.guided && !carry && ballSkill !== 'frost' && ballSkill !== 'cure';
  const pow = index === 0 && !carry && !ballSkill && m.powSelected && m.energy >= ENERGY_MAX;
  // SOURCE: bombconfig.xml Common/Special -> BallList.xml. A normal shot uses
  // the weapon's Common ball; POW fires its Special ball. Shell count, blast
  // radius and crater all come from that BallList row (see planVolley).
  // 伤害不再取 BallList 的 Power：普通命中统一固定 D 点，大招固定额外 +50%。
  const plan = planVolley({
    angle, force, weapon, pow, carry, ballSkill,
    selectedSkill: index === 0 ? (m.selectedSkill || '') : '',
    skillPlayed: m.skillPlayed,
  });
  const { ball, firedSkill, safeForce, baseAngle, lanes, shellCount } = plan;
  a.aimAngle = baseAngle;
  // 增伤技能：同一回合多个增伤按百分比相加（不叠乘）。大招的 +50% 在
  // 命中结算时与这里的百分比同池相加。
  const boostPercent = index === 0 ? sumBoostPercent(m.selectedBuffs) : 0;

  const volleyId = `${m.round}-${m.turn}-${Math.trunc(m.time * 1000)}`;
  const shots = [];
  for (let i = 0; i < shellCount; i += 1) {
    const { elevation, force: f } = lanes[i % lanes.length];
    const { x: mx, y: my } = muzzlePoint(a, elevation, direction);
    const { vx, vy } = launch(f, elevation, direction);
    const p = {
      owner: index, x: mx, y: my, prevX: mx, prevY: my, vx, vy, ax: 0, ay: 0,
      age: 0, alive: true, impact: '', direction, elevation, force: f,
      trail: [{ x: mx, y: my }], volleyId, slot: i, shells: shellCount,
      skill: firedSkill, weapon: weapon.id, craterArt: ball.crater,
      blastRadius: ball.radii, boostPercent,
      pow, carry: false, resolved: false, ballSkill, guided,
    };
    if (carry) {
      // BallList ID=3: Crater="" — no crater; the impact translates the owner
      // to the landing point instead (no damage at all).
      p.carry = true;
      p.craterArt = '';
    }
    shots.push(p);
  }

  m.volleyWidth = lanes.length;
  const activeShots = shots.slice(0, m.volleyWidth);
  m.queuedShots = shots.slice(m.volleyWidth);
  m.volleyTotal = shots.length;
  m.volleyDamage = 0;
  m.volleyStatus = null;
  m.shots = activeShots;
  m.shot = activeShots[0];
  m.phase = 'flight';
  m.timer = 0;
  m.flightAccumulator = 0;
  m.pendingWinner = null;
  m.charging = false;
  m.force = 0;
  m.chargeElapsed = 0;
  m.moveDir = 0;
  a.walkDirection = 0;
  a.fireTimer = THROW_ANIM_SECONDS + holdSeconds;
  a.firePow = pow;
  m.throwRemaining = THROW_RELEASE_SECONDS + holdSeconds;
  m.lastPower = safeForce;

  if (index === 0) {
    m.stats.playerShots += activeShots.length;
    m.ballSkill = null;
    m.guided = false;
    if (carry) {
      // One fly per turn: consume the armed shot and availability.
      m.carryArmed = false;
      m.canCarry = false;
      // 抽到后整局拥有：飞行道具每次可用，只受回合一次限制，不扣库存。
    } else if (pow) {
      m.energy = 0;
      m.powSelected = false;
    } else if (ballSkill !== 'cure') {
      m.energy = Math.min(ENERGY_MAX, m.energy + ENERGY_PER_VOLLEY);
      // 点亮后持续拥有：出手不清空技能，玩家可再次点击取消。
    }
  } else {
    m.stats.enemyShots += activeShots.length;
  }

  // POW 生效音 039 已在选中成功时由前端播放；这里只发炮弹自己的
  // ShootSound，避免同一轮把道具音与开火音混用或重复播放。
  const fireEvent = {
    actor: index, x: a.x, y: a.y, angle: baseAngle, force: safeForce,
    pow, shells: shots.length, volleyId, direction,
  };
  if (firedSkill) fireEvent.skill = firedSkill;
  fireEvent.weapon = weapon.id;
  if (carry) fireEvent.carry = true;
  if (ballSkill === 'cure') fireEvent.ballSkill = ballSkill;
  m.emit('fire', fireEvent);
  return true;
}

export function updateFlightLocked(m, dt) {
  if (m.pendingWinner !== null) {
    finishFlightLocked(m);
    return;
  }
  // ShootBombAction.executeImp adds the physical bomb after the throw finishes.
  // Spend only the remainder of this tick on flight, including follow-up volleys.
  if (m.throwRemaining > 0) {
    const wait = Math.min(dt, m.throwRemaining);
    m.throwRemaining -= wait;
    dt -= wait;
    if (m.throwRemaining > 1e-9) return;
    m.throwRemaining = 0;
    const p = m.shots[0];
    m.emit('sound', { name: 'fire', actor: p.owner, angle: m.actors[p.owner].aimAngle,
      weapon: p.weapon, pow: p.pow, carry: p.carry, ballSkill: p.ballSkill });
  }
  m.flightAccumulator += dt;
  let steps = 0;
  while (m.flightAccumulator >= PHYSICS_DT && steps < 8) {
    m.flightAccumulator -= PHYSICS_DT;
    steps += 1;
    for (const p of m.shots) {
      if (!p || !p.alive) continue;
      const target = m.actors[1 - p.owner];
      stepProjectile(p, target, m.terrain, m.wind);
      const last = p.trail[p.trail.length - 1];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 2) {
        if (p.trail.length < 600) p.trail.push({ x: p.x, y: p.y });
      }
      if (!p.alive) {
        resolveImpactLocked(m, p);
      } else if (p.age >= MAX_FLIGHT_SECONDS) {
        p.alive = false;
        p.impact = 'out';
        resolveImpactLocked(m, p);
      }
      if (m.pendingWinner !== null) {
        finishFlightLocked(m);
        return;
      }
    }
  }

  let alive = false;
  for (const p of m.shots) {
    if (p && p.alive) {
      alive = true;
      m.shot = p;
      break;
    }
  }
  if (!alive) finishFlightLocked(m);
}

function resolveCarryImpactLocked(m, p, ix, iy) {
  const owner = m.actors[p.owner];
  let tx = ix;
  let ty = iy;
  const length = Math.hypot(p.vx, p.vy);
  if (length > 0.0001) {
    tx -= (p.vx / length) * 5;
    ty -= (p.vy / length) * 5;
  }
  const lx = Math.round(clamp(tx, 0, m.terrain.width - 1));
  const fromY = Math.trunc(Math.max(0, Math.min(m.terrain.height - 1, ty - 8)));
  const g = m.terrain.findGroundY(lx, fromY, m.terrain.height - 1);
  const landY = g.ok ? g.y : ty;
  if (owner && owner.alive) {
    owner.x = lx;
    owner.y = landY;
    owner.vy = 0;
    owner.falling = false;
    owner.grounded = true;
    owner.slope = m.terrain.slopeAt(owner.x, owner.y, 22);
    owner.walkDirection = 0;
    owner.walkAccum = 0;
    m.refreshSupportLocked(owner);
  }
  const impact = makeImpact({ x: lx, y: landY, type: 'carry', owner: p.owner, shell: p.slot, shells: p.shells });
  m.lastImpact = impact;
  if (p.owner === 0) m.lastPlayerSummary = `第 ${m.round} 回合 · 传送到落点`;
  m.emit('translate', { actor: p.owner, x: lx, y: landY, shell: p.slot });
  // SOURCE: SimpleBomb.bomb() → BallList ID=3 BombSound="096"（飞行弹是
  // Bomb.FLY_BOMB=3，不是道具模板 10016）。仍发 sound 事件保持事件序列与
  // parity/服务端一致，采样用这颗弹自己的命中音，不再是 039 道具音。
  // 传送（TRANSLATE / __transmit）在原版无独立音效，落点只有这一次爆炸音。
  m.emit('sound', { name: 'explosion', carry: true });
  m.emit('impact', impact);
}

export function resolveImpactLocked(m, p) {
  if (!p || p.resolved) return;
  p.resolved = true;
  let impactType = p.impact;
  if (impactType === '') impactType = 'out';
  const ix = Math.trunc(p.x);
  const iy = Math.trunc(p.y);
  p.x = ix;
  p.y = iy;
  if (p.carry) {
    // SimpleBomb.FlyoutMap only emits FLY_OUT. Translation is a landed bomb action.
    if (impactType !== 'out' && iy > 10 && p.age > PHYSICS_DT) {
      resolveCarryImpactLocked(m, p, ix, iy);
      return;
    }
    impactType = 'out';
  }
  const target = m.actors[1 - p.owner];
  const impact = makeImpact({
    x: ix, y: iy, type: impactType, owner: p.owner, shell: p.slot, shells: p.shells,
  });
  if (p.ballSkill === 'cure') {
    // SimpleBomb.CURE and Map.FindHitByHitPiont use the living's bounds.
    // BoomBoom has a single friendly player, so the heal targets the shooter.
    const player = m.actors[0];
    const hp = player.hp;
    if (p.owner === 0 && player.alive && (impactType === 'ground' || impactType === 'actor')) {
      const hit = blastHit(player, ix, iy, p.blastRadius);
      impact.distance = hit.distance;
      if (hit.inRange) recoverHealthLocked(m, m.deputyWeapon.healAmount, true, m.deputyWeapon.id);
    }
    impact.ballSkill = 'cure';
    impact.healed = player.hp - hp;
    m.lastPlayerSummary = impact.healed > 0 ? `治疗弹 · 回复 ${impact.healed} 生命` : '治疗弹 · 无生命回复';
    m.lastImpact = impact;
    m.emit('impact', impact);
    if (impactType === 'out') m.emit('sound', { name: 'out' });
    return;
  }
  if (impactType === 'ground' || impactType === 'actor') {
    // SOURCE: BallList.xml — the crater and blast radius belong to the shell
    // (BallList Radii/Crater), not to a global POW override.
    let art = p.craterArt;
    if (!art) art = m.weaponForActor(p.owner).craterArt;
    let kind = 'medium';
    let radius = p.blastRadius;
    if (!(radius > 0)) radius = BLAST_RADIUS;
    if (radius >= 60) kind = 'large';
    const hit = blastHit(target, ix, iy, radius);
    const hitsTarget = target.alive && (impactType === 'actor' || hit.inRange);
    // SimpleBomb.BombImp: NoHole belongs to a living actor inside the blast.
    const protectedGround = m.actors.some((actor) =>
      blocksCrater(actor, ix, iy, radius, actor === target && impactType === 'actor'));
    // 啵咕王城整局免坑：dead 层是不可挖实体地形，双方命中只结算伤害不改位图。
    // 简单副本仍保留各自的挖坑玩法。
    const noCrater = m.pve?.dungeonId === 'gulu-kingdom' || protectedGround;
    if (p.ballSkill !== 'frost' && !noCrater) impact.removed = m.terrain.carve(ix, iy, art, kind).removed;
    if (noCrater) impact.noHole = true;
    impact.craterKind = kind;
    impact.craterArt = art;
    for (const a of m.actors) m.refreshSupportLocked(a);
    // SIMPLE_DAMAGE_V1：命中范围内固定 D 点伤害。增伤技能百分比相加，
    // 大招额外 +50%；没有防御/护甲/暴击/幸运/距离衰减。
    // 一颗炮弹只走一次 resolveImpactLocked（p.resolved 守卫），所以同一次
    // 命中事件只结算一次伤害，直接碰撞与爆炸不会重复扣血。
    let damage = 0;
    if (hitsTarget && p.ballSkill === 'frost') {
      target.frostTurns = 2;
      impact.status = 'frozen';
    } else if (hitsTarget) {
      target.hiddenTurns = 0;
      if (target.frostTurns != null) {
        target.frostTurns = null;
        impact.status = 'thawed';
      } else {
        damage = resolveHitDamage({ base: p.guided ? BASE_HIT_DAMAGE / 2 : BASE_HIT_DAMAGE, boostPercent: p.boostPercent || 0, pow: !!p.pow });
      }
    }
    if (p.ballSkill) impact.ballSkill = p.ballSkill;
    if (impact.status) m.volleyStatus = impact.status;
    impact.damage = damage;
    impact.distance = hit.distance;
    m.volleyDamage += damage;
    // 副本附属实体（随从/护墙）走同一份 blastHit 判定，但不占用 actors 槽位。
    if (p.owner === 0 && m.pve && radius > 0) {
      for (const extra of [...(m.pve.allies || []), ...(m.pve.walls || [])]) {
        if (!extra.alive || !blastHit(extra, ix, iy, radius).inRange) continue;
        extra.hp -= damage || BASE_HIT_DAMAGE;
        extra.flash = 1;
        m.emit('pve_extra_hit', { id: extra.id, hp: Math.max(0, extra.hp) });
        if (extra.hp <= 0) {
          extra.alive = false;
          m.emit('pve_extra_destroyed', { id: extra.id, kind: m.pve.walls?.includes(extra) ? 'wall' : 'ally' });
        }
      }
      if (m.pve.allies) m.pve.allies = m.pve.allies.filter((a) => a.alive);
      if (m.pve.walls) m.pve.walls = m.pve.walls.filter((w) => w.alive);
    }
    if (damage > 0 && target.alive) {
      target.hp -= damage;
      target.flash = 1;
      target.hurtTimer = 0.5;
      if (p.owner === 0) {
        m.stats.playerHits += 1;
        m.stats.playerDamageDealt += damage;
        m.energy = Math.min(ENERGY_MAX, m.energy + ENERGY_PER_HIT);
      } else {
        m.stats.enemyHits += 1;
        m.stats.playerDamageTaken += damage;
      }
      // SOURCE: the original Flash build has no standalone "hit" SoundID —
      // the explosion sample IS the hit feedback. The old browser-only synth
      // chime was invented and is deliberately removed.
      if (target.hp <= 0) m.defeatLocked(target);
    }
    m.emit('sound', { name: 'explosion', weapon: p.weapon, pow: !!p.pow, carry: !!p.carry });
  } else {
    m.emit('sound', { name: 'out' });
  }
  if (p.owner === 0 && !target.fellOut) {
    if (m.volleyDamage > 0) {
      m.lastPlayerSummary = `第 ${m.round} 回合 · 命中 ${m.volleyDamage} 伤害`;
    } else if (m.volleyStatus) {
      m.lastPlayerSummary = m.volleyStatus === 'frozen' ? '冰弹命中 · 对手冻结' : '命中 · 冰冻已解除';
    } else {
      m.lastPlayerSummary = `第 ${m.round} 回合 · 未命中`;
    }
  }
  m.lastImpact = impact;
  m.emit('impact', impact);
}

export function launchQueuedShotLocked(m) {
  if (!m.queuedShots.length) return false;
  m.shots = m.queuedShots.splice(0, m.volleyWidth);
  const p = m.shots[0];
  m.actors[p.owner].fireTimer = THROW_ANIM_SECONDS;
  m.actors[p.owner].firePow = p.pow;
  m.throwRemaining = THROW_RELEASE_SECONDS;
  m.shot = p;
  m.phase = 'flight';
  m.timer = 0;
  m.flightAccumulator = 0;
  if (p.owner === 0) m.stats.playerShots += m.shots.length;
  else m.stats.enemyShots += m.shots.length;
  const fireEvent = {
    actor: p.owner, x: p.x, y: p.y, angle: p.elevation, force: p.force,
    pow: p.pow, shells: p.shells, shell: p.slot, followup: true, volleyId: p.volleyId, direction: p.direction,
  };
  if (p.skill) fireEvent.skill = p.skill;
  fireEvent.weapon = p.weapon;
  m.emit('fire', fireEvent);
  return true;
}

export function finishFlightLocked(m) {
  if (m.phase !== 'flight') return;
  const next = m.queuedShots[0];
  if (m.pendingWinner === null && next && m.actors.every((actor) => actor.alive) && launchQueuedShotLocked(m)) return;
  if (m.pendingWinner !== null) for (const actor of m.actors) actor.fireTimer = 0;
  let shotCount = m.volleyTotal - m.queuedShots.length;
  if (shotCount === 0) shotCount = m.shots.length;
  m.shot = null;
  m.shots = [];
  m.queuedShots = [];
  m.volleyTotal = 0;
  m.flightAccumulator = 0;
  m.phase = 'resolve';
  m.timer = RESOLVE_DELAY;
  m.refreshSupportLocked(m.actors[0]);
  m.refreshSupportLocked(m.actors[1]);
  const event = { pendingWinner: m.pendingWinner, shots: shotCount, damage: m.volleyDamage };
  if (m.volleyStatus) event.status = m.volleyStatus;
  m.emit('volley-resolve', event);
}

export function finishResolveLocked(m) {
  // 副本中间关只转场，不写 winner，避免误触发最终结算。
  if (m.pve?.stageCleared) {
    m.phase = 'over';
    m.timer = 0;
    m.countdown = 0;
    m.showCountdown = false;
    return;
  }
  if (m.pve && m.pendingWinner === 0 && m.actors[0].alive && m.advancePveLocked()) return;
  if (m.pendingWinner !== null) {
    m.winner = m.pendingWinner;
    m.phase = 'over';
    m.timer = 0;
    m.countdown = 0;
    m.showCountdown = false;
    m.emit('gameover', { winner: m.winner });
    return;
  }
  if (!m.actors[0].alive || !m.actors[1].alive) {
    if (m.actors[0].alive) m.winner = 0;
    else if (m.actors[1].alive) m.winner = 1;
    m.phase = 'over';
    m.emit('gameover', { winner: m.winner });
    return;
  }
  const next = 1 - m.turn;
  if (next === 0) {
    if (m.round % DRAFT_INTERVAL === 0 && m.beginDraftLocked()) return;
    m.round += 1;
  }
  beginTurnLocked(m, next, true);
}

export function beginTurnLocked(m, index, rollWind) {
  m.turn = index;
  m.force = 0;
  m.charging = false;
  m.chargeElapsed = 0;
  m.moveDir = 0;
  m.aiPlan = null;
  m.aiMoveTarget = 0;
  m.shots = [];
  m.shot = null;
  for (const a of m.actors) {
    a.walkDirection = 0;
    a.walkAccum = 0;
    m.refreshSupportLocked(a);
    if (a.alive && !a.falling) a.slope = m.terrain.slopeAt(a.x, a.y, 22);
  }
  // 换回合时立刻按双方当前位置重算朝向，与 Match.syncFacingLocked() 同源。
  m.syncFacingLocked?.();
  const actor = m.actors[index];
  actor.noHole = false;
  actor.hiddenTurns = Math.max(0, (actor.hiddenTurns || 0) - 1);
  if (actor.frostTurns != null) {
    actor.frostTurns -= 1;
    if (actor.frostTurns >= 0) {
      m.phase = 'resolve';
      m.timer = HEAL_DELAY;
      m.countdown = 0;
      m.showCountdown = false;
      m.emit('toast', { text: index === 0 ? '冰冻中，本回合跳过' : '对手冰冻，跳过行动' });
      return;
    }
    actor.frostTurns = null;
  }
  m.previousWind = m.wind;
  if (rollWind && !m.fixedWind) {
    const next = m.nextWind();
    m.wind = next.wind;
    m.windTarget = next.target;
    m.emit('wind', { wind: m.wind, label: m.windLabel() });
  }
  if (index === 0) {
    m.phase = 'player';
    m.timer = 0;
    // 副本随从/护墙的回合推进：随从压制玩家，护墙按剩余回合衰减。
    if (m.pve?.allies?.length) {
      for (const ally of m.pve.allies) {
        if (!ally.alive || !m.actors[0].alive) continue;
        if (Math.abs(m.actors[0].x - ally.x) < 340) {
          const damage = Math.min(m.actors[0].hp, 160);
          m.actors[0].hp -= damage;
          m.actors[0].flash = 1;
          m.stats.playerDamageTaken += damage;
          m.emit('toast', { text: `${ally.name} 压制 · 受到 ${damage} 伤害`, alert: true });
          if (m.actors[0].hp <= 0) m.defeatLocked(m.actors[0]);
        }
      }
    }
    if (m.pve?.walls?.length) {
      m.pve.walls = m.pve.walls.filter((wall) => {
        wall.life -= 1;
        if (wall.life <= 0) m.emit('pve_wall_expired', { id: wall.id });
        return wall.life > 0 && wall.alive;
      });
    }
    m.refreshSkillUsesLocked();
    m.skillPlayed = {};
    // 点亮后持续拥有：回合切换不清空技能选择。
    m.powSelected = false;
    m.carryArmed = false;
    m.canCarry = !!m.pve || (m.draftInventory.carry || 0) > 0;
    m.ballSkill = null;
    m.guided = false;
    // Every player turn starts with the full pool (2000). It is not a
    // carry-over resource: adding a slice per turn made the number drift up
    // over a long match, so the turn start now resets instead of accumulating.
    m.stamina = STAMINA_MAX;
    const pw = m.playerWeapon();
    m.angle = clamp(m.angle, pw.angleMin, pw.angleMax);
    m.actors[0].aimAngle = m.angle;
    m.actors[0].weapon = pw.id;
    m.actors[1].weapon = m.enemyWeapon().id;
    m.countdown = COUNTDOWN_SECONDS;
    m.showCountdown = m.countdownEnabled !== false;
    m.emit('turn', { turn: 0, round: m.round });
    m.emit('toast', { text: '你的回合：瞄准、蓄力、开炮' });
  } else {
    m.phase = 'enemy_move';
    m.timer = 0.72;
    m.aiMoveTarget = m.chooseEnemyMoveTargetLocked();
    m.enemyAimAngle = m.actors[1].aimAngle;
    m.emit('turn', { turn: 1, round: m.round });
    m.emit('toast', { text: '电脑的回合' });
  }
  m.showCountdown = m.countdownEnabled !== false;
}

export function recoverHealthLocked(m, requested, consumesTurn, deputyWeaponId = null) {
  const p = m.actors[0];
  const amount = Math.min(requested, p.maxHp - p.hp);
  if (amount <= 0) return false;
  p.hp += amount;
  p.flash = 0.5;
  m.stats.playerHeals += 1;
  m.stats.playerHealed += amount;
  const event = { amount, hp: p.hp, maxHp: p.maxHp, heals: m.healsRemaining };
  if (!consumesTurn) event.consumesTurn = false;
  if (deputyWeaponId) event.deputyWeaponId = deputyWeaponId;
  m.emit('heal', event);
  // The attack's BallList impact sample is separate from the item-use cue.
  if (!deputyWeaponId) m.emit('sound', { name: 'heal' });
  return true;
}

export function armDeputyLocked(m) {
  const weapon = m.deputyWeapon;
  const player = m.actors[0];
  if (!weapon || m.phase !== 'player' || !player.alive || player.falling
      || m.healsRemaining <= 0 || m.stamina < weapon.staminaCost
      || m.ballSkill || m.carryArmed || m.powSelected || m.guided) return false;
  // Player.UseSecondWeapon consumes a use and Property4 at selection time.
  m.healsRemaining -= 1;
  m.stamina -= weapon.staminaCost;
  m.ballSkill = 'cure';
  m.emit('toast', { text: `${weapon.label}已装填 · 轻蓄力打向自己脚边` });
  m.emit('sound', { name: 'skill-use' });
  return true;
}
