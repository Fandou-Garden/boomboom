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
  BLAST_RADIUS, COUNTDOWN_SECONDS, ENERGY_MAX, ENERGY_PER_HIT,
  ENERGY_PER_VOLLEY, ENERGY_PER_HEAL, FORCE_MAX, GROUND_BOTTOM, HEAL_AMOUNT,
  HEAL_DELAY, HEALS_PER_ROUND, MAX_FLIGHT_SECONDS, PHYSICS_DT, RESOLVE_DELAY,
  SKILL_DEFS, SKILL_ORDER, SKILL_USES_PER_ROUND, STAMINA_MAX,
  THROW_ANIM_SECONDS, THROW_RELEASE_SECONDS, WORLD_WIDTH, ballFor, clamp,
} from './constants.js?v=58';
import { blastHit, launch, muzzlePoint, stepProjectile } from './physics.js?v=58';
import { resolveHitDamage, sumBoostPercent } from './damage.js?v=58';
import { makeImpact } from './json.js?v=58';

export function fireLocked(m, index, angle, force) {
  if (m.phase === 'over' || index < 0 || index > 1) return false;
  const a = m.actors[index];
  const target = m.actors[1 - index];
  if (!a || !target || !a.alive || !target.alive) return false;
  if (index === 0 && m.phase !== 'player') return false;
  if (index === 1 && m.phase !== 'enemy_aim' && m.phase !== 'enemy_move') return false;

  // 弹道方向与 facing 同源：都取「面向对手」。facing 另由
  // Match.syncFacingLocked() 每帧兜底，这里只是开火瞬间的即时保障。
  let direction = 1;
  if (target.x < a.x) direction = -1;
  a.facing = direction;
  a.aimAngle = angle;

  const weapon = m.weaponForActor(index);
  let offsets = [0];
  let scales = [1];
  let firedSkill = '';
  let waves = 1;
  const carry = index === 0 && m.carryArmed && m.canCarry;
  const pow = index === 0 && !carry && m.powSelected && m.energy >= ENERGY_MAX;
  // SOURCE: bombconfig.xml Common/Special -> BallList.xml. A normal shot uses
  // the weapon's Common ball; POW fires its Special ball. Shell count, blast
  // radius and crater all come from that BallList row. 伤害不再取 BallList 的
  // Power：普通命中统一固定 D 点，大招固定额外 +50%（见 damage.js）。
  let ball = ballFor(weapon.ballId);
  if (pow) ball = ballFor(weapon.specialBallId);
  if (carry) {
    offsets = [0];
    scales = [1];
  } else if (pow && ball.amount > 1) {
    // SOURCE: BallList Amount=3 POW balls fire the same vector sequentially;
    // every scale must be 1 (a zero-filled slice would clamp the force to 1
    // and drop the shells straight down).
    waves = ball.amount;
  } else if (index === 0 && m.selectedSkill) {
    // Gunny AddAttackSpell changes ShootCount; AddBallSpell changes BallCount.
    const { extra1 = 0, extra2 = 0, scatter = 0 } = m.skillPlayed;
    waves += extra1 + 2 * extra2;
    if (scatter) {
      offsets = SKILL_DEFS.scatter.offsets;
      scales = SKILL_DEFS.scatter.forceScales;
    }
    firedSkill = scatter ? 'scatter' : m.selectedSkill;
  }
  // 增伤技能：同一回合多个增伤按百分比相加（不叠乘）。大招的 +50% 在
  // 命中结算时与这里的百分比同池相加。
  const boostPercent = index === 0 ? sumBoostPercent(m.selectedBuffs) : 0;

  const safeForce = clamp(force, 1, FORCE_MAX);
  const baseAngle = clamp(angle, weapon.angleMin, weapon.angleMax);
  const volleyId = `${m.round}-${m.turn}-${Math.trunc(m.time * 1000)}`;
  const shots = [];
  const shells = waves * offsets.length;
  for (let i = 0; i < shells; i += 1) {
    const lane = i % offsets.length;
    const elevation = baseAngle + offsets[lane];
    const scale = scales[lane];
    const f = clamp(safeForce * scale, 1, FORCE_MAX);
    const { x: mx, y: my } = muzzlePoint(a, elevation, direction);
    const { vx, vy } = launch(f, elevation, direction);
    const p = {
      owner: index, x: mx, y: my, prevX: mx, prevY: my, vx, vy, ax: 0, ay: 0,
      age: 0, alive: true, impact: '', direction, elevation, force: f,
      trail: [{ x: mx, y: my }], volleyId, slot: i, shells,
      skill: firedSkill, weapon: weapon.id, craterArt: ball.crater,
      blastRadius: ball.radii, boostPercent,
      pow, carry: false, resolved: false,
    };
    if (carry) {
      // BallList ID=3: Crater="" — no crater; the impact translates the owner
      // to the landing point instead (no damage at all).
      p.carry = true;
      p.craterArt = '';
    }
    shots.push(p);
  }

  m.volleyWidth = offsets.length;
  const activeShots = shots.slice(0, m.volleyWidth);
  m.queuedShots = shots.slice(m.volleyWidth);
  m.volleyTotal = shots.length;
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
  a.fireTimer = THROW_ANIM_SECONDS;
  a.firePow = pow;
  m.throwRemaining = THROW_RELEASE_SECONDS;
  m.lastPower = safeForce;

  if (index === 0) {
    m.stats.playerShots += activeShots.length;
    if (carry) {
      // One fly per turn: consume the armed shot and availability.
      m.carryArmed = false;
      m.canCarry = false;
    } else if (pow) {
      m.energy = 0;
      m.powSelected = false;
    } else {
      m.energy = Math.min(ENERGY_MAX, m.energy + ENERGY_PER_VOLLEY);
      // Skill cards were already paid for (uses + stamina) when the player
      // pressed the slot; firing only clears the staging area.
      m.selectedSkill = '';
      m.selectedBuffs = [];
      m.attackStacks = 0;
    }
  } else {
    m.stats.enemyShots += activeShots.length;
  }

  // POW 生效音 039 已在选中成功时由前端播放；这里只发炮弹自己的
  // ShootSound，避免同一轮把道具音与开火音混用或重复播放。
  const fireEvent = {
    actor: index, x: a.x, y: a.y, angle: baseAngle, force: safeForce,
    pow, shells: shots.length, volleyId,
  };
  if (firedSkill) fireEvent.skill = firedSkill;
  fireEvent.weapon = weapon.id;
  if (carry) fireEvent.carry = true;
  m.emit('fire', fireEvent);
  return true;
}

