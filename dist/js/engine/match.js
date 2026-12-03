/**
 * Pure-JS port of server/game/match.go — the authoritative duel state machine.
 *
 * One behavior change is forced by the browser: Go charges from time.Now(), JS
 * has no wall clock inside the engine, so the constructor takes a `clock`
 * (seconds). The standalone adapter passes performance.now()/1000; tests can
 * pass a fake clock. Everything else is a straight port.
 */
import {
  ACTOR_WIDTH, ATTACK, BASE_DAMAGE, BASE_GUARD, CHARGE_RELEASE_HOLD_SECONDS, CHARGE_RELEASE_TOLERANCE, CHARGE_SWEEP_SECONDS, COUNTDOWN_SECONDS,
  DAMAGE_PLUS, DEFENCE, ENEMY_AIM_SECONDS, ENEMY_MAX_HP, ENEMY_MOVE_SECONDS, ENEMY_NAME,
  DRAFT_ROUNDS, DRAFT_SECONDS, DRAFT_SKILLS, ENERGY_MAX,
  ENEMY_MOVE_SPEED, ENEMY_THINK_SECONDS, FIXED_WIND, FALL_GRAVITY, FALL_MAX_SPEED,
  FORCE_MAX, GRADE, GROUND_BOTTOM, GUARDIAN_ANGEL, HEAL_AMOUNT,
  MIN_FIRE_FORCE, MOVE_SPEED, MOVE_STEP_X, MOVE_STEP_Y, PIXELS_PER_METRE, PLAYER_MAX_HP, PLAYER_NAME,
  RESOLVE_DELAY, SHOOT_MINUS, SKILL_DEFS, SKILL_ORDER, SPAWN_PROBE_Y, SPAWN_X,
  STAMINA_MAX, STAMINA_MOVE_COST, SKILL_USES_PER_ROUND, STARTING_SKILLS, WORLD_HEIGHT, WORLD_WIDTH, clamp, weaponFor, WEAPON_DEFS, LUCKY,
  chargeForce,
} from './constants.js?v=80';
import { nextWind, muzzlePoint } from './physics.js?v=76';
import { GoRand } from './rng.js?v=53';
import { chooseShotForWeapon, searchAngleRange, triangularNoise } from './ai.js?v=73';
import {
  armDeputyLocked, beginTurnLocked, finishResolveLocked, fireLocked, recoverHealthLocked, updateFlightLocked,
} from './actions.js?v=80';
import { buildSnapshot } from './snapshot.js?v=80';
import { aiPlanJson } from './json.js?v=65';
import { nextPveStage, placePveEnemy } from './pve.js?v=76';

// 朝向的唯一权威：每个角色永远「面向对手」。
// 原版 GameLiving 的 direction 由左右键显式转身（__turnLeft/__turnRight），
// 但本作的左右键只用于移动，没有独立转身键，弹道方向也由双方 x 决定
// （fireLocked / muzzlePoint / _drawAimGuide）。所以 facing 必须由对手位置
// 派生并在每帧同步；走路、蓄力、瞄准、出手、飞行、结算期间都不能残留
// 上一次移动的方向，否则人物会背对敌人、并在开火瞬间突然镜像。
function facingToward(actor, opponent) {
  const dx = opponent.x - actor.x;
  // 两人受最小间距约束，正常不会重合；x 恰好相等时保留上次朝向，
  // 避免浮点抖动造成逐帧左右翻转。
  if (Math.abs(dx) < 1) return Math.sign(actor.facing) || 1;
  return dx > 0 ? 1 : -1;
}

function makeActor(overrides) {
  return {
    index: 0, id: '', name: '', subtitle: '', x: 0, y: 0, hp: 0, maxHp: 0,
    facing: 1, alive: true, walkDirection: 0, walkTime: 0, animTime: 0,
    slope: 0, vy: 0, falling: false, grounded: true, fireTimer: 0,
    hurtTimer: 0, aimAngle: 0, flash: 0, weapon: '',
    baseDamage: 0, attack: 0, baseGuard: 0, defence: 0, grade: 0, lucky: 0,
    damagePlus: 0, shootMinus: 0, worldBossAddDamage: 0,
    walkAccum: 0,
    ...overrides,
  };
}

export class Match {
  constructor({ terrain, seed = 1, lowPower = false, debug = false, clock } = {}) {
    this.terrain = terrain;
    this.playerWeaponId = 'sbrick-1';
    this.enemyWeaponId = 'sbrick-1';
    this.deputyWeapon = GUARDIAN_ANGEL;
    this.fixedWind = FIXED_WIND;
    this.lowPower = lowPower;
    this.allowDebug = debug;
    this.now = typeof clock === 'function' ? clock : () => Date.now() / 1000;
    this.rng = new GoRand(seed);
    this.draftRng = new GoRand((Number(seed) | 0) ^ 0x44524146);
    this.seq = 0;
    this.eventLog = [];
    // 副本元数据由 GunnyEngine.init(...,setup) 注入；普通对战保持 null。
    this.pve = null;
    this.actors = [];
    this.shots = [];
    this.queuedShots = [];
    this.skillUses = {};
    this.stats = emptyStats();
    // Optional host hook (standalone-api installs one when a Web Worker is
    // available): (job, done) => void. Runs the ballistic search off-thread;
    // the match keeps ownership of the RNG and the authoritative plan.
    this.aiSolver = null;
    this.resetLocked();
  }

  setDebug(enabled) { this.allowDebug = !!enabled; }

  reset() { this.resetLocked(); }

