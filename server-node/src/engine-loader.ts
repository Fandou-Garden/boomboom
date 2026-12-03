/**
 * 复用站点版已有的纯 JS 权威战斗引擎，不复制、不重写物理。
 *
 * dist/js/engine/ 是 Go server/game 的逐字段移植，tests/engine/parity.test.mjs
 * 保存了 Go 金标准。Node 的 ESM loader 支持 file URL 上的 ?v=33 查询串，
 * 因此这里可以直接 import 前端同一份源码，两种模式共用一套规则。
 *
 * 用变量做动态 import 以避免 TypeScript 对带查询串的 JS 模块做静态解析。
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * 前端资源根目录：默认仓库内的 dist/，托管环境可用 DDT_DIST_ROOT 指定
 * （相对路径按本文件位置解析，与 process.cwd() 无关）。
 */
const DIST_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
  process.env.DDT_DIST_ROOT || 'dist',
);
const distUrl = (rel: string): string => pathToFileURL(path.join(DIST_ROOT, rel)).href;

const ENGINE_SPEC = `${distUrl('js/engine/index.js')}?v=72`;
const CONSTANTS_SPEC = `${distUrl('js/engine/constants.js')}?v=35`;
const MAPS_SPEC = `${distUrl('js/maps.js')}?v=35`;
const PVE_SPEC = `${distUrl('js/engine/pve.js')}?v=72`;

export interface EngineLike {
  match: any;
  init(mapBytes: Uint8Array, a: unknown, b: unknown, c: unknown, debug: boolean, setup?: unknown): string;
  command(json: string): string;
  update(dt: number): null;
  snapshot(): string;
  events(): string;
  setAISolver(fn: ((job: any, done: (best: any) => void) => void) | null): void;
}

export const engineModule: any = await import(ENGINE_SPEC);
export const constants: any = await import(CONSTANTS_SPEC);
export const mapsModule: any = await import(MAPS_SPEC);
export const pveModule: any = await import(PVE_SPEC);

export const GunnyEngine: new () => EngineLike = engineModule.GunnyEngine;
export const WEAPON_ORDER: string[] = constants.WEAPON_ORDER;
export const WEAPON_DEFS: Record<string, any> = constants.WEAPON_DEFS;
export const GUARDIAN_ANGEL = constants.GUARDIAN_ANGEL;
export const BASE_ATTACK: number = Number(constants.ATTACK ?? 100);
/**
 * SIMPLE_DAMAGE_V1 统一伤害常量，直接取自引擎常量，保证服务端展示、
 * 规则说明与实际结算永远同源，不会各自漂移。
 */
export const BASE_HIT_DAMAGE: number = Number(constants.BASE_HIT_DAMAGE ?? 340);
export const POW_DAMAGE_BONUS: number = Number(constants.POW_DAMAGE_BONUS ?? 0.5);
export const DAMAGE_RULE_VERSION: string = String(constants.DAMAGE_RULE_VERSION ?? 'SIMPLE_DAMAGE_V1');
export const MAPS: Array<{ id: string; name: string; trait: string }> = mapsModule.MAPS;
export const DEFAULT_MAP_ID: string = mapsModule.DEFAULT_MAP_ID;
/** 副本地图不在普通房间选图列表里，但引擎必须允许加载。 */
export const PVE_MAP_IDS: string[] = Object.values(pveModule.PVE_STAGES)
  .map((stage: any) => String(stage.mapId));
export const PVE_DUNGEONS = pveModule.PVE_DUNGEONS;
export const PVE_STAGES = pveModule.PVE_STAGES;
export const PVE_DUNGEON_ID: string = pveModule.PVE_DUNGEON_ID;
export const validatePveStart = pveModule.validatePveStart;
export const firstPveStage = pveModule.firstPveStage;
export const getPveStage = pveModule.getPveStage;
export const nextPveStage = pveModule.nextPveStage;
export const pveEngineSetup = pveModule.pveEngineSetup;
export const createPveAiSolver = pveModule.createPveAiSolver;

export function isKnownMap(mapId: string): boolean {
  return MAPS.some((m) => m.id === mapId) || PVE_MAP_IDS.includes(String(mapId));
}

export function weaponLabel(id: string): string {
  return String(WEAPON_DEFS[id]?.label || id);
}