export function updateFlightLocked(m, dt) {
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
      weapon: p.weapon, pow: p.pow, carry: p.carry });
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

function resolveCarryImpactLocked(m, p, ix, iy, impactType) {
  const owner = m.actors[p.owner];
  let tx = ix;
  let ty = iy;
  if (impactType === 'ground' || impactType === 'actor') {
    const length = Math.hypot(p.vx, p.vy);
    if (length > 0.0001) {
      tx -= (p.vx / length) * 5;
      ty -= (p.vy / length) * 5;
    }
  }
  const lx = Math.trunc(Math.round(clamp(tx, 70, WORLD_WIDTH - 70)));
  let landY;
  const fromY = Math.trunc(Math.max(0, Math.min(m.terrain.height - 1, ty - 8)));
  let g = m.terrain.findGroundY(lx, fromY, m.terrain.height - 1);
  if (!g.ok) g = m.terrain.findGroundY(lx, 0, m.terrain.height - 1);
  landY = g.ok ? g.y : GROUND_BOTTOM;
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
    resolveCarryImpactLocked(m, p, ix, iy, impactType);
    return;
  }
  const target = m.actors[1 - p.owner];
  const impact = makeImpact({
    x: ix, y: iy, type: impactType, owner: p.owner, shell: p.slot, shells: p.shells,
  });
  if (impactType === 'ground' || impactType === 'actor') {
    // SOURCE: BallList.xml — the crater and blast radius belong to the shell
    // (BallList Radii/Crater), not to a global POW override.
    let art = p.craterArt;
    if (!art) art = m.weaponForActor(p.owner).craterArt;
    let kind = 'medium';
    let radius = p.blastRadius;
    if (!(radius > 0)) radius = BLAST_RADIUS;
    if (radius >= 60) kind = 'large';
    const carved = m.terrain.carve(ix, iy, art, kind);
    impact.removed = carved.removed;
    impact.craterKind = kind;
    impact.craterArt = art;
    for (const a of m.actors) m.refreshSupportLocked(a);
    // SIMPLE_DAMAGE_V1：命中范围内固定 D 点伤害。增伤技能百分比相加，
    // 大招额外 +50%；没有防御/护甲/暴击/幸运/距离衰减。
    // 一颗炮弹只走一次 resolveImpactLocked（p.resolved 守卫），所以同一次
    // 命中事件只结算一次伤害，直接碰撞与爆炸不会重复扣血。
    const hit = blastHit(target, ix, iy, radius);
    const damage = hit.inRange && target.alive
      ? resolveHitDamage({ boostPercent: p.boostPercent || 0, pow: !!p.pow })
      : 0;
    impact.damage = damage;
    impact.distance = hit.distance;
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
      if (target.hp <= 0) {
        target.hp = 0;
        target.alive = false;
        target.falling = false;
        target.vy = 0;
        m.pendingWinner = p.owner;
        m.emit('sound', { name: 'death' });
      }
    }
    m.emit('sound', { name: 'explosion', weapon: p.weapon, pow: !!p.pow, carry: !!p.carry });
  } else {
    m.emit('sound', { name: 'out' });
  }
  if (p.owner === 0) {
    if (impact.damage > 0) {
      m.lastPlayerSummary = `第 ${m.round} 回合 · 命中 ${impact.damage} 伤害`;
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
    pow: p.pow, shells: p.shells, shell: p.slot, followup: true, volleyId: p.volleyId,
  };
  if (p.skill) fireEvent.skill = p.skill;
  fireEvent.weapon = p.weapon;
  m.emit('fire', fireEvent);
  return true;
}