  resetLocked() {
    this.terrain.reset();
    this.time = 0;
    this.round = 1;
    this.turn = 0;
    this.phase = 'player';
    this.timer = 0;
    if (!WEAPON_DEFS[this.playerWeaponId]) this.playerWeaponId = 'sbrick-1';
    if (!WEAPON_DEFS[this.enemyWeaponId]) this.enemyWeaponId = 'sbrick-1';
    const playerWeapon = this.playerWeapon();
    const enemyWeapon = this.enemyWeapon();
    this.angle = playerWeapon.startAngle;
    this.force = 0;
    this.charging = false;
    this.chargeStarted = 0;
    this.chargeElapsed = 0;
    this.chargeSerial = null;
    this.selectedSkill = '';
    this.selectedBuffs = [];
    this.powSelected = false;
    this.carryArmed = false;
    this.canCarry = false;
    this.draftCount = 0;
    this.skillDraft = null;
    this.draftInventory = {};
    this.ballSkill = null;
    this.guided = false;
    this.hiddenPlayer = null;
    this.energy = 0;
    this.stamina = STAMINA_MAX;
    this.skillUses = {};
    this.refreshSkillUsesLocked();
    // How many cards of each skill have already been played this turn. Drives
    // the "already played" highlight on the skill bar.
    this.skillPlayed = {};
    // Attack cards stack: playing two "attack +1" cards fires two volleys.
    this.attackStacks = 0;
    this.healsRemaining = this.deputyWeapon.usesPerMap;
    this.shots = [];
    this.shot = null;
    this.queuedShots = [];
    this.volleyTotal = 0;
    this.volleyDamage = 0;
    this.volleyStatus = null;
    this.throwRemaining = 0;
    this.flightAccumulator = 0;
    this.lastImpact = null;
    this.lastPlayerSummary = '—';
    this.lastPower = null;
    this.winner = null;
    this.pendingWinner = null;
    this.stats = emptyStats();
    this.countdown = COUNTDOWN_SECONDS;
    // 出手倒计时默认显示（含服务端模式，服务端关闭 debug 命令也能看到）。
    // countdownEnabled 是玩家开关，beginTurn 只重置本回合读数，不覆盖开关。
    this.countdownEnabled = true;
    this.showCountdown = true;
    this.moveDir = 0;
    this.aiPlan = null;
    this.aiPending = false;
    // Invalidate any in-flight worker search from a previous match/turn.
    this.aiToken = (this.aiToken || 0) + 1;
    this.aiWait = 0;
    this.aiMoveTarget = 0;
    this.enemyAimAngle = enemyWeapon.startAngle;
    this.enemyAimFrom = enemyWeapon.startAngle;
    this.enemyAimTo = enemyWeapon.startAngle;
    this.enemyAimElapsed = 0;

    const spawn = [this.spawnColumnLocked(0), this.spawnColumnLocked(1)];
    this.actors = [
      makeActor({
        index: 0, id: PLAYER_NAME, name: PLAYER_NAME, subtitle: '你',
        x: spawn[0][0], y: spawn[0][1], hp: PLAYER_MAX_HP, maxHp: PLAYER_MAX_HP,
        facing: 1, alive: true, grounded: true, aimAngle: playerWeapon.startAngle,
        weapon: playerWeapon.id, baseDamage: BASE_DAMAGE, attack: ATTACK,
        baseGuard: BASE_GUARD, defence: DEFENCE, grade: GRADE, lucky: LUCKY,
        damagePlus: DAMAGE_PLUS, shootMinus: SHOOT_MINUS,
      }),
      makeActor({
        index: 1, id: 'enemy', name: ENEMY_NAME, subtitle: '电脑',
        x: spawn[1][0], y: spawn[1][1], hp: ENEMY_MAX_HP, maxHp: ENEMY_MAX_HP,
        facing: -1, alive: true, grounded: true, aimAngle: enemyWeapon.startAngle,
        weapon: enemyWeapon.id, baseDamage: BASE_DAMAGE, attack: ATTACK,
        baseGuard: BASE_GUARD, defence: DEFENCE, grade: GRADE, lucky: LUCKY,
        damagePlus: DAMAGE_PLUS, shootMinus: SHOOT_MINUS,
      }),
    ];
    this.actors[0].slope = this.terrain.slopeAt(this.actors[0].x, this.actors[0].y, 22);
    this.actors[1].slope = this.terrain.slopeAt(this.actors[1].x, this.actors[1].y, 22);
    // 开局立即按 spawn 位置定朝向，不等第一帧 update。
    this.syncFacingLocked();

    // SOURCE BaseGame leaves map wind and m_nextWind at 0.
    this.previousWind = null;
    this.wind = 0;
    this.windTarget = 0;

    this.emit('reset', {});
    this.emit('turn', { turn: 0, round: 1 });
    this.emit('wind', { wind: 0.0 });
    this.emit('toast', { text: '按住左右移动 · 上/下调角度 · 按住发射蓄力，松手开炮' });
  }

  /**
   * Mirrors match.go spawnColumnLocked: walk outward from the preferred column
   * in 10 px steps and take the first one with ground underfoot, 110 px of
   * head clearance and shoulder support two pixels either side. Falls back to
   * the preferred column, then to the sky, exactly like the Go code.
   */
  spawnColumnLocked(index) {
    const prefer = Math.trunc(SPAWN_X[index]);
    const width = this.terrain.width;
    const offsets = [0];
    for (let d = 10; d <= 360; d += 10) offsets.push(d, -d);
    for (const d of offsets) {
      const x = prefer + d;
      if (x < 80 || x > width - 80) continue;
      const g = this.terrain.findGroundY(x, SPAWN_PROBE_Y, GROUND_BOTTOM);
      if (!g.ok) continue;
      let clear = true;
      for (let y = g.y - 110; y < g.y; y += 1) {
        if (this.terrain.isSolid(x, y)) { clear = false; break; }
      }
      if (!clear) continue;
      let supported = false;
      for (let y = g.y + 1; y <= g.y + 8 && y < this.terrain.height; y += 1) {
        if (this.terrain.isSolid(x - 16, y) || this.terrain.isSolid(x + 16, y)) {
          supported = true;
          break;
        }
      }
      if (!supported) continue;
      // On a ledge (notably 1003) the body column can be clear while the
      // throwing hand is inside the next rock. Keep searching at spawn only.
      const hand = muzzlePoint({ x, y: g.y, slope: this.terrain.slopeAt(x, g.y, 22) }, 0, index === 0 ? 1 : -1);
      if (this.terrain.isSolidRect(Math.floor(hand.x) - 3, Math.floor(hand.y) - 3, 6, 6)) continue;
      return [x, g.y];
    }
    const g = this.terrain.findGroundY(prefer, SPAWN_PROBE_Y, GROUND_BOTTOM);
    if (g.ok) return [prefer, g.y];
    return [prefer, WORLD_HEIGHT - 60];
  }

  playerWeapon() { return weaponFor(this.playerWeaponId); }

