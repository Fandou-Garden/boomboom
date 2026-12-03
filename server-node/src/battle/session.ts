/**
 * 单局会话：固定 40ms 模拟步长、SSE 增量事件广播、服务端胜负判定。
 *
 * 与现有前端契约完全兼容：
 *   GET /api/state      -> 快照（含 phase 字符串，供 index.html 判定后端模式）
 *   GET /api/events     -> SSE，event: state / event: game
 *   POST /api/command   -> 玩家操作意图
 * 战斗状态只走这条既有链路；WebSocket 只广播房间/钱包/奖励盘等低频事件。
 */
import { config } from '../config.js';
import { pveEngineSetup } from '../engine-loader.js';
import type { Broadcaster } from '../services.js';
import { GameStore } from '../services.js';
import { EngineHost } from './engine-host.js';

interface Subscriber {
  id: number;
  lastSeq: number;
  send: (event: string, payload: string) => void;
}

/** 前端只能提交这些操作意图，不能提交伤害 / 奖励 / 强化结果。 */
const PLAYER_INTENTS = new Set([
  'move', 'aim_delta', 'aim_absolute', 'charge_start', 'charge_release',
  'charge_cancel', 'skill', 'carry', 'pow', 'heal', 'select_weapon',
  'choose_skill', 'reroll_skill', 'use_draft_skill',
  // 暂停/继续：暂停期间服务端 tick 不推进模拟，倒计时、机器人、飞行中的
  // 炮弹一起停住；继续后从同一状态接着走（不回滚、不快进）。
  'pause', 'resume',
]);
const FORBIDDEN_FIELDS = new Set([
  'damage', 'reward', 'rewards', 'coins', 'winner', 'level', 'attack',
  'success', 'itemKey', 'quantity', 'hp', 'forceResult',
]);

export class BattleSession {
  private host = new EngineHost();
  private subs = new Map<number, Subscriber>();
  private nextSubId = 1;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastTick = Date.now();
  private lastEventSeq = 0;
  private settled = false;
  /**
   * 上一份已经广播出去的快照 JSON。
   * tick 是固定 40ms，但战斗里大部分时间是「什么都不变」（玩家思考、瞄准停顿、
   * 飞行中的匀速段）。原来每 tick 无条件广播 ~9KB 全量快照，等于 25 条/秒的
   * 净流量，并且客户端每条都要完整重建一次状态。这里只在内容真变了才发，
   * 订阅时的首份快照仍由 subscribe() 立即补发。
   */
  private lastStateSignature: string | null = null;

  state: 'idle' | 'active' | 'finished' = 'idle';
  battleId: string | null = null;
  /** 玩家暂停中：tick 不推进模拟，但仍接受 resume。 */
  paused = false;