export function finishFlightLocked(m) {
  if (m.phase !== 'flight') return;
  const next = m.queuedShots[0];
  if (next && m.actors[next.owner].alive && launchQueuedShotLocked(m)) return;
  let shotCount = m.volleyTotal;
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
  m.emit('volley-resolve', { pendingWinner: m.pendingWinner, shots: shotCount });
}

export function finishResolveLocked(m) {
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
  if (next === 0) m.round += 1;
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
    m.healsRemaining = HEALS_PER_ROUND;
    for (const id of SKILL_ORDER) m.skillUses[id] = SKILL_USES_PER_ROUND;
    m.skillPlayed = {};
    m.attackStacks = 0;
    m.selectedSkill = '';
    m.selectedBuffs = [];
    m.powSelected = false;
    m.carryArmed = false;
    m.canCarry = true;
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

export function canHealLocked(m) {
  const p = m.actors[0];
  return m.phase === 'player' && !m.charging && p.alive && m.healsRemaining > 0 && p.hp < p.maxHp;
}

export function healLocked(m) {
  if (!canHealLocked(m)) return false;
  const p = m.actors[0];
  const amount = Math.min(HEAL_AMOUNT, p.maxHp - p.hp);
  if (amount <= 0) return false;
  p.hp += amount;
  p.flash = 0.5;
  m.healsRemaining -= 1;
  m.stats.playerHeals += 1;
  m.stats.playerHealed += amount;
  m.energy = Math.min(ENERGY_MAX, m.energy + ENERGY_PER_HEAL);
  m.charging = false;
  m.moveDir = 0;
  m.phase = 'heal';
  m.timer = HEAL_DELAY;
  m.emit('heal', { amount, hp: p.hp, maxHp: p.maxHp, heals: m.healsRemaining });
  m.emit('sound', { name: 'heal' });
  return true;
}