  enemyWeapon() { return weaponFor(this.enemyWeaponId); }

  weaponForActor(index) { return index === 1 ? this.enemyWeapon() : this.playerWeapon(); }

  windLabel() {
    const v = this.wind;
    if (Math.abs(v) < 0.05) return '无风';
    return v > 0 ? '向右' : '向左';
  }

  metrics() {
    const p = this.actors[0];
    const e = this.actors[1];
    return { x: Math.abs(e.x - p.x) / PIXELS_PER_METRE, y: (p.y - e.y) / PIXELS_PER_METRE };
  }

  canPlayerControl() {
    return this.phase === 'player' && this.actors[0].alive && !this.charging;
  }

  nextWind() {
    return nextWind(this.wind, this.windTarget, this.rng);
  }

  /** Returns '' on success, an error message otherwise (Go wasm bridge shape). */
  command(c) {
    if (!c || typeof c !== 'object') return 'invalid command';
    switch (c.type) {
      case 'restart':
        this.resetLocked();
        return '';
      case 'select_weapon': {
        if (!WEAPON_DEFS[c.weapon]) return 'unknown weapon';
        if (this.phase !== 'player' || this.charging) return '';
        if (this.stats.playerShots > 0 && !this.allowDebug) return 'weapon locked after first shot';
        this.playerWeaponId = c.weapon;
        const def = this.playerWeapon();
        this.angle = def.startAngle;
        this.actors[0].weapon = def.id;
        this.actors[0].aimAngle = this.angle;
        this.emit('weapon-select', {
          weapon: def.id, label: def.label, angleMin: def.angleMin, angleMax: def.angleMax,
        });
        return '';
      }
      case 'move': {
        if (this.phase !== 'player' || this.charging) return '';
        let dir = c.dir | 0;
        if (dir > 1) dir = 1;
        if (dir < -1) dir = -1;
        this.moveDir = dir;
        return '';
      }
      case 'aim_delta': {
        if (this.phase !== 'player' || this.charging || !Number.isFinite(c.delta)) return '';
        const def = this.playerWeapon();
        this.angle = clamp(this.angle + c.delta, def.angleMin, def.angleMax);
        this.actors[0].aimAngle = this.angle;
        return '';
      }
      case 'aim_absolute': {
        if (this.phase !== 'player' || this.charging || !Number.isFinite(c.value)) return '';
        const def = this.playerWeapon();
        this.angle = clamp(c.value || 0, def.angleMin, def.angleMax);
        this.actors[0].aimAngle = this.angle;
        return '';
      }
      case 'charge_start': {
        if (!this.canPlayerControl()) return '';
        if (Number.isFinite(c.angle)) {
          const weapon = this.playerWeapon();
          this.angle = clamp(c.angle, weapon.angleMin, weapon.angleMax);
          this.actors[0].aimAngle = this.angle;
        }
        this.chargeSerial = Number.isSafeInteger(c.serial) ? c.serial : null;
        this.charging = true;
        this.chargeStarted = this.time;
        this.chargeElapsed = 0;
        this.force = 0;
        this.moveDir = 0;
        this.actors[0].walkDirection = 0;
        this.emit('charge-start', {});
        return '';
      }
      case 'charge_release': {
        if (!this.charging || (c.serial != null && c.serial !== this.chargeSerial)) return '';
        // 松手在事件当下采样：客户端上报按住时长 value，引擎校验（有限、≥0、
        // 与本轮引擎累计的蓄力时间相差不超过 CHARGE_RELEASE_TOLERANCE）后
        // 用同一条 chargeForce 曲线结算；不满足就用引擎自己的时间。客户端
        // 不能直接指定力度/结果。松手即锁定力度，极短点击仍按 MIN_FIRE_FORCE 出手。
        const reported = c.value;
        let elapsed = this.chargeElapsed;
        if (Number.isFinite(reported) && reported >= 0
          && Math.abs(reported - elapsed) <= CHARGE_RELEASE_TOLERANCE) {
          elapsed = reported;
        }
        this.charging = false;
        this.force = 0;
        this.chargeElapsed = 0;
        this.emit('charge-end', {});
        if (elapsed >= 2 * CHARGE_SWEEP_SECONDS) beginTurnLocked(this, 1, true);
        else fireLocked(this, 0, this.angle, Math.max(chargeForce(elapsed), MIN_FIRE_FORCE), CHARGE_RELEASE_HOLD_SECONDS);
        return '';
      }
      case 'charge_cancel': {
        if (!this.charging || (c.serial != null && c.serial !== this.chargeSerial)) return '';
        this.charging = false;
        this.force = 0;
        this.chargeElapsed = 0;
        this.emit('charge-cancel', {});
        return '';
      }
      case 'skill': {
        // Owned skills stay owned for the whole match. Pressing a slot toggles
        // it on/off (no card consumption); stamina is charged once when lit.
        // 按住发射期间也可以出牌：只准备本次松手要用的攻击，不立即发射，
        // 蓄力时间、角度锁和力度保持不变。
        if (this.phase !== 'player' || !this.actors[0].alive || this.ballSkill === 'cure') return '';
        if (!Object.hasOwn(SKILL_DEFS, c.skill) || !(this.skillUses[c.skill] > 0)) return '';
        const def = SKILL_DEFS[c.skill];
        const cost = def.staminaCost || 0;
        if (def.kind === 'boost') {
          const at = this.selectedBuffs.indexOf(c.skill);
          if (at >= 0) {
            this.selectedBuffs.splice(at, 1);
            this.stamina = Math.min(STAMINA_MAX, this.stamina + cost);
          } else {
            if (this.stamina < cost) {
              this.emit('toast', { text: `体力不足：${def.label} 需要 ${cost}`, alert: true });
              return '';
            }
            this.stamina = Math.max(0, this.stamina - cost);
            this.selectedBuffs.push(c.skill);
          }
        } else if (this.selectedSkill === c.skill) {
          this.selectedSkill = '';
          this.attackStacks = 0;
          this.stamina = Math.min(STAMINA_MAX, this.stamina + cost);
        } else {
          if (this.stamina < cost) {
            this.emit('toast', { text: `体力不足：${def.label} 需要 ${cost}`, alert: true });
            return '';
          }
          this.stamina = Math.max(0, this.stamina - cost);
          this.selectedSkill = c.skill;
          this.attackStacks = 1;
        }
        this.skillPlayed[c.skill] = def.kind === 'boost'
          ? (this.selectedBuffs.includes(c.skill) ? 1 : 0)
          : (this.selectedSkill === c.skill ? 1 : 0);
        this.emit('skill-select', {
          skill: this.selectedSkill,
          buffs: this.selectedBuffs.length ? [...this.selectedBuffs] : null,
          stamina: Math.round(this.stamina),
        });
        return '';
      }
      case 'choose_skill':
        if (c.draft === this.skillDraft?.index) this.chooseDraftLocked(c.index, c.skill);
        return '';
      case 'reroll_skill':
        if (c.draft === this.skillDraft?.index) this.rerollDraftLocked(c.index, c.skill);
        return '';
      case 'use_draft_skill':
        this.useDraftSkillLocked(c.skill);
        return '';
      case 'carry': {
        if (this.phase !== 'player' || !this.actors[0].alive || this.ballSkill || this.guided || !this.canCarry) return '';
        const armed = typeof c.armed === 'boolean' ? c.armed : !this.carryArmed;
        if (armed === this.carryArmed) return '';
        this.carryArmed = armed;
        this.emit('carry', { armed: this.carryArmed, available: this.canCarry });
        return '';
      }
      case 'pow': {
        // 蓄力中同样可选/取消 POW（能量满才可选），只影响本次松手的发射。
        if (this.phase !== 'player' || !this.actors[0].alive || this.ballSkill) return '';
        if (this.allowDebug && c.value >= 100.0) this.energy = 100.0;
        if (this.energy < 100.0 && !this.powSelected) return '';
        this.powSelected = !this.powSelected;
        this.emit('pow-select', { selected: this.powSelected, energy: this.energy });
        return '';
      }
      case 'heal':
        armDeputyLocked(this);
        return '';
      case 'fire': {
        if (!this.allowDebug) return 'fire command is debug-only';
        let actor = c.actor | 0;
        if (actor < 0 || actor > 1) actor = 0;
        if (this.allowDebug && c.windSet) this.wind = clamp(c.wind || 0, -5, 5);
        fireLocked(this, actor, c.angle || 0, c.force || 0);
        return '';
      }
      case 'debug_set_position': {
        if (!this.allowDebug) return 'debug command disabled';
        if (c.dir >= 0 && c.dir < this.actors.length) {
          const a = this.actors[c.dir];
          a.x = clamp(c.x || 0, 70, WORLD_WIDTH - 70);
          const g = this.terrain.findGroundY(Math.trunc(a.x), SPAWN_PROBE_Y, GROUND_BOTTOM);
          if (g.ok) a.y = g.y;
          a.vy = 0;
          a.falling = false;
          a.grounded = true;
          a.slope = this.terrain.slopeAt(a.x, a.y, 22);
        }
        return '';
      }
      case 'debug_set_wind': {
        if (!this.allowDebug) return 'debug command disabled';
        this.wind = clamp(c.value || 0, -4, 4);
        this.windTarget = c.target || 0;
        this.emit('wind', { wind: this.wind, label: this.windLabel() });
        return '';
      }
      case 'debug_set_hp': {
        if (!this.allowDebug) return 'debug command disabled';
        if (c.actor >= 0 && c.actor < this.actors.length) {
          const a = this.actors[c.actor];
          if (c.hp > a.maxHp) a.maxHp = c.hp + HEAL_AMOUNT;
          a.hp = Math.max(1, c.hp | 0);
          a.alive = true;
          if (a.hp <= 0) { a.hp = 0; a.alive = false; }
        }
        return '';
      }
      case 'debug_set_energy': {
        if (!this.allowDebug) return 'debug command disabled';
        this.energy = clamp(c.value || 0, 0, 100.0);
        return '';
      }
      case 'debug_set_stamina': {
        if (!this.allowDebug) return 'debug command disabled';
        this.stamina = clamp(c.value || 0, 0, STAMINA_MAX);
        return '';
      }
      case 'debug_set_countdown': {
        if (!this.allowDebug) return 'debug command disabled';
        this.countdownEnabled = !!c.enabled;
        this.showCountdown = this.countdownEnabled;
        if (c.seconds > 0) this.countdown = c.seconds;
        return '';
      }
      case 'debug_carve': {
        if (!this.allowDebug) return 'debug command disabled';
        const art = c.art || '401';
        const kind = c.kind || 'debug';
        this.terrain.carve(Math.trunc(c.x || 0), Math.trunc(c.y || 0), art, kind);
        this.refreshSupportLocked(this.actors[0]);
        this.refreshSupportLocked(this.actors[1]);
        return '';
      }
      default:
        return `unknown command "${c.type}"`;
    }
  }