  constructor(private store: GameStore, private broadcast: Broadcaster) {
    // 后端重启后内存中不可能恢复未结束的战斗：标记放弃，已结算的奖励盘保留。
    if (store.activeBattle()) store.leaveBattle();
    this.host.initIdle(store.room().mapId);
    this.timer = setInterval(() => this.tick(), config.tickMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** /api/state：房间空闲时也返回合法快照。 */
  currentState(): any {
    const snap = this.host.snapshot();
    if (snap) {
      if (this.state === 'idle') snap.phase = 'idle';
      snap.battleId = this.battleId;
      snap.mapId = this.host.currentSetup?.mapId ?? null;
    }
    return snap;
  }

  /** SSE 订阅：首次连接立即补发一份完整状态。 */
  subscribe(send: (event: string, payload: string) => void): () => void {
    const id = this.nextSubId++;
    const sub: Subscriber = { id, lastSeq: this.lastEventSeq, send };
    this.subs.set(id, sub);
    const snap = this.currentState();
    if (snap) send('state', JSON.stringify({ seq: this.host.match?.seq ?? 0, type: 'state', data: snap }));
    return () => { this.subs.delete(id); };
  }

  /** 房间点击「开始战斗」。payload 只允许携带副本 ID。 */
  start(payload: any = {}): any {
    const setup = this.store.startBattle(payload);
    if (this.state === 'active' && this.battleId === setup.battleId) {
      return {
        ok: true, battleId: setup.battleId, resumed: true,
        dungeonId: setup.dungeonId, stageId: setup.stageId,
      };
    }
    // 普通对战的 setup.pveSetup 为 null；副本的关卡由服务端从副本 ID 派生。
    const pveSetup = setup.pveSetup
      || (setup.dungeonId && setup.stageId ? pveEngineSetup(setup.dungeonId, setup.stageId, setup.seed) : null);
    try {
      this.host.initBattle(setup.mapId, { ...setup, pveSetup });
    } catch (error) {
      this.leave();
      throw error;
    }
    this.state = 'active';
    this.battleId = setup.battleId;
    this.settled = false;
    this.paused = false;
    this.resetEventCursors();
    this.broadcast('battle_start', {
      battleId: setup.battleId, mapId: setup.mapId,
      weaponId: setup.weaponId, weaponLevel: setup.weaponLevel,
      weaponAttack: setup.weaponAttack, botAttack: setup.botAttack,
      dungeonId: setup.dungeonId || null, stageId: setup.stageId || null,
    });
    this.broadcast('room', this.store.room());
    return {
      ok: true, battleId: setup.battleId, resumed: setup.resumed ?? false,
      dungeonId: setup.dungeonId || null, stageId: setup.stageId || null,
    };
  }

  /** 返回房间（未翻完的奖励盘保留，下一次回房间给出继续领取入口）。 */
  leave(): any {
    const room = this.store.leaveBattle();
    this.host.initIdle(room.mapId);
    this.state = 'idle';
    this.battleId = null;
    this.settled = false;
    this.paused = false;
    this.resetEventCursors();
    this.broadcast('room', room);
    return room;
  }

  private resetEventCursors(): void {
    this.lastEventSeq = 0;
    // 新战斗/回房间后必须无条件重推一份，否则可能沿用上一局的 payload。
    this.lastStateSignature = null;
    for (const sub of this.subs.values()) sub.lastSeq = 0;
  }

  /** POST /api/command 的唯一入口：白名单 + 服务端权威校验。 */
  command(cmd: any): { ok: boolean; error?: string; status?: number } {
    if (this.state !== 'active') {
      return { ok: false, status: 409, error: '当前没有进行中的战斗，请先在房间开始战斗' };
    }
    if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd)) {
      return { ok: false, status: 400, error: 'invalid command' };
    }
    const type = String(cmd.type || '');
    const isDebug = type === 'fire' || type.startsWith('debug_');
    const isDebugCommand = type.startsWith('debug_');
    if (!PLAYER_INTENTS.has(type) && !(config.debug && isDebug)) {
      return { ok: false, status: 403, error: `命令 ${type || '(空)'} 不是允许的操作意图` };
    }
    // 结果字段在任何模式下都禁止：调试模式只额外开放调试命令类型，
    // 不允许前端借此注入伤害 / 奖励 / 强化结果。hp 仅 debug_set_hp 可用。
    for (const key of Object.keys(cmd)) {
      if (!FORBIDDEN_FIELDS.has(key)) continue;
      if (config.debug && isDebugCommand && key === 'hp') continue;
      return { ok: false, status: 403, error: `命令不得包含结果字段 ${key}` };
    }
    // 暂停只冻结模拟时钟，不改变任何战斗状态，因此不需要额外校验。
    if (type === 'pause') {
      this.paused = true;
      return { ok: true };
    }
    if (type === 'resume') {
      this.paused = false;
      return { ok: true };
    }
    if (this.paused) return { ok: false, status: 409, error: '战斗已暂停' };
    if (type === 'select_weapon') {
      const owned = this.store.room().weapons.some((w: any) => w.weaponId === cmd.weapon);
      if (!owned) return { ok: false, status: 403, error: '该武器不属于当前玩家' };
    }
    const error = this.host.command(cmd);
    if (error) return { ok: false, status: 400, error };
    return { ok: true };
  }

