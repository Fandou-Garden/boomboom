/**
 * Pure-JS port of server/game/physics.go.
 *
 * C# / Go int casts truncate toward zero — every `int(...)` in the Go source
 * becomes Math.trunc here, never Math.floor. Getting this wrong flips the sign
 * of velocity components near zero and desyncs the whole determinism chain.
 */
import {
  AIR_RESIST_FACTOR, BALL_MASS, GRAVITY_FACTOR, MAP_DRAG_INDEX,
  MAP_GRAVITY, MOVE_STEP_X, PHYSICS_DT,
  WIND_FACTOR, WORLD_HEIGHT, WORLD_WIDTH,
  degToRad,
} from './constants.js?v=69';

/** Mirrors Game.Logic/Phy/Maths/EulerVector; X0 is an int in C#. */
export class Euler {
  constructor(x0 = 0, x1 = 0) {
    this.x0 = x0;
    this.x1 = x1;
    this.x2 = 0;
  }

  step(m, af, f, dt) {
    this.x2 = (f - af * this.x1) / m;
    this.x1 += this.x2 * dt;
    this.x0 = Math.trunc(this.x0 + this.x1 * dt);
  }
}

/** Exact branch shape of BaseGame.GetNextWind (comparison uses the old value). */
export function nextWind(value, target, rng) {
  const num = trunc10(value);
  let nextTarget = target;
  let next;
  if (num > nextTarget) {
    next = num - rng.randomInt(0, 11);
    if (num <= nextTarget) nextTarget = rng.randomInt(-40, 40);
  } else {
    next = num + rng.randomInt(0, 11);
    if (num >= nextTarget) nextTarget = rng.randomInt(-40, 40);
  }
  return { wind: next / 10, target: nextTarget };
}

export function trunc10(v) {
  const scaled = v * 10;
  if (scaled < 0) return Math.ceil(scaled - 1e-7);
  return Math.floor(scaled + 1e-7);
}

/** Launch: int-truncated force*cos/sin; browser Y grows down so up is negated. */
export function launch(force, elevation, direction) {
  const rad = degToRad(elevation);
  const vx = Math.trunc(force * Math.cos(rad)) * direction;
  const vy = -Math.trunc(force * Math.sin(rad));
  return { vx, vy };
}

// GamePlayer.shootPoint(): transform body-local (30,-20) to the map.
// Aim changes launch velocity; tilting the body on a slope moves the hand.
export function muzzlePoint(actor, _elevation, direction) {
  const slope = degToRad(actor.slope || 0);
  const dx = 30 * direction;
  return {
    x: actor.x + dx * Math.cos(slope) + 20 * Math.sin(slope),
    y: actor.y + dx * Math.sin(slope) - 20 * Math.cos(slope),
  };
}

export function isProjectileOut(x, y) {
  return x < -60 || x > WORLD_WIDTH + 60 || y > WORLD_HEIGHT + 80 || y < -WORLD_HEIGHT * 2;
}

export function createProjectile(overrides = {}) {
  return {
    owner: 0, x: 0, y: 0, prevX: 0, prevY: 0, vx: 0, vy: 0, ax: 0, ay: 0,
    age: 0, alive: true, impact: '', direction: 1, elevation: 0, force: 0,
    trail: [], volleyId: '', slot: 0, shells: 1, skill: '', weapon: '',
    craterArt: '', boostPercent: 0, pow: false, carry: false, resolved: false,
    ...overrides,
  };
}

// Player.cs sets a 30×30 rectangle at (-15,-20) relative to the feet.
// BombObject.MoveTo intersects it with the 6×6 shell at each sampled point.
const PLAYER_HIT_RECT = { x: -15, y: -20, w: 30, h: 30 };

export function intersectsPlayer(x, y, target) {
  const dx = Math.trunc(x) - Math.trunc(target.x);
  const dy = Math.trunc(y) - Math.trunc(target.y);
  const rect = target.hitRect || PLAYER_HIT_RECT;
  return dx > rect.x - 3 && dx < rect.x + rect.w + 3 && dy > rect.y - 3 && dy < rect.y + rect.h + 3;
}

/**
 * One 0.04 s Euler step, then BombObject.MoveTo 3 px sub-steps with a 6x6
 * terrain rectangle. Returns 'actor' | 'ground' | 'out' | ''.
 */