  refreshSkillUsesLocked() {
    for (const id of SKILL_ORDER) {
      const unlocked = this.pve || STARTING_SKILLS.includes(id) || this.draftInventory[id] > 0;
      this.skillUses[id] = unlocked ? SKILL_USES_PER_ROUND : 0;
    }
  }

  draftPool(excluded) {
    return Object.keys(DRAFT_SKILLS).filter((id) =>
      !excluded.includes(id) && !(SKILL_ORDER.includes(id) && this.draftInventory[id] > 0));
  }

  beginDraftLocked() {
    if (this.pve || this.draftCount >= DRAFT_ROUNDS) return false;
    const index = ++this.draftCount;
    const choices = index === 1 ? ['carry'] : [];
    const pool = this.draftPool(choices);
    while (choices.length < 3) choices.push(pool.splice(this.draftRng.intn(pool.length), 1)[0]);
    this.skillDraft = {
      index, choices, remaining: DRAFT_SECONDS,
      rerolled: choices.map(() => false), seen: [...choices],
    };
    this.phase = 'skill_pick';
    this.showCountdown = false;
    return true;
  }

  rerollDraftLocked(index, skill) {
    const draft = this.skillDraft;
    if (this.phase !== 'skill_pick' || !draft || !Number.isInteger(index)
      || !draft.choices[index] || draft.choices[index] !== skill || draft.rerolled[index]) return;
    const pool = this.draftPool(draft.seen);
    if (!pool.length) return;
    const next = pool[this.draftRng.intn(pool.length)];
    draft.choices[index] = next;
    draft.seen.push(next);
    draft.rerolled[index] = true;
  }

