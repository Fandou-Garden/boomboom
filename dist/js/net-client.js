/**
 * Browser client for the authoritative Go battle server.
 *
 * The page no longer owns `Match` simulation. It renders the latest server
 * snapshot and sends intent commands over HTTP; server events arrive through
 * SSE. Local physics remains only for the non-firing aim recommendation.
 */
import { WORLD, PHYSICS, CONTROLS, BATTLE } from './config.js?v=72';
import { solveForceForAngle } from './ai.js?v=76';
import { muzzlePoint } from './physics.js?v=72';

import { THROW_ANIM_SECONDS, chargeForce } from './engine/constants.js?v=69';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const HURT_ANIM_SECONDS = 0.5;
const SHOT_EXTRAPOLATE_MAX = 0.06;
const ACTOR_SMOOTH_TAU = 22;

function emptyEffects() {
  return { particles: [], floats: [], muzzle: [], heal: [], booms: [], teleports: [], shake: 0, flash: 0 };
}

function signTo(fromX, toX) {
  return Math.sign(toX - fromX) || 1;
}

export class RemoteMatch {
  constructor({ terrain, onEvent = () => {}, lowPower = false, expectedScene = null } = {}) {
    this.terrain = terrain;
    this.onEvent = onEvent;
    this.lowPower = lowPower;
    this.expectedScene = expectedScene;

    this.phase = 'loading';
    this.turn = 0;
    this.round = 1;
    this.actors = [];
    this.player = null;
    this.enemy = null;
    this.wind = { value: 0, target: 0, label: '无风' };
    this.angle = CONTROLS.startAngle;
    this.angleMin = CONTROLS.angleMin;
    this.angleMax = CONTROLS.angleMax;
    this.weapon = null;
    this.enemyWeapon = null;
    this.weapons = [];
    // Locally chosen weapon awaiting server confirmation. A snapshot captured
    // before the select_weapon command was processed must not revert the HUD
    // back to the previous (default "fruit") weapon. Cleared once a snapshot
    // reports the chosen weapon or after a short timeout.
    this._pendingWeapon = null;
    this._pendingWeaponUntil = 0;
    this.force = 0;
    this.charging = false;
    this.chargeElapsed = 0;
    this.lastImpact = null;
    this.lastPlayerSummary = '—';
    this.lastPower = null;
    this.winner = null;
    this.shots = [];
    this.shot = null;
    this.selectedSkill = null;
    this.selectedBuffs = [];
    this.skillUses = {};
    this.skillDraft = null;
    this.draftInventory = {};
    this.ballSkill = null;
    this.guided = false;
    this.draftSelecting = false;
    // Skill cards are paid/highlighted optimistically. A snapshot captured
    // before the server processed the skill command still carries the old
    // counters; applying it would make the just-pressed card blink off. Hold
    // the local skill block until the server echoes this press (or a short
    // window expires), mirroring the `_pendingWeapon` guard below.
    this._pendingSkill = null;
    this._pendingPow = null;
    this._pendingCarry = null;
    this.powSelected = false;
    // 命令按发出顺序串行提交（skill → charge_release 不能被网络乱序颠倒）。
    this._commandChain = Promise.resolve();
    this._chargeSerial = 0;
    this._releasePending = false;
    this._healPending = false;
    // SOURCE: FlyCommand / UseFlySkill — carry (fly/teleport) ball state.
    this.carryArmed = false;
    this.canCarry = false;
    this.energy = 0;
    this.stamina = BATTLE.staminaMax;
    this.deputyWeapon = null;
    this.healsRemaining = 0;
    this.countdown = BATTLE.countdownSeconds;
    this.showCountdown = false;
    this.stats = {};
    this.time = 0;
    this.visualTime = 0;
    this.actorAnim = [
      { fireAt: -Infinity, hurtAt: -Infinity },
      { fireAt: -Infinity, hurtAt: -Infinity },
    ];
    this.effects = emptyEffects();
    this.playerVolley = null;
    this.recommendationCache = null;
    this._recommendationPendingKey = null;

    this.connected = false;
    this.connectionError = '';
    this._chargeStartedAt = 0;
    this._releaseAt = 0;
    this._localCharging = false;
    this._pendingAngle = null;
    this._angleSending = false;
    this._lastAngleSent = 0;
    this._angleDirtyUntil = 0;
    this._lastMoveDir = 0;
    this._lastMoveSent = 0;
    this._appliedCraters = 0;
    this._freshReset = false;
    this._resetEventSeen = false;
    this._windOverride = null;
    this._energyOverride = null;
    this._hpOverride = null;
    this._readyResolve = null;
    this._readyReject = null;
    this._readyPromise = new Promise((resolve, reject) => {
      this._readyResolve = resolve;
      this._readyReject = reject;
    });
    this._readyTimer = window.setTimeout(() => {
      if (this.phase === 'loading') {
        this._readyReject?.(new Error('连接战斗引擎超时：本地请确认 npm start；静态站请检查 standalone-api.js 与 data/*.fore.map 是否可访问'));
      }
    }, 30000);

    this._source = null;
    // 服务端每 40ms 推一份「完整」快照（实测 ~9KB，25 条/秒）。主线程被长任务
    // 顶住时 SSE 消息只能在事件队列里排队，恢复后如果逐条 _applyState，就会把
    // 卡顿期间的历史状态一口气补演一遍——这正是「恢复流畅后积压动作连续执行」
    // 的来源。快照是幂等的全量状态，所以这里只留最新一份，交给帧循环每帧
    // 最多应用一次：中间帧直接丢弃，不会回放历史。
    this._pendingState = null;
    this._stateReceived = 0;
    this._stateApplied = 0;
    this._stateSuperseded = 0;
    this.netMs = 0;
    // 战斗事件（命中/开炮/爆炸）有顺序语义，不能像快照一样丢弃，但必须限量
    // 消费：一次卡顿积压 20 条事件时，不能让它们在同一次 rAF 里全部触发音效
    // 和特效。每帧固定预算，超出部分留到后续帧，队列本身设上限兜底。
    this._eventQueue = [];
    this._eventsDropped = 0;
    this._connect();
  }

  ready() {
    return this._readyPromise;
  }

