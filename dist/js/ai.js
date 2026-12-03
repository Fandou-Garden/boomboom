/** New browser-only opponent. It solves with the same physics/terrain modules. */
import { AI, CONTROLS, PHYSICS } from './config.js?v=72';

import { clamp, muzzlePoint, simulateShot } from './physics.js?v=72';
import { BASE_HIT_DAMAGE, weaponFor } from './engine/constants.js?v=69';
import { muzzlePoint as engineMuzzle, simulateShot as engineSimulate, blastHit, blocksCrater } from './engine/physics.js?v=76';
import { planVolley } from './engine/actions.js?v=76';
import { resolveHitDamage, sumBoostPercent } from './engine/damage.js?v=69';

function triangularNoise(random) {
  // Range roughly [-1, 1], denser near zero.
  return (random() + random() + random() - 1.5) / 1.5;
}

function scoreCandidate({ shooter, target, terrain, wind, angle, force, direction }) {
  const muzzle = muzzlePoint(shooter, angle, direction);
  const result = simulateShot({
    origin: { x: muzzle.x, y: muzzle.y },
    angle,
    force,
    direction,
    wind,
    target,
    terrain,
    cfg: PHYSICS,
  });
  let score = result.closest;
  if (result.impact === 'out') score += 600;
  if (!Number.isFinite(score)) score = 9999;
  return { ...result, score, angle, force, muzzle };
}

export function chooseShot({
  shooter,
  target,
  wind,
  terrain,
  random = Math.random,
  noise = true,
  cfg = AI,
  angleMin = CONTROLS.angleMin,
  angleMax = CONTROLS.angleMax,
}) {
  const direction = Math.sign(target.x - shooter.x) || 1;
  let best = { score: Infinity, angle: CONTROLS.startAngle, force: 1200 };

  for (let angle = angleMin; angle <= angleMax; angle += cfg.coarseAngleStep) {
    for (let force = 600; force <= PHYSICS.forceMax; force += cfg.coarseForceStep) {
      const result = scoreCandidate({ shooter, target, terrain, wind, angle, force, direction });
      // A tiny preference for flatter/faster shots only breaks ties.
      const adjusted = result.score + Math.abs(force - 1400) * 0.002;
      if (adjusted < best.score) best = { ...result, score: adjusted };
    }
  }

  const centerAngle = best.angle;
  const centerForce = best.force;
  for (let angle = Math.max(angleMin, centerAngle - 4); angle <= Math.min(angleMax, centerAngle + 4); angle += cfg.fineAngleStep) {
    for (let force = Math.max(300, centerForce - 100); force <= Math.min(PHYSICS.forceMax, centerForce + 100); force += cfg.fineForceStep) {
      const result = scoreCandidate({ shooter, target, terrain, wind, angle, force, direction });
      if (result.score < best.score) best = { ...result, score: result.score };
    }
  }

  let angle = best.angle;
  let force = best.force;
  if (noise) {
    angle += triangularNoise(random) * cfg.angleNoise;
    force += triangularNoise(random) * cfg.forceNoise;
  }
  angle = clamp(angle, angleMin, angleMax);
  force = clamp(force, 420, PHYSICS.forceMax);

  return {
    angle,
    force,
    direction,
    expected: best,
    solvedAngle: best.angle,
    solvedForce: best.force,
  };
}

/** Solve without the intentionally imperfect aim; used by diagnostics. */
export function solvePerfect({ shooter, target, wind, terrain, random = Math.random, angleMin, angleMax }) {
  return chooseShot({ shooter, target, wind, terrain, random, noise: false, angleMin, angleMax });
}

const MAX_DIG_SHOTS = 4;