export function stepProjectile(p, target, terrain, wind) {
  const startX = p.x;
  const startY = p.y;
  p.prevX = startX;
  p.prevY = startY;
  const arf = MAP_DRAG_INDEX * AIR_RESIST_FACTOR;
  const gf = MAP_GRAVITY * GRAVITY_FACTOR * BALL_MASS;
  const wf = wind * WIND_FACTOR;
  p.ax = p.coasting ? 0 : (wf - arf * p.vx) / BALL_MASS;
  p.ay = p.coasting ? 0 : (gf - arf * p.vy) / BALL_MASS;
  p.vx += p.ax * PHYSICS_DT;
  p.vy += p.ay * PHYSICS_DT;
  p.x = Math.trunc(p.x + p.vx * PHYSICS_DT);
  p.y = Math.trunc(p.y + p.vy * PHYSICS_DT);
  p.age += PHYSICS_DT;

  const dx = p.x - startX;
  const dy = p.y - startY;
  const dist = Math.hypot(dx, dy);
  let substeps = Math.ceil(dist / MOVE_STEP_X);
  if (substeps < 1) substeps = 1;
  for (let i = 1; i <= substeps; i += 1) {
    const t = i / substeps;
    const x = startX + dx * t;
    const y = startY + dy * t;
    if (p.age > 0.07 && target && target.alive) {
      if (intersectsPlayer(x, y, target)) {
        p.x = x; p.y = y; p.impact = 'actor'; p.alive = false;
        return 'actor';
      }
    }
    if (terrain.isSolidRect(Math.floor(x) - 3, Math.floor(y) - 3, 6, 6)) {
      p.x = x; p.y = y; p.impact = 'ground'; p.alive = false;
      return 'ground';
    }
    if (isProjectileOut(x, y)) {
      p.x = x; p.y = y; p.impact = 'out'; p.alive = false;
      return 'out';
    }
  }
  p.x = startX + dx;
  p.y = startY + dy;
  // SimpleBomb.StartMoving: a descending guided shot gets one 150 px lock.
  if (p.guided && !p.coasting && p.vy > 0 && target?.alive) {
    const tx = target.x - p.x;
    const ty = target.y - p.y;
    const distance = Math.hypot(tx, ty);
    if (distance > 0 && distance < 150) {
      p.vx = Math.trunc(tx * 1000 / distance);
      p.vy = Math.trunc(ty * 1000 / distance);
      p.coasting = true;
    }
  }
  return '';
}

/**
 * Deterministic AI/acceptance simulator: same Euler + 3 px collision model as a
 * live shell, but never mutates terrain.
 */
export function simulateShot(originX, originY, angle, force, direction, wind, target, terrain, maxSeconds, includePath, guided = false) {
  const { vx, vy } = launch(force, angle, direction);
  const p = createProjectile({
    x: originX, y: originY, vx, vy, alive: true, direction, elevation: angle, force, guided,
  });
  const r = {
    x: 0, y: 0, impact: '', closest: Infinity, closestX: originX, closestY: originY,
    // Go leaves Path nil unless includePath; a nil slice marshals to null, so
    // the AI-plan JSON must not emit [] here.
    age: 0, path: includePath ? [{ x: originX, y: originY }] : null,
    hitActor: false, hitGround: false, outOfWorld: false,
  };
  let centerY = 0;
  if (target) {
    const rect = target.hitRect || PLAYER_HIT_RECT;
    centerY = target.y + rect.y + rect.h / 2;
  }
  const maxSteps = Math.ceil(maxSeconds / PHYSICS_DT);
  for (let step = 0; step < maxSteps && p.alive; step += 1) {
    stepProjectile(p, target, terrain, wind);
    if (target) {
      const d = Math.hypot(p.x - target.x, p.y - centerY);
      if (d < r.closest) { r.closest = d; r.closestX = p.x; r.closestY = p.y; }
    }
    if (includePath) r.path.push({ x: p.x, y: p.y });
  }
  r.x = p.x; r.y = p.y; r.impact = p.impact; r.age = p.age;
  r.hitActor = p.impact === 'actor';
  r.hitGround = p.impact === 'ground';
  r.outOfWorld = p.impact === 'out';
  return r;
}

/**
 * 溅射边界距离。SOURCE 链路：SimpleBomb.cs:89 → Map.cs:480 FindHitByHitPiont()
 * → Living.cs:780 BoundDistance()，按人物实际矩形采样（Player.cs:419 脚底相对框
 * (−15,−20,30,30)；此处 Y 向下，所以框是 x∈[X−15,X+15]、y∈[Y−20,Y+10]）。
 * 上下边每 10px 取点、左右边每 10px 取点，返回爆点到这些点的最短距离。
 * 高低差与边缘爆炸下比「脚底 y−38 当中心」更贴近原版。
 */
export function boundDistance(target, impactX, impactY) {
  const rect = target.hitRect || PLAYER_HIT_RECT;
  const x0 = Math.trunc(target.x) + rect.x;
  const y0 = Math.trunc(target.y) + rect.y;
  const x1 = x0 + rect.w;
  const y1 = y0 + rect.h;
  let best = Infinity;
  const top = (y0 - impactY) ** 2;
  const bottom = (y1 - impactY) ** 2;
  const left = (x0 - impactX) ** 2;
  const right = (x1 - impactX) ** 2;
  for (let i = x0; i <= x1; i += 10) {
    best = Math.min(best, (i - impactX) ** 2 + Math.min(top, bottom));
  }
  for (let j = y0; j <= y1; j += 10) {
    best = Math.min(best, (j - impactY) ** 2 + Math.min(left, right));
  }
  return Math.sqrt(best);
}

/**
 * 命中范围判定（SIMPLE_DAMAGE_V1）：爆点到目标矩形的边界距离小于爆炸半径
 * 才算一次**有效命中**。范围内不再按距离衰减——范围内就是固定 D 点伤害。
 * 原版的 MakeDamage / MakeCriticalDamage 公式已从运行链路移除。
 */
export function blastHit(target, impactX, impactY, radius) {
  const distance = boundDistance(target, impactX, impactY);
  return { distance, inRange: distance < radius };
}

export function blocksCrater(actor, x, y, radius, direct = false) {
  return actor.alive !== false && actor.noHole && (direct || blastHit(actor, x, y, radius).inRange);
}