  dispose() {
    this._disposed = true;
    this._commandAbort?.abort();
    window.clearTimeout(this._readyTimer);
    this._readyReject?.(new DOMException('战斗已离开', 'AbortError'));
    this._readyResolve = this._readyReject = null;
    this._source?.close();
    this._source = null;
    this._pendingState = null;
    this._eventQueue.length = 0;
    this.terrain = null;
    this.onEvent = () => {};
    this.connected = false;
  }

  _connect() {
    if (typeof EventSource === 'undefined' || (location.protocol === 'file:' && !window.__GUNNY_OFFLINE__)) {
      this.connectionError = '请通过 HTTP 服务打开页面';
      this._readyReject?.(new Error(this.connectionError));
      return;
    }
    this._source = new EventSource('/api/events');
    this._source.addEventListener('open', () => {
      if (this._disposed) return;
      this.connected = true;
      this.connectionError = '';
    });
    this._source.addEventListener('state', (event) => {
      if (this._disposed) return;
      // 只覆盖、不排队：解析放在这里（轻），状态应用到帧循环里做（重）。
      try {
        // 覆盖前先记一笔：这条被合并掉的历史快照不会再去驱动任何动作。
        if (this._pendingState) this._stateSuperseded += 1;
        this._pendingState = JSON.parse(event.data);
        this._stateReceived += 1;
        // 启动阶段（phase === 'loading'）主循环还没跑，boot 正 await ready()。
        // 第一条快照必须立刻应用，否则合并策略会把 ready 拖到第一帧之后。
        if (this.phase === 'loading') this._drainNetwork();
      } catch (error) {
        console.error('bad server state', error);
      }
    });
    this._source.addEventListener('game', (event) => {
      if (this._disposed) return;
      try {
        this._enqueueGameEvent(JSON.parse(event.data));
      } catch (error) {
        console.error('bad server event', error);
      }
    });
    this._source.addEventListener('error', () => {
      if (this._disposed) return;
      this.connected = false;
      this.connectionError = '战斗引擎连接中断，正在重连…';
      if (this.phase === 'loading') {
        this._readyReject?.(new Error('无法连接战斗引擎：本地请先运行 npm start'));
      }
    });
  }

  /**
   * 战斗事件入队（限量）。
   * 'reset' 是地图/坑洞重置的唯一信号，任何时候都不能被挤掉；其余事件在队列
   * 溢出时丢最旧的——它们只驱动一次性的音效与飘字，丢一条不影响权威状态。
   */
  _enqueueGameEvent(ev) {
    if (!ev || typeof ev !== 'object') return;
    const MAX = 60;
    this._eventQueue.push(ev);
    if (this._eventQueue.length <= MAX) return;
    const idx = this._eventQueue.findIndex((e) => e.type !== 'reset');
    if (idx >= 0) {
      this._eventQueue.splice(idx, 1);
      this._eventsDropped += 1;
    }
  }

  /**
   * 每帧的网络消费点：快照取最新一份、事件按配额取。
   * 这是「输入状态快照，而不是动作队列」的落点——卡顿期间攒下的历史快照
   * 在这里被自然合并成最后一帧，恢复后不会补演。
   */
  _drainNetwork() {
    if (this._pendingState) {
      const ev = this._pendingState;
      this._pendingState = null;
      this._stateApplied += 1;
      this._applyState(ev);
    }
    // 每帧最多 2 条事件：一发炮弹的命中链路通常 1-3 条，正常帧内不会被迫等待。
    let budget = 2;
    while (budget > 0 && this._eventQueue.length) {
      const ev = this._eventQueue.shift();
      budget -= 1;
      this._applyGameEvent(ev);
    }
  }