function craterPreview(terrain, artId) {
  const image = terrain.craterArt?.[artId];
  const art = terrain.art?.[artId] ?? (image?.maskBits && {
    w: image.maskCanvas.width, h: image.maskCanvas.height, mask: image.maskBits,
  });
  if (!art) return null;
  const cuts = [];
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  return {
    cut(x, y) {
      const x0 = x - Math.trunc(art.w / 2);
      const y0 = y - Math.trunc(art.h / 2);
      cuts.push({ x0, y0 });
      left = Math.min(left, x0);
      right = Math.max(right, x0 + art.w);
      top = Math.min(top, y0);
      bottom = Math.max(bottom, y0 + art.h);
    },
    isSolidRect(x, y, w, h) {
      if (x + w <= left || x >= right || y + h <= top || y >= bottom) {
        return terrain.isSolidRect(x, y, w, h);
      }
      for (let py = y; py < y + h; py += 1) {
        for (let px = x; px < x + w; px += 1) {
          if (terrain.isSolid(px, py) && !cuts.some(({ x0, y0 }) =>
            px >= x0 && px < x0 + art.w && py >= y0 && py < y0 + art.h
              && art.mask[(py - y0) * art.w + px - x0])) return true;
        }
      }
      return false;
    },
  };
}

/**
 * Evaluate one force value with the exact live volley rules. The trajectory is
 * the AUTHORITATIVE engine path (engine/physics.js muzzlePoint + simulateShot →
 * launch/stepProjectile: 0.04 s fixed step, int truncation, 3 px sweep, 6×6
 * shell) against the same collision bitmap the worker replicates from the
 * selected map's .fore.map plus the engine's crater increments. Launch
 * parameters come from engine/actions.js#planVolley — the same base-angle
 * clamp, scatter offsets and per-shell force clamp fireLocked uses — and the
 * blast radius comes from the weapon's BALL_DEFS row (55 normal / 65 POW).
 *
 * A shot is a hit when a first-wave shell collides with the target actor, or
 * lands on terrain with the target's foot rectangle (BoundDistance) inside the
 * blast radius. 'out' (left the arena) is a miss.
 * For a blocked lane, each retry applies that lane's real crater mask to
 * a temporary collision view. The actors and wind stay at their current values.
 */
export function evaluateVolleyForForce({
  shooter,
  target,
  wind,
  terrain,
  angle,
  force,
  skill = null,
  buffs = [],
  angleMin,
  angleMax,
  pow = false,
  weapon: weaponId = null,
  carry = false,
  ballSkill = null,
  guided = false,
  selectedSkill = null,
  skillPlayed = null,
  predictDig = false,
  cfg = PHYSICS,
}) {
  const direction = Math.sign(target.x - shooter.x) || 1;
  const definition = weaponFor(weaponId);
  const weapon = angleMin == null && angleMax == null ? definition : {
    ...definition,
    angleMin: angleMin ?? definition.angleMin,
    angleMax: angleMax ?? definition.angleMax,
  };
  const plan = planVolley({
    angle, force, weapon, pow: pow && !carry && !ballSkill, carry, ballSkill,
    selectedSkill: selectedSkill ?? skill ?? '',
    skillPlayed: skillPlayed ?? (skill ? { [skill]: 1 } : {}),
  });
  const hitDamage = ballSkill === 'frost' || target.frostTurns != null ? 0 : resolveHitDamage({
    base: guided ? BASE_HIT_DAMAGE / 2 : BASE_HIT_DAMAGE, boostPercent: sumBoostPercent(buffs), pow: pow && !ballSkill,
  });
  const maxSeconds = cfg.maxFlightSeconds ?? PHYSICS.maxFlightSeconds;
  let closest = Infinity;
  let best = null;

  for (const { elevation, force: shellForce } of plan.lanes) {
    const hand = engineMuzzle(shooter, elevation, direction);
    let dug = null;
    for (let shot = 1; shot <= MAX_DIG_SHOTS; shot += 1) {
      const result = engineSimulate(hand.x, hand.y, elevation, shellForce, direction, wind, target, dug ?? terrain, maxSeconds, false, guided && ballSkill !== 'frost');
      const x = Math.trunc(result.x);
      const y = Math.trunc(result.y);
      const direct = !carry && result.hitActor;
      const splash = !carry && result.hitGround && target.alive && blastHit(target, x, y, plan.ball.radii).inRange;
      const kind = direct ? 'direct' : splash ? 'splash' : null;
      const rank = kind ? (MAX_DIG_SHOTS - shot) * 2 + (direct ? 2 : 1) : 0;
      if (!best || rank > best.rank || (rank === best.rank && result.closest < best.result.closest)) {
        best = { rank, result, x, y, kind, shotsToHit: kind ? shot : null };
      }
      closest = Math.min(closest, result.closest);
      if (kind || !predictDig || carry || !result.hitGround || !target.alive || shot === MAX_DIG_SHOTS) break;
      if (blocksCrater(shooter, x, y, plan.ball.radii) || blocksCrater(target, x, y, plan.ball.radii)) break;

      dug ??= craterPreview(terrain, plan.ball.crater);
      if (!dug) break;
      dug.cut(x, y);
      if (dug.isSolidRect(Math.floor(result.x) - 3, Math.floor(result.y) - 3, 6, 6)) break;
      const lostSupport = [shooter, target].some((actor) => {
        const ax = Math.trunc(actor.x), ay = Math.trunc(actor.y);
        return terrain.isSolidRect(ax, ay, 1, 1) && !dug.isSolidRect(ax, ay, 1, 8);
      });
      if (lostSupport) break;
    }
  }

  const hitType = best.kind;
  return {
    hit: hitType !== null,
    hitType,
    direct: hitType === 'direct',
    splash: hitType === 'splash',
    shotsToHit: best.shotsToHit,
    damage: hitType ? hitDamage : 0,
    impact: best.result.impact,
    impactX: best.x,
    impactY: best.y,
    closest,
    result: best.result,
    shells: plan.shellCount,
  };
}