  private tick(): void {
    const now = Date.now();
    let dt = (now - this.lastTick) / 1000;
    this.lastTick = now;
    if (!Number.isFinite(dt) || dt > 0.12) dt = 0.04;

    if (this.state === 'active' && !this.paused) {
      this.host.update(dt);
      this.checkWinner();
    }

    const events = this.host.eventsSince(this.lastEventSeq);
    if (events.length) this.lastEventSeq = events[events.length - 1].seq;
    // 先取旧关事件，再按副本规则推进权威引擎，客户端从同一个事件切场景。
    try {
      this.maybeAdvancePveStage();
    } catch (error) {
      console.error('PvE stage initialization failed', error);
      const seq = this.lastEventSeq;
      this.leave();
      events.push({ seq, type: 'pve_stage_error', data: {} });
      const transition = events.findIndex((event: any) => event.type === 'pve_stage');
      if (transition >= 0) events.splice(transition, 1);
    }
    const snap = this.currentState();
    if (!snap || this.subs.size === 0) return;

    const statePayload = JSON.stringify({
      seq: this.host.match?.seq ?? 0, type: 'state', data: snap,
    });
    // `time` / `animTime` / `countdown` 每 tick 都在走小数，却只有整秒（倒计时
    // 显示）对前端有意义。拿它们当「状态变了」的判据等于没有过滤作用：待机时
    // 也会 25 条/秒推 9KB 全量快照，客户端每帧重建一次状态。比较时把这三个
    // 秒级字段抹平（countdown 取整），其余字段（位置 / 角度 / 蓄力 / 弹道 /
    // HP / phase）都是真变化，照常广播。
    const signature = statePayload
      .replace(/"animTime":-?\d+(?:\.\d+)?/g, '"animTime":0')
      .replace(/"time":-?\d+(?:\.\d+)?/g, '"time":0')
      .replace(/"countdown":(-?\d+(?:\.\d+)?)/g, (_m, v) => `"countdown":${Math.ceil(Number(v))}`);
    const changed = signature !== this.lastStateSignature;
    if (changed) this.lastStateSignature = signature;
    for (const sub of this.subs.values()) {
      for (const ev of events) {
        if (ev.seq > sub.lastSeq) sub.send('game', JSON.stringify(ev));
      }
      // 内容没变就跳过：客户端拿到的仍是同一份权威快照，省掉解析与重建。
      if (changed) sub.send('state', statePayload);
      sub.lastSeq = this.lastEventSeq;
    }
  }

  /** 沿用同一条战斗记录，最后一关取胜后才结算。 */
  private maybeAdvancePveStage(): void {
    const pve = this.host.match?.pve;
    if (!pve?.stageCleared || pve.transitionAcknowledged || !this.battleId) return;
    pve.transitionAcknowledged = true;
    const nextId = pve.next;
    const advanced = this.store.advanceBattleStage(this.battleId, nextId);
    const setup = this.host.currentSetup;
    if (!setup) return;
    const pveSetup = pveEngineSetup(pve.dungeonId, advanced.stageId, setup.seed);
    this.host.initBattle(advanced.mapId, {
      ...setup, mapId: advanced.mapId, stageId: advanced.stageId, pveSetup,
    });
    this.state = 'active';
    this.settled = false;
    this.paused = false;
    this.resetEventCursors();
    this.broadcast('pve_stage', {
      battleId: this.battleId, dungeonId: pve.dungeonId,
      from: pve.stageId, to: advanced.stageId, mapId: advanced.mapId,
    });
    this.broadcast('room', this.store.room());
  }

  /** 胜负由服务端在引擎判定后落库，并创建奖励盘；前端无法指定结果。 */
  private checkWinner(): void {
    if (this.settled || this.state !== 'active' || !this.battleId) return;
    const winner = this.host.match?.winner;
    if (winner === null || winner === undefined) return;
    this.settled = true;
    this.state = 'finished';
    const snap = this.host.snapshot();
    const stats = { ...(snap?.stats || {}), round: snap?.round ?? 0 };
    const settled = this.store.finishBattle(this.battleId, Number(winner), stats);
    this.broadcast('battle_end', {
      battleId: this.battleId, winner: Number(winner),
      result: Number(winner) === 0 ? 'win' : 'lose',
      boardId: settled.boardId, stats,
    });
    if (settled.boardId) this.broadcast('reward_board', this.store.rewardBoard(this.battleId));
    this.broadcast('room', this.store.room());
  }
}