  _applyState(ev) {
    const s = ev?.data;
    if (!s || s.phase === 'idle' || !Array.isArray(s.actors) || s.actors.length < 2) return;
    const scene = this.expectedScene;
    if (scene && (s.battleId !== scene.battleId || s.mapId !== scene.mapId
      || (s.pve?.dungeonId ?? null) !== scene.dungeonId
      || (s.pve?.stageId ?? null) !== scene.stageId)) return;
    const now = performance.now();
    this.phase = s.phase;
    this.turn = s.turn;
    this.round = s.round;
    this.pve = s.pve || null;
    this.enemyAimElapsed = s.enemyAimElapsed || 0;
    this.previousWind = Number.isFinite(s.previousWind) ? s.previousWind : null;
    const nowMs = performance.now();
    if (this._windOverride && nowMs < this._windOverride.until) {
      this.wind = { value: this._windOverride.value, target: this._windOverride.target, label: this.windLabel() };
      if (s.wind === this._windOverride.value && s.windTarget === this._windOverride.target) this._windOverride = null;
    } else {
      this._windOverride = null;
      this.wind = { value: s.wind, target: s.windTarget, label: s.windLabel || this.windLabel() };
    }
    const prevActors = this.actors;
    this.actors = s.actors;
    this.player = s.actors[0];
    this.enemy = s.actors[1];
    for (let i = 0; i < this.actors.length; i += 1) {
      const actor = this.actors[i];
      const prev = prevActors[i]?.id === actor.id ? prevActors[i] : null;
      // Date the throw from the same snapshot that supplies the projectile.
      // A delayed SSE fire event must not replay an already released throw.
      this.actorAnim[i].fireAt = actor.fireTimer > 0
        ? nowMs - (THROW_ANIM_SECONDS - actor.fireTimer) * 1000 : -Infinity;
      actor.renderX = prev?.renderX ?? actor.x;
      actor.renderY = prev?.renderY ?? actor.y;
      actor.walkPhase = prev?.walkPhase ?? 0;
      // 服务端快照不一定在每一帧都带 WalkDirection（节点服务端只按变化发移动）。
      // 本地按键状态才是玩家头/身体转向的权威，覆盖快照里偶发的 0，避免走路时头不转。
      if (i === 0) actor.walkDirection = this._lastMoveDir || 0;
    }
    if (this._hpOverride && nowMs < this._hpOverride.until) {
      const a = this.actors[this._hpOverride.index];
      if (a) {
        a.maxHp = Math.max(a.maxHp, this._hpOverride.hp + BATTLE.healAmount);
        a.hp = this._hpOverride.hp;
        a.alive = true;
      }
      if (s.actors[this._hpOverride.index]?.hp >= this._hpOverride.hp) this._hpOverride = null;
    } else {
      this._hpOverride = null;
    }
    this.shots = Array.isArray(s.shots) ? s.shots : [];
    for (const shot of this.shots) shot.stateAt = nowMs;
    const tracked = s.shot
      ? this.shots.find((shot) => shot.slot === s.shot.slot && shot.volleyId === s.shot.volleyId)
      : null;
    this.shot = tracked || s.shot || null;
    if (this.shot && !Number.isFinite(this.shot.stateAt)) this.shot.stateAt = nowMs;
    this._syncShotVisuals(nowMs);
    this._syncActorAnimations(nowMs);
    this.lastImpact = s.lastImpact || null;
    this.lastPlayerSummary = s.lastPlayerSummary || '—';
    this.lastPower = s.lastPower ?? null;
    this.winner = s.winner ?? null;
    // A skill press spends a card and lights the slot locally at once. Keep
    // that optimistic state through any stale snapshot captured before the
    // server applied the command; otherwise the slot blinks off for the whole
    // command round-trip. The guard clears on the first snapshot that echoes
    // the press or after a bounded window if the server never answers.
    let staleSkill = false;
    if (this._pendingSkill) {
      const p = this._pendingSkill;
      const echoed = (s.skillPlayed?.[p.id] || 0) >= p.played;
      if (echoed || nowMs >= p.until || s.round !== p.round || s.phase !== 'player') {
        this._pendingSkill = null;
      } else {
        staleSkill = true;
      }
    }
    if (!staleSkill) {
      this.selectedSkill = s.selectedSkill || null;
      this.selectedBuffs = Array.isArray(s.selectedBuffs) ? s.selectedBuffs : [];
      this.skillUses = s.skillUses || {};
      this.skillPlayed = s.skillPlayed || {};
      this.attackStacks = s.attackStacks || 0;
    }
    // Keep a just-selected weapon stable against in-flight stale snapshots.
    if (this._pendingWeapon && nowMs < this._pendingWeaponUntil && s.weapon !== this._pendingWeapon) {
      // ignore the stale weapon from this snapshot
    } else {
      if (this._pendingWeapon && s.weapon === this._pendingWeapon) {
        this._pendingWeapon = null;
      }
      this.weapon = s.weapon || this.weapon;
      if (Number.isFinite(s.angleMin)) this.angleMin = s.angleMin;
      if (Number.isFinite(s.angleMax)) this.angleMax = s.angleMax;
    }
    this.enemyWeapon = s.enemyWeapon || this.enemyWeapon;
    this.weapons = Array.isArray(s.weapons) ? s.weapons : this.weapons;
    const pow = this._pendingPow;
    if (!pow || s.powSelected === pow.selected || nowMs >= pow.until || s.phase !== 'player') {
      this._pendingPow = null;
      this.powSelected = !!s.powSelected;
    }
    const carry = this._pendingCarry;
    if (!carry || !!s.carryArmed === carry.armed || nowMs >= carry.until
      || s.phase !== 'player' || s.round !== carry.round || !s.canCarry) {
      this._pendingCarry = null;
      this.carryArmed = !!s.carryArmed;
    }
    this.canCarry = !!s.canCarry;
    this.skillDraft = s.skillDraft ?? null;
    this.draftInventory = s.draftInventory ?? {};
    this.ballSkill = s.ballSkill ?? null;
    this.guided = !!s.guided;
    if (this._energyOverride && nowMs < this._energyOverride.until) {
      this.energy = this._energyOverride.value;
      if (s.energy >= this._energyOverride.value) this._energyOverride = null;
    } else {
      this._energyOverride = null;
      this.energy = s.energy || 0;
    }
    // Stamina is a real resource now (skills spend it); mirror the engine value.
    // During the skill guard the local copy already reflects the card's cost,
    // so a stale snapshot must not refund it visually.
    if (!staleSkill) this.stamina = Number.isFinite(s.stamina) ? s.stamina : BATTLE.staminaMax;
    this.deputyWeapon = s.deputyWeapon ?? null;
    this.healsRemaining = s.healsRemaining ?? 0;
    this.countdown = s.countdown ?? 0;
    this.showCountdown = !!s.showCountdown;
    this.stats = s.stats || {};
    this.time = s.time || 0;

    if (this._localCharging && s.phase === 'player' && this.player.alive) {
      this.charging = true;
    } else if (this._localCharging) {
      // 权威端已结束这次蓄力（力度回落到 0 跳回合等）：本地同步收尾，不再按住。
      this._localCharging = false;
      this.charging = false;
      this.force = 0;
      this.chargeElapsed = 0;
      this.onEvent('charge-lost', {});
    } else if (this._releasePending || now < this._releaseAt + 350) {
      this.charging = false;
      this.force = 0;
      this.chargeElapsed = 0;
    } else {
      this.charging = !!s.charging;
      this.force = s.force || 0;
      this.chargeElapsed = s.chargeElapsed || 0;
      if (s.charging) {
        this._chargeStartedAt = now - this.chargeElapsed * 1000;
      }
    }
    // 蓄力期间角度锁定为玩家最后看到的有效角度：迟到的旧快照不能把它拉回去。
    if (now >= this._angleDirtyUntil && !this._localCharging && !this._releasePending
        && !this._angleSending && this._pendingAngle == null && !this._pendingWeapon) {
      this.angle = s.angle;
    }
    this._syncCraters(s.craters || []);

    if (this.phase !== 'loading') {
      window.clearTimeout(this._readyTimer);
      this._readyResolve?.();
      this._readyResolve = null;
      this._readyReject = null;
    }
  }

  _syncCraters(craters) {
    if (!this.terrain) return;
    if (craters.length < this._appliedCraters) {
      this.terrain.reset();
      this._appliedCraters = 0;
      this.recommendationCache = null;
    }
    for (let i = this._appliedCraters; i < craters.length; i += 1) {
      const c = craters[i];
      const result = this.terrain.carveSource(c.x, c.y, c.art, c.kind || 'medium');
      this.lastCraterRemoved = result?.removed ?? 0;
    }
    if (craters.length !== this._appliedCraters) this.recommendationCache = null;
    this._appliedCraters = craters.length;
  }

