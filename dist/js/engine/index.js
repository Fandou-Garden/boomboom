/**
 * Pure-JS engine façade — the drop-in replacement for the Go WASM bridge
 * (server/wasm/main.go). Same five methods, same string-error convention:
 *
 *   init(mapBytes, crater50, crater401, crater4, debug) -> '' | error text
 *   command(jsonString)                                 -> '' | error text
 *   update(dt)                                          -> null
 *   snapshot()                                          -> JSON string | 'null'
 *   events()                                            -> JSON array string
 *
 * The Go bridge decoded the three crater PNGs at init. The JS engine ships those
 * masks pre-baked (scripts/gen_engine_assets.go), so the crater buffers are
 * accepted for signature compatibility but no longer required.
 */
import { loadTerrainFromBytes } from './terrain.js?v=61';
import { Match } from './match.js?v=71';
import { pveEngineSetup } from './pve.js?v=72';

let seedCounter = 0;

function toBytes(v) {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  if (Array.isArray(v) && v.length > 0) return Uint8Array.from(v);
  return null;
}

export class GunnyEngine {
  constructor() {
    this.match = null;
    this.lastSeq = 0;
    // Optional off-thread search hook, installed by the static host once its
    // Web Worker replica is ready. See Match.aiSolver.
    this.aiSolver = null;
  }

  init(mapBytes, crater50, crater401, crater4, debug, setup = null) {
    const map = toBytes(mapBytes);
    if (!map) return 'gunnyInit requires a map buffer';
    let terrain;
    try {
      terrain = loadTerrainFromBytes(map);
    } catch (error) {
      return String(error && error.message ? error.message : error);
    }
    const seed = Date.now() * 1000 + (seedCounter += 1);
    this.match = new Match({
      terrain,
      seed,
      lowPower: true,
      debug: !!debug,
      clock: () => (typeof performance !== 'undefined' ? performance.now() / 1000 : Date.now() / 1000),
    });
    if (setup) {
      const error = applyPveSetup(this.match, setup);
      if (error) { this.match = null; return error; }
    }
    this.match.aiSolver = this.aiSolver;
    this.lastSeq = 0;
    return '';
  }

  /** Install or clear the async AI search hook (null = synchronous search). */
  setAISolver(fn) {
    this.aiSolver = typeof fn === 'function' ? fn : null;
    if (this.match) this.match.aiSolver = this.aiSolver;
  }

  command(json) {
    if (!this.match) return 'match not initialized';
    if (typeof json !== 'string') return 'missing command JSON';
    let cmd;
    try {
      cmd = JSON.parse(json);
    } catch (error) {
      return `invalid command: ${error.message}`;
    }
    return this.match.command(cmd);
  }

  update(dt) {
    if (this.match) this.match.update(dt);
    return null;
  }

  snapshot() {
    if (!this.match) return 'null';
    try {
      return JSON.stringify(this.match.snapshot());
    } catch (error) {
      console.error('snapshot failed', error);
      return 'null';
    }
  }

  events() {
    if (!this.match) return '[]';
    const list = this.match.eventsSince(this.lastSeq);
    if (!list.length) return '[]';
    this.lastSeq = list[list.length - 1].seq;
    try {
      return JSON.stringify(list);
    } catch (error) {
      console.error('events failed', error);
      return '[]';
    }
  }
}

/**
 * 把共享 PVE 规则落到一局引擎状态。只改 BOSS actor 与 match.pve 元数据；
 * 玩家的武器/蓄力/弹道/命中仍走原有 Match 逻辑，不做任何旁路。
 */
export function applyPveSetup(m, setup) {
  const pve = pveEngineSetup(setup.dungeonId, setup.stageId, setup.seed ?? null);
  if (!pve) return `invalid pve setup: ${setup.dungeonId}/${setup.stageId}`;
  const first = pve.phases?.[0] || null;
  const source = pve.sourceSize || { w: m.terrain.width, h: m.terrain.height };
  const sx = m.terrain.width / source.w;
  const sy = m.terrain.height / source.h;
  const spawn = first?.spawn || { x: Math.round(m.terrain.width * 0.78), y: 0, direction: -1 };
  const targetX = Math.max(1, Math.min(m.terrain.width - 2, Math.round(spawn.x * sx)));
  const hintY = Math.max(0, Math.round((spawn.y || 0) * sy) - 200);
  const ground = m.terrain.findGroundY(targetX, hintY, m.terrain.height - 1);
  const enemy = m.actors[1];
  enemy.name = pve.bossName || first?.bossName || '首领';
  enemy.id = first?.npcId || pve.bossId || 'boss';
  enemy.subtitle = pve.phases ? '第一阶段' : '首领';
  enemy.x = targetX;
  enemy.y = ground.ok ? ground.y : Math.max(1, Math.round((spawn.y || 0) * sy));
  enemy.facing = spawn.direction || -1;
  enemy.direction = enemy.facing;
  enemy.hp = pve.hp;
  enemy.maxHp = pve.hp;
  enemy.alive = true;
  enemy.grounded = !!ground.ok;
  enemy.slope = m.terrain.slopeAt(enemy.x, enemy.y, 22);
  m.pve = {
    ...pve,
    phaseIndex: 0,
    attackIndex: 0,
    stageCleared: false,
    transitioned: false,
    sourceScale: { x: sx, y: sy },
  };
  m.refreshSupportLocked?.(enemy);
  m.syncFacingLocked?.();
  return '';
}