  chooseDraftLocked(index, expectedSkill = null) {
    if (this.phase !== 'skill_pick' || !this.skillDraft || !Number.isInteger(index)) return;
    const id = this.skillDraft.choices[index];
    if (!id || (expectedSkill != null && expectedSkill !== id)) return;
    this.draftInventory[id] = (this.draftInventory[id] || 0) + 1;
    this.skillDraft = null;
    this.round += 1;
    beginTurnLocked(this, 0, true);
    const slot = SKILL_ORDER.indexOf(id);
    const skill = DRAFT_SKILLS[id];
    if (id === 'carry') {
      this.emit('toast', { text: '已获得飞机，点击飞行（F）准备传送弹' });
    } else if (slot >= 0) {
      this.emit('toast', { text: `已解锁 ${slot + 1} 号技能：${skill.label}` });
    } else if (expectedSkill == null || !this.useDraftSkillLocked(id, true)) {
      this.emit('toast', { text: `已获得 ${skill.label}，可在战斗技能区使用` });
    }
  }

  useDraftSkillLocked(id, quiet = false) {
    if (this.phase !== 'player' || !this.actors[0].alive || !Object.hasOwn(DRAFT_SKILLS, id)
      || id === 'carry' || SKILL_ORDER.includes(id) || !(this.draftInventory[id] > 0)) return false;
    const skill = DRAFT_SKILLS[id];
    const actor = this.actors[0];
    if (this.stamina < skill.staminaCost) {
      if (!quiet) this.emit('toast', { text: `体力不足：${skill.label}需要 ${skill.staminaCost}`, alert: true });
      return false;
    }
    if ((skill.heal && actor.hp >= actor.maxHp) || (skill.energy && this.energy >= ENERGY_MAX)
      || (skill.ballId && (this.ballSkill || this.carryArmed || this.powSelected || (id === 'frost' && this.guided)))
      || this.ballSkill === 'cure'
      || (id === 'guide' && (this.guided || this.carryArmed || this.ballSkill === 'frost'))) {
      if (!quiet) this.emit('toast', { text: `${skill.label}当前无法使用`, alert: true });
      return false;
    }
    // 抽到后整局拥有：使用时不再扣库存，只扣体力。
    this.stamina -= skill.staminaCost;
    if (skill.heal) recoverHealthLocked(this, skill.heal, false);
    if (skill.hiddenTurns) {
      actor.hiddenTurns = skill.hiddenTurns;
      this.hiddenPlayer = { x: actor.x, y: actor.y, alive: true };
    }
    if (skill.energy) this.energy = Math.min(ENERGY_MAX, this.energy + skill.energy);
    if (skill.ballId) this.ballSkill = id;
    if (skill.kind === 'boost') this.selectedBuffs.push(id);
    if (id === 'noHole') actor.noHole = true;
    if (id === 'guide') this.guided = true;
    this.emit('toast', { text: `已使用 ${skill.label}` });
    return true;
  }

  update(dt) {
    const raw = Number.isFinite(dt) ? dt : 0;
    const step = clamp(raw, 0, 0.08);
    if (this.skillDraft) {
      this.skillDraft.remaining = Math.max(0, this.skillDraft.remaining - step);
      if (this.skillDraft.remaining <= 1e-6) this.chooseDraftLocked(0);
      return;
    }
    this.time += step;
    // A new AI or follow-up throw can begin inside this tick.
    for (const actor of this.actors) actor.fireTimer = Math.max(0, actor.fireTimer - step);

    if (this.charging) {
      // 与前端 HUD 共用 constants.chargeForce：按有效蓄力时间算力度，5 秒
      // 处直接反弹回落；SOURCE EnergyView.calcForce() 按满未松手、回落到 0
      // 时 skip() 跳过本回合。
      this.chargeElapsed = this.time - this.chargeStarted;
      this.force = chargeForce(this.chargeElapsed);
      if (this.chargeElapsed >= 2 * CHARGE_SWEEP_SECONDS) {
        this.force = 0;
        this.charging = false;
        this.chargeElapsed = 0;
        this.emit('charge-end', {});
        this.emit('toast', { text: '力度回弹到 0：按满未松手，本回合跳过（原版蓄力规则）' });
        beginTurnLocked(this, 1, true);
      }
    }
    this.updateFallingLocked(step);

    switch (this.phase) {
      case 'player': {
        if (this.moveDir !== 0 && !this.charging) this.movePlayerLocked(step);
        else this.actors[0].walkDirection = 0;
        // Stamina no longer tops itself up while standing still: it is restored
        // once per turn (STAMINA_TURN_RESTORE) so skill cards have a real price.
        if (this.showCountdown) this.countdown = Math.max(0, this.countdown - step);
        break;
      }
      case 'enemy_move':
        this.updateEnemyMoveLocked(step);
        break;
      case 'flight':
        updateFlightLocked(this, step);
        break;
      case 'enemy_think': {
        if (this.aiPending) {
          // A worker search is in flight; hold the turn until it lands. The
          // hard deadline keeps the match playable if the worker dies.
          this.aiWait += step;
          if (this.aiWait > 5) this.aiFallbackLocked();
          break;
        }
        this.timer -= step;
        if (this.timer <= 0) {
          this.phase = 'enemy_aim';
          this.timer = this.enemyWindupSeconds();
          this.enemyAimElapsed = 0;
          this.enemyAimFrom = this.enemyAimAngle;
          this.enemyAimTo = this.aiPlan ? this.aiPlan.angle : this.enemyWeapon().startAngle;
          this.emit('enemy-aim', { plan: aiPlanJson(this.aiPlan) });
        }
        break;
      }
      case 'enemy_aim': {
        this.timer -= step;
        this.enemyAimElapsed += step;
        const t = clamp(1 - this.timer / this.enemyWindupSeconds(), 0, 1);
        const eased = 1 - Math.pow(1 - t, 3);
        this.enemyAimAngle = this.enemyAimFrom + (this.enemyAimTo - this.enemyAimFrom) * eased;
        this.actors[1].aimAngle = this.enemyAimAngle;
        if (this.timer <= 0) {
          const plan = this.aiPlan || { angle: this.enemyWeapon().startAngle, force: 1200 };
          this.runEnemyActionLocked(plan);
        }
        break;
      }
      case 'resolve': {
        if (this.anyFallingLocked()) {
          this.timer = Math.max(this.timer, 0.25);
        } else {
          this.timer -= step;
          if (this.timer <= 0) finishResolveLocked(this);
        }
        break;
      }
      default:
        break;
    }

    for (const a of this.actors) {
      a.flash = Math.max(0, a.flash - step * 2.2);
      a.hurtTimer = Math.max(0, a.hurtTimer - step);
      a.animTime += step;
      if (a.walkDirection === 0 && !a.falling) {
        a.slope = this.terrain.slopeAt(a.x, a.y, 22);
      }
    }
    // 每帧兜底：任何改变 x 的路径（走路、击退、debug 换位、换回合）都
    // 立刻反映到朝向上，渲染层不需要也不允许自己按对手位置重算。
    this.syncFacingLocked();
  }