  _applyGameEvent(ev) {
    const type = ev?.type;
    const data = ev?.data || {};
    if (type === 'state') return;
    if (type === 'reset') {
      this._resetEventSeen = true;
      this.terrain?.reset();
      this._appliedCraters = 0;
      this.playerVolley = null;
      this.effects = emptyEffects();
      this.recommendationCache = null;
      this._localCharging = false;
      this.charging = false;
      this.force = 0;
      this.actorAnim = [
        { fireAt: -Infinity, hurtAt: -Infinity },
        { fireAt: -Infinity, hurtAt: -Infinity },
      ];
      this.angle = this.weapons.find((w) => w.id === this.weapon)?.startAngle ?? CONTROLS.startAngle;
      this.onEvent('reset', data);
      return;
    }
    if (type === 'fire') {
      if (data.actor === 0 && !data.followup) {
        this.playerVolley = {
          from: { x: data.x, y: data.y },
          impacts: [],
          skill: data.skill || null,
          weapon: data.weapon || this.weapon,
          pow: !!data.pow,
          force: data.force,
          angle: data.angle,
          shells: data.shells,
        };
      }
      this.onEvent('fire', {
        owner: data.actor,
        shells: data.shells,
        shell: data.shell || 0,
        followup: !!data.followup,
        skill: data.skill,
        weapon: data.weapon,
        pow: data.pow,
        force: data.force,
        angle: data.angle,
        direction: data.direction,
        ballSkill: data.ballSkill,
      });
      return;
    }
    if (type === 'impact') {
      if (data.damage > 0 || data.critical > 0) this._markHurt(1 - data.owner);
      this._spawnImpact(data);
      if (data.owner === 0 && this.playerVolley) {
        this.playerVolley.impacts.push({ x: data.x, y: data.y, type: data.type, damage: data.damage || 0, critical: data.critical || 0 });
        if (this.playerVolley.impacts.length > 8) this.playerVolley.impacts.shift();
      }
      this.onEvent('impact', data);
      return;
    }
    if (type === 'heal') {
      const p = this.player;
      if (p) this.effects.heal.push({ x: p.x, y: p.y - 20, life: 0.9, maxLife: 0.9 });
      this.effects.floats.push({
        x: p?.x ?? 0, y: (p?.y ?? 0) - 80, text: `+${data.amount}`,
        color: '#7dffab', life: 1.2, maxLife: 1.2,
      });
      this.onEvent('heal', { ...data, maxHp: data.maxHp ?? p?.maxHp });
      return;
    }
    if (type === 'turn') {
      this.onEvent('turn', data);
      return;
    }
    if (type === 'gameover') {
      this.onEvent('gameover', { ...data, stats: { ...this.stats }, round: this.round });
      return;
    }
    if (type === 'sound' && data.name === 'fire' && data.ballSkill !== 'cure') this._spawnMuzzle(data);
    // PvE 的预警/阶段/转场是权威事件，必须送到 main.js 的 handleEvent：
    // 前两者驱动提示，pve_stage 让前端只换场景，不另开一条 battle。
    if (type === 'toast' || type === 'sound' || type === 'skill-select' || type === 'weapon-select' || type === 'pow-select'
      || type === 'volley-resolve' || type === 'fallout' || type === 'wind' || type === 'carry' || type === 'translate'
      || type === 'pve_attack' || type === 'pve_phase' || type === 'pve_stage' || type === 'pve_stage_error') {
      this.onEvent(type, data);
    }
  }

  _spawnMuzzle(data) {
    const actor = this.actors[data.actor];
    if (!actor) return;
    // 枪口方向与人物朝向同源（服务端快照的 facing 已每帧面向对手）。
    const direction = Math.sign(actor.facing) || signTo(actor.x, this.actors[1 - data.actor]?.x ?? actor.x);
    const muzzle = muzzlePoint(actor, data.angle, direction);
    this.effects.muzzle.push({
      x: muzzle.x, y: muzzle.y, angle: data.angle, direction, life: 0.2, maxLife: 0.2,
      weapon: actor.weapon, pow: !!data.pow, carry: !!data.carry,
    });
    this.effects.shake = Math.max(this.effects.shake, 3);
  }