/**
 * NEW browser-only aid: fixed angle, exact live volley physics, force sweep
 * from minimum to maximum whole-percent values. It does not choose an angle.
 * When a contiguous verified hit interval exists, the returned point is its
 * centre; the point is evaluated again before being returned as reachable.
 */
export function solveForceForAngle({
  shooter,
  target,
  wind,
  terrain,
  angle,
  skill = null,
  buffs = [],
  angleMin,
  angleMax,
  pow = false,
  carry = false,
  ballSkill = null,
  guided = false,
  weapon = null,
  selectedSkill = null,
  skillPlayed = null,
  cfg = PHYSICS,
}) {
  const direction = Math.sign(target.x - shooter.x) || 1;
  const minPct = clamp(Math.ceil(CONTROLS.minFireForce / cfg.forceMax * 100), 1, 100);
  let bestMiss = null;
  for (const predictDig of [false, true]) {
    if (predictDig && (carry || ballSkill === 'frost' || (!terrain.art && !terrain.craterArt))) break;
    const evals = [];
    let bestRun = null;
    let run = null;
    for (let pct = minPct; pct <= 100; pct += 1) {
      const force = pct / 100 * cfg.forceMax;
      const { hitType, shotsToHit, damage, impact, impactX, impactY, closest, shells } = evaluateVolleyForForce({
        shooter, target, wind, terrain, angle, force, skill,
        buffs, angleMin, angleMax, pow, carry, ballSkill, guided, weapon, selectedSkill, skillPlayed, predictDig, cfg,
      });
      const item = { pct, force, hitType, shotsToHit, damage, impact, impactX, impactY, closest, shells };
      evals.push(item);
      if (!predictDig && (!bestMiss || closest < bestMiss.closest)) bestMiss = item;

      if (!hitType) {
        run = null;
        continue;
      }
      if (run?.kind !== hitType || run?.shotsToHit !== shotsToHit) {
        run = { kind: hitType, shotsToHit, first: pct, last: pct };
      }
      run.last = pct;
      const rank = (MAX_DIG_SHOTS - shotsToHit) * 200 + (hitType === 'direct' ? 100 : 0) + run.last - run.first;
      if (!bestRun || rank > bestRun.rank) bestRun = { ...run, rank };
    }
    if (bestRun) {
      const pct = Math.round((bestRun.first + bestRun.last) / 2);
      return {
        reachable: true,
        verified: true,
        ...evals[pct - minPct],
        range: { minPct: bestRun.first, maxPct: bestRun.last },
        angle, direction,
      };
    }
  }

  return {
    reachable: false,
    verified: true,
    force: null,
    pct: null,
    range: null,
    closest: bestMiss?.closest ?? Infinity,
    impact: bestMiss?.impact ?? null,
    hitType: null,
    angle,
    direction,
  };
}