  /** 唯一的 facing 写入口（开火/换回合的显式赋值只是同一结果的即时保障）。 */
  syncFacingLocked() {
    const [player, enemy] = this.actors;
    if (!player || !enemy) return;
    player.facing = facingToward(player, enemy);
    enemy.facing = facingToward(enemy, this.enemyTargetLocked());
  }

  enemyTargetLocked() {
    const player = this.actors[0];
    return player.hiddenTurns > 0 && this.hiddenPlayer ? this.hiddenPlayer : player;
  }

  anyFallingLocked() {
    return this.actors.some((a) => a.alive && a.falling);
  }

  movePlayerLocked(dt) {
    const a = this.actors[0];
    if (!a.alive || a.falling || this.moveDir === 0) {
      a.walkDirection = 0;
      return;
    }
    if (this.moveActorLocked(0, this.moveDir, MOVE_SPEED * dt)) {
      // Walking is the only drain on stamina. Standing still never regenerates
      // it, so the cost of a reposition is real for the rest of the turn.
      this.stamina = Math.max(0, this.stamina - STAMINA_MOVE_COST * dt);
    }
  }

  moveActorLocked(index, direction, distance) {
    const a = this.actors[index];
    const other = this.actors[1 - index];
    if (!a.alive || a.falling || direction === 0) {
      a.walkDirection = 0;
      return false;
    }
    a.walkAccum += distance;
    let moved = false;
    while (a.walkAccum >= MOVE_STEP_X) {
      if (!this.stepActorLocked(a, other, direction)) {
        a.walkAccum = 0;
        break;
      }
      a.walkAccum -= MOVE_STEP_X;
      moved = true;
    }
    return moved;
  }

  stepActorLocked(a, other, direction) {
    const nextX = clamp(a.x + direction * MOVE_STEP_X, 70, WORLD_WIDTH - 70);
    if (Math.abs(nextX - other.x) < ACTOR_WIDTH * 0.72) {
      a.walkDirection = 0;
      return false;
    }
    const probeX = Math.trunc(nextX) + (15 + 2) * direction;
    if (probeX < 0 || probeX > this.terrain.width) {
      a.walkDirection = 0;
      return false;
    }
    const walk = this.terrain.findNextWalkPoint(Math.trunc(a.x), Math.trunc(a.y), direction, MOVE_STEP_X, MOVE_STEP_Y);
    if (walk.ok) {
      let y2 = walk.y;
      const g = this.terrain.findGroundY(walk.x, Math.trunc(a.y) - MOVE_STEP_Y - 2, Math.trunc(a.y) + MOVE_STEP_Y + 2);
      if (g.ok) y2 = g.y;
      a.x = walk.x;
      a.y = y2;
      a.vy = 0;
      a.falling = false;
      a.grounded = true;
      a.slope = this.terrain.slopeAt(a.x, a.y, 22);
      a.walkDirection = direction;
      a.walkTime += MOVE_STEP_X * 0.09;
      return true;
    }
    // SOURCE: SelfPlayerWalkAction.as — when findNextWalkPoint is empty (the
    // step is taller than stepY) the original does not keep walking: canStand
    // at the current foot height decides. A solid shoulder column means a steep
    // slope face blocks the way; only two empty columns mean a cliff to fall
    // off. Skipping this gate walked the actor into the slope body.
    if (this.terrain.isSolid(Math.trunc(nextX) - 1, Math.trunc(a.y)) ||
        this.terrain.isSolid(Math.trunc(nextX) + 1, Math.trunc(a.y))) {
      a.walkDirection = 0;
      return false;
    }
    // Walking off a ledge is allowed; gravity takes over next tick.
    // SOURCE: findYLineNotEmptyPointDown(x2, y - stepY, height)。
    const g = this.terrain.findGroundY(Math.trunc(nextX), Math.trunc(a.y) - MOVE_STEP_Y, this.terrain.height - 1);
    if (g.ok) {
      a.x = nextX;
      a.walkTime += MOVE_STEP_X * 0.09;
      this.startFallingLocked(a);
      return true;
    }
    a.walkDirection = 0;
    return false;
  }

  startFallingLocked(a) {
    if (!a || !a.alive) return;
    a.falling = true;
    a.grounded = false;
    a.vy = 0;
    a.walkDirection = 0;
  }

  refreshSupportLocked(a) {
    if (!a || !a.alive || a.falling) return;
    const g = this.terrain.findGroundY(Math.trunc(a.x), Math.trunc(a.y) - 4, this.terrain.height - 1);
    if (!g.ok || g.y > Math.trunc(a.y) + 7) {
      this.startFallingLocked(a);
      return;
    }
    if (g.y < Math.trunc(a.y)) {
      a.y = g.y;
      a.slope = this.terrain.slopeAt(a.x, a.y, 22);
    }
    a.grounded = true;
  }

  updateFallingLocked(dt) {
    for (const a of this.actors) {
      if (!a.alive || !a.falling) continue;
      const prevY = a.y;
      a.vy = Math.min(FALL_MAX_SPEED, a.vy + FALL_GRAVITY * dt);
      const nextY = a.y + a.vy * dt;
      const toY = Math.trunc(Math.max(prevY + 1, nextY + 2));
      const g = this.terrain.findGroundY(Math.trunc(a.x), Math.trunc(prevY) + 1, toY);
      if (g.ok) {
        a.y = g.y;
        a.vy = 0;
        a.falling = false;
        a.grounded = true;
        a.slope = this.terrain.slopeAt(a.x, a.y, 22);
        this.emit('land', { actor: a.index, x: a.x, y: a.y });
        this.emit('sound', { name: 'land' });
        continue;
      }
      a.y = nextY;
      a.slope = 0;
      if (a.y > this.terrain.height) this.fallOutLocked(a);
    }
  }