  _spawnImpact(data) {
    if (data.ballSkill === 'cure') {
      if (data.type !== 'out') this.effects.heal.push({ x: data.x, y: data.y, life: 0.6, maxLife: 0.6 });
      return;
    }
    // SOURCE: BallList ID=3 BombPartical="3" Crater=""。飞行弹落点只播
    // blastOutMovie3 青白光柱 + 人物传送特效；原版不挖坑、不生成泥土粒子，
    // 也不显示 MISS/伤害浮字（这一发不造成伤害，只是把 owner 传到落点）。
    if (data?.type === 'carry') {
      this.effects.booms.push({ x: data.x, y: data.y, art: '3', age: 0 });
      return;
    }
    // 爆炸动画按命中弹的 BombPartical 选择：Crater 与 BombPartical 在原版
    // BallList 中同源（321/331/381/391），炮弹落地/命中才播放，飞出战场不播。
    if (data && data.type !== 'out' && data.craterArt) {
      this.effects.booms.push({ x: data.x, y: data.y, art: String(data.craterArt), age: 0 });
    }
    const count = this.lowPower ? 12 : 26;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 35 + Math.random() * 190;
      const smoke = i % 3 === 0;
      this.effects.particles.push({
        x: data.x + (Math.random() - 0.5) * 18,
        y: data.y + (Math.random() - 0.5) * 12,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 60,
        size: smoke ? 10 + Math.random() * 18 : 2 + Math.random() * 5,
        color: smoke ? 'rgba(91, 74, 58, 0.75)' : (i % 2 ? '#7a5a3d' : '#c49a6c'),
        shape: smoke ? 'smoke' : (i % 2 ? 'rock' : 'dirt'),
        smoke,
        life: 0.5 + Math.random() * 0.75,
        maxLife: 0.5 + Math.random() * 0.75,
      });
    }
    // SOURCE: SimpleBomb.BombImp -> Living.TakeDamage(source, ref damage,
    // ref critical, "Fire"). The victim loses damage + critical and the
    // original client draws the critical as a second, larger number.
    const total = (data.damage || 0) + (data.critical || 0);
    if (total > 0) {
      this.effects.floats.push({
        x: data.x, y: data.y - 42, text: `-${total}`,
        color: '#ffd36a', life: 1.15, maxLife: 1.15,
      });
      if (data.critical > 0) {
        this.effects.floats.push({
          x: data.x, y: data.y - 86, text: `暴击 -${data.critical}`,
          color: '#ff6b4a', life: 1.35, maxLife: 1.35, size: 30, weight: 900,
        });
      }
      this.effects.shake = Math.min(22, 7 + total / 35);
    } else if (data.type !== 'out') {
      this.effects.floats.push({
        x: data.x, y: data.y - 34, text: 'MISS', color: '#ffb38b', life: 0.9, maxLife: 0.9,
      });
    }
    this.effects.flash = Math.min(0.7, 0.28 + total / 1200);
  }

  _markHurt(index) {
    if (!Number.isInteger(index) || index < 0 || index > 1) return;
    this.actorAnim[index].hurtAt = performance.now();
    const actor = this.actors[index];
    if (actor) actor.hurtTimer = HURT_ANIM_SECONDS;
  }

  _syncShotVisuals(nowMs) {
    for (const shot of this.shots) {
      if (!Number.isFinite(shot.stateAt)) shot.stateAt = nowMs;
      const age = clamp((nowMs - shot.stateAt) / 1000, 0, SHOT_EXTRAPOLATE_MAX);
      shot.renderX = shot.x + (shot.vx || 0) * age + 0.5 * (shot.ax || 0) * age * age;
      shot.renderY = shot.y + (shot.vy || 0) * age + 0.5 * (shot.ay || 0) * age * age;
    }
    if (this.shot && !this.shots.includes(this.shot)) {
      if (!Number.isFinite(this.shot.stateAt)) this.shot.stateAt = nowMs;
      const age = clamp((nowMs - this.shot.stateAt) / 1000, 0, SHOT_EXTRAPOLATE_MAX);
      this.shot.renderX = this.shot.x + (this.shot.vx || 0) * age + 0.5 * (this.shot.ax || 0) * age * age;
      this.shot.renderY = this.shot.y + (this.shot.vy || 0) * age + 0.5 * (this.shot.ay || 0) * age * age;
    }
  }

  _syncActorAnimations(nowMs) {
    for (let i = 0; i < this.actors.length; i += 1) {
      const actor = this.actors[i];
      const anim = this.actorAnim[i];
      if (!actor || !anim) continue;
      // 动画计时耗尽后必须归零，否则 fireTimer/hurtTimer 会卡在最后一个
      // 正值，导致 renderer 判定「仍在发射/受击」，人物永久停在发射或受击
      // 姿态、武器永久显示，无法恢复待机。
      const fireLeft = THROW_ANIM_SECONDS - (nowMs - anim.fireAt) / 1000;
      actor.fireTimer = fireLeft > 0 ? fireLeft : 0;
      const hurtLeft = HURT_ANIM_SECONDS - (nowMs - anim.hurtAt) / 1000;
      actor.hurtTimer = hurtLeft > 0 ? hurtLeft : 0;
    }
  }

  update(dt) {
    const now = performance.now();
    // 先消费网络：正常情况下每帧一份快照；卡顿后会多份合并成一份。
    // netMs 只给主循环的分段计时用，不参与任何游戏逻辑。
    const tNet = performance.now();
    this._drainNetwork();
    this.netMs = performance.now() - tNet;
    this.visualTime += dt;

    const smooth = 1 - Math.exp(-ACTOR_SMOOTH_TAU * dt);
    for (const actor of this.actors) {
      if (!Number.isFinite(actor.renderX)) actor.renderX = actor.x;
      if (!Number.isFinite(actor.renderY)) actor.renderY = actor.y;
      const jump = Math.hypot(actor.x - actor.renderX, actor.y - actor.renderY);
      if (jump > 140) {
        actor.renderX = actor.x;
        actor.renderY = actor.y;
      } else {
        actor.renderX += (actor.x - actor.renderX) * smooth;
        // Vertical smoothing is disabled while airborne: the character must
        // land exactly on the authoritative terrain, not sink into it.
        actor.renderY = actor.falling || actor.grounded === false
          ? actor.y
          : actor.renderY + (actor.y - actor.renderY) * smooth;
      }
      actor.walkPhase = (actor.walkPhase || 0) + (actor.walkDirection ? dt * 7.2 : 0);
    }
    this._syncActorAnimations(now);

    this._syncShotVisuals(now);

    if (this._localCharging) {
      this.chargeElapsed = Math.max(0, (now - this._chargeStartedAt) / 1000);
      this.force = this.forceForElapsed(this.chargeElapsed);
    }
    if (!this.charging && this.phase === 'player' && !this._angleSending
        && this._pendingAngle != null && now - this._lastAngleSent >= 34) {
      const value = this._pendingAngle;
      this._angleSending = true;
      this._lastAngleSent = now;
      this._pendingAngle = null;
      void this._post({ type: 'aim_absolute', value }).then(() => {
        this._angleSending = false;
        // Let the state following a slow acknowledgement reach the HUD.
        this._angleDirtyUntil = Math.max(this._angleDirtyUntil, performance.now() + 320);
      });
    }
    const e = this.effects;
    for (const p of e.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 620 * dt;
      p.vx *= 0.985;
    }
    e.particles = e.particles.filter((p) => p.life > 0);
    for (const f of e.floats) { f.life -= dt; f.y -= 26 * dt; }
    e.floats = e.floats.filter((f) => f.life > 0);
    for (const m of e.muzzle) m.life -= dt;
    e.muzzle = e.muzzle.filter((m) => m.life > 0);
    for (const h of e.heal) h.life -= dt;
    e.heal = e.heal.filter((h) => h.life > 0);
    // 原版命中爆炸 blastOutMovie<BombPartical> 是 24fps × 51 帧 ≈ 2.1s。
    for (const b of e.booms) b.age += dt;
    e.booms = e.booms.filter((b) => b.age < 2.2);
    // asset.game.transmittedEffoct 14 帧 @24fps ≈ 0.58s。
    for (const t of (e.teleports || [])) t.age += dt;
    e.teleports = (e.teleports || []).filter((t) => t.age < 0.6);
    e.shake *= Math.exp(-5.5 * dt);
    e.flash = Math.max(0, e.flash - dt * 1.8);
  }

  /** 与权威引擎同一条蓄力曲线（engine/constants.chargeForce）。 */
  forceForElapsed(elapsedSeconds) {
    return chargeForce(elapsedSeconds);
  }

  /**
   * 串行提交：每个命令等上一个收到响应（或超时）后再发。HTTP 下多个 POST
   * 可能乱序到达，「最后一张技能后立刻松手」必须让引擎先收技能再锁定发射。
   */
  _post(body) {
    const send = () => {
      if (this._disposed) return null;
      // A direction is continuous input. An older queued direction should
      // never move the actor after the player has let go or reversed it.
      if (body.type === 'move' && body.dir !== this._lastMoveDir) return null;
      const controller = this._commandAbort = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? window.setTimeout(() => controller.abort(), 4000) : 0;
      return fetch('/api/command', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller?.signal,
      }).then(async (response) => {
        if (!response.ok) throw new Error((await response.text()) || `HTTP ${response.status}`);
        return response.json().catch(() => ({}));
      }).catch((error) => {
        console.warn('server command failed', body.type, error);
        return null;
      }).finally(() => {
        window.clearTimeout(timer);
        this._commandAbort = null;
      });
    };
    const next = this._commandChain.then(send, send);
    this._commandChain = next.catch(() => {});
    return next;
  }

  movePlayer(direction, dt) {
    const dir = Math.sign(direction) || 0;
    const now = performance.now();
    // 本地视觉转向先写，快照到达后再由 _applySnapshot 用 _lastMoveDir 兜底。
    if (this.player) this.player.walkDirection = dir;
    if (dir === this._lastMoveDir && now - this._lastMoveSent < 500) return;
    this._lastMoveDir = dir;
    this._lastMoveSent = now;
    if (dir) this._post({ type: 'move', dir });
  }

  stopMoving() {
    if (this.player) this.player.walkDirection = 0;
    if (this._lastMoveDir === 0) return;
    this._lastMoveDir = 0;
    this._lastMoveSent = performance.now();
    this._post({ type: 'move', dir: 0 });
  }

  /**
   * 服务端权威的暂停：POST pause/resume，服务端 tick 停住模拟。
   * 只冻结时钟，不提交任何战斗结果，也不改变回合与血量。
   */
  setServerPaused(pausedNow) {
    if (this._serverPaused === !!pausedNow) return;
    this._serverPaused = !!pausedNow;
    this._post({ type: pausedNow ? 'pause' : 'resume' });
  }

  setAngle(delta) {
    return this.setAngleAbsolute(this.angle + delta);
  }

  setAngleAbsolute(value) {
    if (this.phase !== 'player' || this.charging || this._releasePending || !Number.isFinite(value)) return false;
    const angle = clamp(value, this.angleMin, this.angleMax);
    if (this.angle === angle) return true;
    this.angle = angle;
    this._pendingAngle = this.angle;
    this._angleDirtyUntil = performance.now() + 320;
    return true;
  }

  startCharge() {
    if (this.phase !== 'player' || this.charging || this._releasePending || !this.player?.alive) return false;
    this._pendingAngle = null;
    this._localCharging = true;
    this.charging = true;
    this._chargeStartedAt = performance.now();
    this.chargeElapsed = 0;
    this.force = 0;
    this._chargeSerial += 1;
    const serial = this._chargeSerial;
    void this._post({ type: 'charge_start', angle: this.angle, serial }).then((ok) => {
      if (ok || this._disposed || !this._localCharging || this._chargeSerial !== serial) return;
      this._localCharging = this.charging = false;
      this.force = this.chargeElapsed = 0;
      this.onEvent('charge-lost', {});
    });
    return true;
  }

  /** 松手事件当下采样按住时长；前端立即确认，权威引擎校验后算最终力度。 */
  releaseCharge() {
    if (!this.charging) return false;
    const elapsed = Math.max(0, (performance.now() - this._chargeStartedAt) / 1000);
    this._localCharging = false;
    this.charging = false;
    this._releaseAt = performance.now();
    this.chargeElapsed = 0;
    this.force = 0;
    // 排在已提交的 skill/pow 之后（_post 串行），引擎先收技能再锁定本发。
    this._releasePending = true;
    void this._post({ type: 'charge_release', value: elapsed, serial: this._chargeSerial }).then(() => {
      this._releasePending = false;
    });
    return true;
  }

  cancelCharge() {
    if (!this.charging) return false;
    this._localCharging = false;
    this.charging = false;
    this.chargeElapsed = 0;
    this.force = 0;
    this._releaseAt = performance.now();
    this._post({ type: 'charge_cancel', serial: this._chargeSerial });
    return true;
  }

  // Owned skills stay owned for the match; pressing toggles them on/off and
  // charges/refunds stamina once. The authoritative snapshot mirrors this.
  toggleSkill(id) {
    // 蓄力中也可出牌：只准备本次松手用的攻击，不立即发射。
    if (this.phase !== 'player' || this._releasePending || this.ballSkill === 'cure' || !this.player?.alive) return false;
    const uses = this.skillUses?.[id] ?? 0;
    if (uses <= 0) return false;
    const def = BATTLE.skillDefs[id];
    const cost = def?.staminaCost || 0;
    const boost = def?.kind === 'boost';
    const lit = boost ? this.selectedBuffs.includes(id) : this.selectedSkill === id;
    if (lit) {
      if (Number.isFinite(this.stamina)) this.stamina = Math.min(BATTLE.staminaMax, this.stamina + cost);
      this.skillPlayed = { ...(this.skillPlayed || {}) };
      this.skillPlayed[id] = 0;
      if (boost) this.selectedBuffs = this.selectedBuffs.filter((s) => s !== id);
      else { this.selectedSkill = ''; this.attackStacks = 0; }
    } else {
      if (Number.isFinite(this.stamina) && this.stamina < cost) {
        this.onEvent('toast', { text: `体力不足：${def?.label || id} 需要 ${cost}`, alert: true });
        return false;
      }
      if (Number.isFinite(this.stamina)) this.stamina = Math.max(0, this.stamina - cost);
      this.skillPlayed = { ...(this.skillPlayed || {}) };
      this.skillPlayed[id] = 1;
      if (boost) this.selectedBuffs = [...this.selectedBuffs, id];
      else { this.selectedSkill = id; this.attackStacks = 1; }
    }
    this._pendingSkill = { id, played: this.skillPlayed[id], round: this.round, until: performance.now() + 1500 };
    this._post({ type: 'skill', skill: id });
    return true;
  }

  selectWeapon(id) {
    if (this.phase !== 'player' || this.charging) return false;
    if ((this.stats?.playerShots ?? 0) > 0) return false;
    const def = this.weapons.find((w) => w.id === id);
    if (!def) return false;
    this.weapon = id;
    // Hold this choice against stale snapshots until the server echoes it.
    this._pendingWeapon = id;
    this._pendingWeaponUntil = performance.now() + 1500;
    this.angleMin = def.angleMin;
    this.angleMax = def.angleMax;
    this.angle = def.startAngle;
    this._pendingAngle = null;
    this._post({ type: 'select_weapon', weapon: id });
    return true;
  }

  togglePow() {
    if (this.phase !== 'player' || this._releasePending || !this.player?.alive || this.ballSkill) return false;
    if (this.energy < BATTLE.energyMax && !this.powSelected) return false;
    this.powSelected = !this.powSelected;
    this._pendingPow = { selected: this.powSelected, until: performance.now() + 1500 };
    this._post({ type: 'pow', value: this.energy });
    return true;
  }

  // SOURCE: FlyCommand.cs (cmd 40) / Player.UseFlySkill() -> SetBall(3).
  // Arms the next shot as a zero-damage teleport ball; once per own turn.
  toggleCarry() {
    if (this.phase !== 'player' || this._releasePending || !this.player?.alive || this.ballSkill || this.guided || !this.canCarry) return false;
    this.carryArmed = !this.carryArmed;
    const pending = { armed: this.carryArmed, round: this.round, until: performance.now() + 1500 };
    this._pendingCarry = pending;
    void this._post({ type: 'carry', armed: pending.armed }).then((result) => {
      if (result || this._pendingCarry !== pending) return;
      this._pendingCarry = null;
      this.carryArmed = !pending.armed;
      this.onEvent('toast', { text: '飞行操作提交失败，请重试', alert: true });
    });
    return true;
  }

  submitDraftChoice({ index, skill, reroll }) {
    const draft = this.skillDraft;
    if (!skill || draft?.choices[index] !== skill || this.draftSelecting || (reroll && draft.rerolled?.[index])) return false;
    this.draftSelecting = true;
    void this._post({ type: reroll ? 'reroll_skill' : 'choose_skill', draft: draft.index, index, skill }).then((result) => {
      if (!result && this.skillDraft?.index === draft.index) {
        this.onEvent('toast', { text: '选牌操作提交失败，请重试', alert: true });
      }
    }).finally(() => {
      this.draftSelecting = false;
    });
    return true;
  }

  useDraftSkill(id) {
    if (this.phase !== 'player' || this._releasePending || !this.player?.alive || this.ballSkill === 'cure'
        || !(this.draftInventory[id] > 0)) return false;
    void this._post({ type: 'use_draft_skill', skill: id });
    return true;
  }

  // SOURCE: GameLocalPlayer.as:271 — ClassUtils.CreatInstance(
  // "asset.game.transmittedEffoct") → game.swf DefineSprite_745，14 帧
  // 124×279 青绿光柱 + 白色星芒，挂在被传送的人物身上。
  // 原版没有程序化粒子环；这里只记录落点，帧由 Renderer 播放。
  spawnTranslateEffect(x, y) {
    this.effects.teleports.push({ x, y, age: 0 });
  }

  canHeal() {
    return !!this.deputyWeapon && this.phase === 'player'
      && !this._releasePending && !this._healPending && !!this.player?.alive && !this.player.falling
      && this.healsRemaining > 0 && this.stamina >= this.deputyWeapon.staminaCost
      && !this.ballSkill && !this.carryArmed && !this.powSelected && !this.guided;
  }

  healPlayer() {
    if (!this.canHeal()) return false;
    this._healPending = true;
    void this._post({ type: 'heal' }).finally(() => { this._healPending = false; });
    return true;
  }

  async fire(actor = 0, angle = this.angle, force = this.force) {
    if (actor === 0 && this.phase !== 'player') return false;
    const ok = await this._post({ type: 'fire', actor, angle, force, wind: this.wind.value, windSet: true });
    if (!ok) return false;
    const deadline = performance.now() + 900;
    while (performance.now() < deadline && this.phase === 'player') {
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
    return true;
  }

  setWind(value, target = Math.round(value * 10)) {
    this.wind = { value, target, label: value > 0 ? '向右' : value < 0 ? '向左' : '无风' };
    this._windOverride = { value, target, until: performance.now() + 1200 };
    this.recommendationCache = null;
    this._post({ type: 'debug_set_wind', value, target });
  }

  setHp(index, hp) {
    const actor = this.actors[index];
    if (actor) {
      actor.maxHp = Math.max(actor.maxHp, hp + BATTLE.healAmount);
      actor.hp = Math.max(1, hp);
      actor.alive = true;
    }
    this._hpOverride = { index, hp, until: performance.now() + 1200 };
    this._post({ type: 'debug_set_hp', actor: index, hp });
  }

  setEnergy(value) {
    this.energy = clamp(value, 0, BATTLE.energyMax);
    this._energyOverride = { value: this.energy, until: performance.now() + 1200 };
    this._post({ type: 'debug_set_energy', value });
  }

  setStamina(value) {
    this.stamina = clamp(value, 0, BATTLE.staminaMax);
    this._post({ type: 'debug_set_stamina', value });
  }

  setCountdown(enabled, seconds = BATTLE.countdownSeconds) {
    this.showCountdown = !!enabled;
    this.countdown = seconds;
    this._post({ type: 'debug_set_countdown', enabled: !!enabled, seconds });
  }

  setPosition(actorIndex, x) {
    const actor = this.actors[actorIndex];
    const safeX = clamp(x, 70, WORLD.width - 70);
    const ground = this.terrain?.findGroundY(safeX, WORLD.spawnProbeY, WORLD.groundBottom);
    if (actor && ground != null) {
      actor.x = safeX;
      actor.y = ground;
      actor.vy = 0;
      actor.falling = false;
      actor.grounded = true;
    }
    // 换位后立刻让双方面向对手，不等下一帧快照；否则这一帧人物会与
    // 瞄准线、炮口方向相反。服务端的 syncFacingLocked() 随后给出权威值。
    const [p, e] = this.actors;
    if (p && e) {
      p.facing = e.x < p.x ? -1 : 1;
      e.facing = p.x < e.x ? -1 : 1;
    }
    this._post({ type: 'debug_set_position', dir: actorIndex, x: safeX });
  }

  carveAt(x, y, kind = 'medium') {
    const art = kind === 'large' ? '4' : kind === 'small' ? '50' : '401';
    this.terrain?.carveSource(x, y, art, kind);
    this._appliedCraters = this.terrain?.craters?.length ?? this._appliedCraters;
    this._post({ type: 'debug_carve', x, y, art, kind });
    return { x, y, art, kind };
  }

  reset() {
    this.terrain?.reset();
    this._appliedCraters = 0;
    this.playerVolley = null;
    this.effects = emptyEffects();
    this.recommendationCache = null;
    this._localCharging = false;
    this.charging = false;
    this.force = 0;
    this._pendingSkill = null;
    this.angle = this.weapons.find((w) => w.id === this.weapon)?.startAngle ?? CONTROLS.startAngle;
    this._post({ type: 'restart' });
  }

  metrics() {
    if (!this.player || !this.enemy) return { horizontal: 0, elevation: 0 };
    return {
      horizontal: Math.abs(this.enemy.x - this.player.x) / WORLD.pixelsPerMetre,
      elevation: (this.player.y - this.enemy.y) / WORLD.pixelsPerMetre,
    };
  }

  windLabel() {
    const v = this.wind?.value ?? 0;
    if (Math.abs(v) < 0.05) return '无风';
    return v > 0 ? '向右' : '向左';
  }

  get trajectorySkill() {
    return this.selectedSkill && this.skillPlayed?.scatter ? 'scatter' : this.selectedSkill;
  }

  recommendationKey() {
    const powActive = this.powSelected && this.energy >= BATTLE.energyMax;
    return [this.round, this.angle, this.wind.value, this.angleMin, this.angleMax,
      this.player?.x, this.player?.y, this.player?.slope, this.enemy?.id, this.enemy?.x, this.enemy?.y,
      this._appliedCraters, this.weapon, this.trajectorySkill || '-', this.selectedBuffs.join(','),
      this.skillPlayed?.extra1 || 0, this.skillPlayed?.extra2 || 0,
      this.ballSkill, this.guided, this.enemy?.frostTurns, this.player?.noHole, this.enemy?.noHole,
      this.carryArmed ? 'carry' : powActive ? 'pow' : '-'].join('|');
  }

  recommendationRequest() {
    const powActive = this.powSelected && this.energy >= BATTLE.energyMax;
    return {
      shooter: { x: this.player.x, y: this.player.y, slope: this.player.slope || 0,
        alive: this.player.alive, noHole: this.player.noHole },
      target: { x: this.enemy.x, y: this.enemy.y, alive: this.enemy.alive,
        frostTurns: this.enemy.frostTurns, hitRect: this.enemy.hitRect, noHole: this.enemy.noHole },
      wind: this.wind.value,
      angle: this.angle,
      skill: this.trajectorySkill || null,
      buffs: [...this.selectedBuffs],
      weapon: this.weapon,
      selectedSkill: this.selectedSkill || null,
      skillPlayed: { extra1: this.skillPlayed?.extra1 || 0, extra2: this.skillPlayed?.extra2 || 0, scatter: this.skillPlayed?.scatter || 0 },
      angleMin: this.angleMin,
      angleMax: this.angleMax,
      pow: powActive,
      carry: !!this.carryArmed,
      ballSkill: this.ballSkill,
      guided: this.guided,
    };
  }

  recommendation() {
    if (this.phase !== 'player' || !this.player?.alive || !this.enemy?.alive || this.carryArmed || this.ballSkill === 'cure') {
      return { reachable: false, force: null, reason: 'not-player' };
    }
    const key = this.recommendationKey();
    if (this.recommendationCache?.key === key) return this.recommendationCache.value;
    const value = solveForceForAngle({
      ...this.recommendationRequest(),
      terrain: this.terrain,
    });
    this.recommendationCache = { key, value };
    return value;
  }

  /** One worker request at a time. The next frame only requests the current aim. */
  requestRecommendation() {
    if (this._releasePending || this._healPending || this.carryArmed || this.ballSkill === 'cure' || this.phase !== 'player'
        || !this.player?.alive || !this.enemy?.alive || this.player.falling || this.enemy.falling) return null;
    const key = this.recommendationKey();
    if (this.recommendationCache?.key === key) return this.recommendationCache.value;
    const search = window.__GUNNY_SEARCH__;
    if (!search?.ready?.() || this._recommendationPendingKey != null) return null;
    this._recommendationPendingKey = key;
    search.recommend(this.recommendationRequest(), (value) => {
      this._recommendationPendingKey = null;
      if (!this._disposed && this.phase === 'player' && key === this.recommendationKey()) {
        this.recommendationCache = { key, value };
      }
    });
    return null;
  }

  /** True while an off-thread recommendation for the current aim is in flight. */
  recommendationPending() {
    return this._recommendationPendingKey != null;
  }

  /** False when no search worker exists at all (the HUD then hides the recommendation). */
  recommendationAvailable() {
    return !!window.__GUNNY_SEARCH__;
  }
}