  defeatLocked(a) {
    if (!a.alive) return;
    const ground = this.terrain.findGroundY(Math.trunc(a.x), Math.trunc(a.y) - 1, this.terrain.height - 1);
    a.tombY = ground.ok ? ground.y : this.terrain.height - 1;
    a.tombStartY = Math.min(a.y, a.tombY);
    a.tombSlope = ground.ok ? this.terrain.slopeAt(a.x, ground.y, 22) : 0;
    a.alive = false;
    a.hp = 0;
    a.falling = false;
    a.grounded = false;
    a.vy = 0;
    this.pendingWinner = 1 - a.index;
    if (a.index === 0) {
      this.charging = false;
      this.force = 0;
      this.chargeElapsed = 0;
    }
    this.emit('sound', { name: 'death' });
  }

  advancePveLocked() {
    const pve = this.pve;
    const wave = pve.phases?.[pve.phaseIndex + 1];
    if (wave) {
      pve.phaseIndex += 1;
      pve.attackIndex = 0;
      pve.visual = wave.visual || null;
      pve.hitRect = wave.hitRect || pve.hitRect || null;
      const enemy = this.actors[1];
      Object.assign(enemy, {
        alive: true, hp: wave.hp, maxHp: wave.hp, name: wave.bossName, id: wave.npcId,
        subtitle: pve.simple ? `第 ${pve.phaseIndex + 1} 批` : '第二阶段',
        flash: 0, hurtTimer: 0, fireTimer: 0, fellOut: false, frostTurns: null, hiddenTurns: 0,
        tombY: undefined, tombStartY: undefined, tombSlope: undefined,
      });
      placePveEnemy(this, wave.spawn);
      this.pendingWinner = null;
      this.emit('pve_phase', {
        dungeonId: pve.dungeonId, stageId: pve.stageId, npcId: wave.npcId,
        name: wave.bossName, hp: wave.hp, subtitle: enemy.subtitle,
      });
      return false;
    }
    const next = nextPveStage(pve.stageId);
    if (!next) return false;
    pve.stageCleared = true;
    this.pendingWinner = null;
    this.phase = 'over';
    this.timer = 0;
    this.countdown = 0;
    this.showCountdown = false;
    this.emit('pve_stage', { dungeonId: pve.dungeonId, from: pve.stageId, to: next.id, mapId: next.mapId });
    return true;
  }

  fallOutLocked(a) {
    if (!a.alive) return;
    this.defeatLocked(a);
    a.fellOut = true;
    if (a.index === 1) this.lastPlayerSummary = `第 ${this.round} 回合 · 对手坠落阵亡`;
    this.emit('fallout', { actor: a.index });
    this.emit('sound', { name: 'out' });
    if (this.phase !== 'flight' && this.phase !== 'resolve' && this.phase !== 'over') {
      this.phase = 'resolve';
      this.timer = RESOLVE_DELAY;
    }
  }

  updateEnemyMoveLocked(dt) {
    const e = this.actors[1];
    const targetX = this.aiMoveTarget;
    let dir = 0;
    if (targetX > e.x) dir = 1;
    else if (targetX < e.x) dir = -1;
    if (dir !== 0 && Math.abs(targetX - e.x) > 3 && this.timer > 0) {
      this.moveActorLocked(1, dir, ENEMY_MOVE_SPEED * dt);
    } else {
      e.walkDirection = 0;
    }
    this.timer -= dt;
    if (this.timer <= 0) this.endEnemyMoveLocked();
  }

  endEnemyMoveLocked() {
    const e = this.actors[1];
    e.walkDirection = 0;
    // facing 由 syncFacingLocked() 每帧按对手位置派生，不在这里写死。
    e.slope = this.terrain.slopeAt(e.x, e.y, 22);
    this.aiMoveTarget = 0;
    const target = this.enemyTargetLocked();
    if (this.aiSolver) {
      const weapon = this.enemyWeapon();
      const token = (this.aiToken = (this.aiToken || 0) + 1);
      this.aiPending = true;
      this.aiWait = 0;
      this.aiPlan = null;
      try {
        this.aiSolver({
          shooter: { x: e.x, y: e.y, slope: e.slope, alive: e.alive },
          target: { x: target.x, y: target.y, alive: target.alive },
          wind: this.wind,
          startAngle: weapon.startAngle,
          // 机器人搜索沿用原版区间；玩家负角度不进入 Rust 搜索。
          angleMin: searchAngleRange(weapon)[0],
          angleMax: searchAngleRange(weapon)[1],
          maxSeconds: 14.0,
          forceMax: FORCE_MAX,
          craters: this.terrain.craters.length,
        }, (best) => this.applyAISearchLocked(token, best));
      } catch (error) {
        console.warn('AI solver hook failed, using synchronous search', error);
        this.aiPending = false;
        this.aiPlan = chooseShotForWeapon(
          e, target, this.wind, this.terrain, this.rng, weapon, 14.0, FORCE_MAX,
        );
      }
    } else {
      this.aiPlan = chooseShotForWeapon(
        e, target, this.wind, this.terrain, this.rng, this.enemyWeapon(),
        14.0, FORCE_MAX,
      );
    }
    this.enemyAimFrom = this.enemyAimAngle;
    this.enemyAimTo = this.aiPlan ? this.aiPlan.angle : this.enemyWeapon().startAngle;
    this.phase = 'enemy_think';
    this.timer = ENEMY_THINK_SECONDS;
    if (!this.pve) this.emit('toast', { text: '电脑正在测算风向与弹道…' });
  }

  /**
   * Accept a worker search result. The aim error (triangular noise) is applied
   * here, on the match's own RNG, so the random stream is identical to the
   * synchronous search — the worker only decides the solved angle/force.
   */
  applyAISearchLocked(token, best) {
    if (!this.aiPending || token !== this.aiToken) return;
    if (!best || !Number.isFinite(best.angle) || !Number.isFinite(best.force)) {
      this.aiFallbackLocked();
      return;
    }
    const weapon = this.enemyWeapon();
    let angle = best.angle + triangularNoise(this.rng) * 1.6;
    let force = best.force + triangularNoise(this.rng) * 28;
    angle = clamp(angle, ...searchAngleRange(weapon));
    force = clamp(force, 420, FORCE_MAX);
    this.aiPlan = {
      angle, force,
      direction: best.direction,
      expected: best.expected ?? null,
      solvedAngle: best.solvedAngle,
      solvedForce: best.solvedForce,
    };
    if (this.pve) this.aiPlan.pveAction = best.pveAction;
    this.enemyAimTo = angle;
    this.aiPending = false;
  }

  enemyWindupSeconds() {
    return this.aiPlan?.pveAction?.windupMs / 1000 || ENEMY_AIM_SECONDS;
  }

  runEnemyActionLocked(plan) {
    const action = plan.pveAction;
    if (!action || action.kind === 'shot') {
      fireLocked(this, 1, plan.angle, plan.force);
      return;
    }
    const [player, enemy] = this.actors;
    if (action.kind === 'heal') {
      if (this.pve) this.pve.healsUsed = (this.pve.healsUsed || 0) + 1;
      const amount = Math.min(enemy.maxHp - enemy.hp, action.heal);
      enemy.hp += amount;
      enemy.flash = 0.5;
      if (this.pve.simple) this.pve.repaired = true;
      this.emit('toast', { text: `${enemy.name} 恢复 ${amount} 生命` });
      this.emit('sound', { name: 'heal' });
    } else if (action.kind === 'summon') {
      // 原创随从：独立实体集合，占用敌方一次行动；有生命、地面支撑与有限攻击。
      this.pve.allies = this.pve.allies || [];
      if (this.pve.allies.length < (action.maxAllies || 2)) {
        const id = `${action.npcId}-${this.pve.allies.length + 1}`;
        const x = clamp(enemy.x + (this.pve.allies.length ? -110 : 110), 40, this.terrain.width - 40);
        const g = this.terrain.findGroundY(Math.trunc(x), 0, this.terrain.height - 1);
        const ally = {
          id, name: action.allyName || '啵咕援兵', npcId: action.npcId,
          x, y: g.ok ? g.y : enemy.y, hp: action.hp || 420, maxHp: action.hp || 420,
          alive: true, hitRect: { x: -18, y: -34, w: 36, h: 34 }, facing: -1,
        };
        this.pve.allies.push(ally);
        this.emit('pve_summon', { dungeonId: this.pve.dungeonId, stageId: this.pve.stageId, ally });
        this.emit('toast', { text: `${enemy.name} 召唤了 ${ally.name}`, alert: true });
      }
    } else if (action.kind === 'wall') {
      // 原创护墙：双侧屏障，有寿命与生命；每回合递减，归零自动清理。
      this.pve.walls = this.pve.walls || [];
      if (!this.pve.walls.length) {
        const g = this.terrain.findGroundY(Math.trunc(enemy.x), 0, this.terrain.height - 1);
        const y = g.ok ? g.y : enemy.y;
        for (const [i, dx] of [-120, 120].entries()) {
          this.pve.walls.push({
            id: `wall-${this.round}-${i}`, x: enemy.x + dx, y,
            hp: action.wallHp || 300, maxHp: action.wallHp || 300,
            life: action.life || 3, alive: true,
            hitRect: { x: -12, y: -72, w: 24, h: 72 },
          });
        }
        this.emit('pve_wall', { dungeonId: this.pve.dungeonId, stageId: this.pve.stageId, walls: this.pve.walls });
        this.emit('toast', { text: `${enemy.name} 展开护墙`, alert: true });
      }
    } else if (action.kind === 'pulse' && player.alive
      && Math.abs(player.x - (action.centerX ?? enemy.x)) <= action.range) {
      player.hiddenTurns = 0;
      if (player.frostTurns != null) {
        player.frostTurns = null;
        this.emit('toast', { text: '受到震击，冰冻解除' });
      } else {
        const damage = Math.min(player.hp, action.damage);
        player.hp -= damage;
        player.flash = 1;
        player.hurtTimer = 0.35;
        this.stats.enemyHits += 1;
        this.stats.playerDamageTaken += damage;
        this.emit('toast', { text: `首领震击 · 受到 ${damage} 伤害`, alert: true });
        this.emit('sound', { name: 'explosion', weapon: enemy.weapon });
        if (player.hp <= 0) this.defeatLocked(player);
      }
    }
    this.phase = 'resolve';
    this.timer = RESOLVE_DELAY;
  }

  aiFallbackLocked() {
    const weapon = this.enemyWeapon();
    this.aiPlan = { angle: weapon.startAngle, force: 1200 };
    this.enemyAimTo = this.aiPlan.angle;
    this.aiPending = false;
  }

  chooseEnemyMoveTargetLocked() {
    const e = this.actors[1];
    const p = this.enemyTargetLocked();
    const sign = p.x > e.x ? 1 : -1;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const toward = this.rng.float64() < 0.65;
      const distance = 50 + this.rng.float64() * 220;
      let candidate = clamp(e.x + sign * distance, 110, WORLD_WIDTH - 110);
      if (!toward) candidate = clamp(e.x - sign * distance, 110, WORLD_WIDTH - 110);
      const g = this.terrain.findGroundY(Math.trunc(candidate), Math.trunc(e.y) - 36, Math.trunc(e.y) + 36);
      if (g.ok) return candidate;
    }
    return e.x;
  }

  emit(type, data) {
    this.seq += 1;
    this.eventLog.push({ seq: this.seq, type, data });
    if (this.eventLog.length > 512) this.eventLog = this.eventLog.slice(this.eventLog.length - 512);
  }

  eventsSince(seq) {
    return this.eventLog.filter((ev) => ev.seq > seq);
  }

  snapshot() {
    return buildSnapshot(this);
  }
}

function emptyStats() {
  return {
    playerShots: 0, playerHits: 0, enemyShots: 0, enemyHits: 0,
    playerDamageDealt: 0, playerDamageTaken: 0, playerHeals: 0, playerHealed: 0,
  };
}
