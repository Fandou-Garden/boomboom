/**
 * 战斗资源按需加载 + 同 URL 复用。
 *
 * 参考「参考FPS_game.html」第 5939 行附近的做法：小资源生成一次后放进缓存，
 * 每次使用只新建轻量播放/引用节点。这里把 buffer 换成 Image，把 BufferSource
 * 换成 Renderer.images；失败会从缓存移除，允许下一次点击重试。
 *
 * 房间首屏不得导入本模块之外的战斗图清单；只有 enterBattle() 会调用它。
 */
import { loadImage } from './terrain.js?v=72';
import { BALL_ASSETS } from './ball-assets.js?v=53';
import { BALL_DEFS, WEAPON_DEFS } from './engine/constants.js?v=69';

const imageCache = new Map();
let loadGeneration = 0;

export function nextSceneGeneration() {
  loadGeneration += 1;
  return loadGeneration;
}

export function currentSceneGeneration() {
  return loadGeneration;
}

export function loadImageOnce(src, generation = loadGeneration) {
  const cached = imageCache.get(src);
  if (cached && cached.generation === generation) return cached.promise;
  // 场景代次变化时复用已解码 Image，但不复用旧的等待状态：新场景只认当前代次。
  if (cached && cached.image) return Promise.resolve(cached.image);
  const promise = loadImage(src).then((image) => {
    const entry = imageCache.get(src);
    if (entry?.promise === promise) entry.image = image;
    return image;
  }).catch((error) => {
    if (imageCache.get(src)?.promise === promise) imageCache.delete(src);
    throw error;
  });
  imageCache.set(src, { promise, generation, image: null });
  return promise;
}

function framesFor(rec, generation = loadGeneration) {
  if (!rec?.dir || !rec.frames) return Promise.resolve(null);
  return Promise.all(Array.from({ length: rec.frames }, (_, i) =>
    loadImageOnce(`${rec.dir}/f${String(i + 1).padStart(3, '0')}.png`, generation)))
    .then((frames) => ({ ...rec, frames }));
}

/** 当前武器实际会用到的坑洞图，不再预载其余武器的 crater。 */
export function craterArtUrlsFor(weaponId) {
  const def = WEAPON_DEFS[weaponId] || WEAPON_DEFS['sbrick-1'];
  const ids = [BALL_DEFS[def.ballId]?.crater, BALL_DEFS[def.specialBallId]?.crater]
    .filter(Boolean);
  const result = {};
  for (const id of new Set(ids)) {
    const rec = BALL_ASSETS.craters?.[id];
    if (rec) result[id] = { shape: rec.shape, brink: rec.brink };
  }
  return result;
}

/** 当前武器的普通/大招爆炸序列，外加飞行弹专属落点。 */
export function explosionIdsFor(weaponId) {
  const def = WEAPON_DEFS[weaponId] || WEAPON_DEFS['sbrick-1'];
  return [def.bombPartical, def.specialBombPartical, '3'].filter(Boolean);
}

/**
 * 只加载当前配装所需的战斗图：角色、炮弹、持武、出手特效、武器动画帧。
 * generation 用于隔离旧请求：回房/转场后旧 Promise 即使完成也不会写回新场景。
 */
export async function loadBattleImages(weaponId, generation) {
  const def = WEAPON_DEFS[weaponId] || WEAPON_DEFS['sbrick-1'];
  const id = def.id;
  const normal = BALL_ASSETS.balls[def.ballId];
  const special = BALL_ASSETS.balls[def.specialBallId];
  if (!normal || !special) throw new Error(`武器 ${id} 缺少 BALL_ASSETS 条目`);

  const jobs = {
    playerSheet: loadImageOnce('assets/character-player-sheet.png', generation),
    shell: loadImageOnce('assets/shell-bomb.png', generation),
    weaponIcon: loadImageOnce(def.icon, generation),
    projectile: loadImageOnce(def.projectileArt, generation),
    specialProjectile: loadImageOnce(def.specialProjectileArt, generation),
    carry: loadImageOnce('assets/projectile-carry.png', generation),
    hold0: loadImageOnce(def.hold[0], generation),
    hold1: loadImageOnce(def.hold[1], generation),
    shootNormal: loadImageOnce(normal.shootMovie.file, generation),
    shootSpecial: loadImageOnce(special.shootMovie.file, generation),
    weaponNormal: framesFor(normal.weaponMovie, generation),
    weaponSpecial: framesFor(special.weaponMovie, generation),
  };
  const ready = await Promise.all(Object.values(jobs));
  if (generation !== currentSceneGeneration()) return null;
  const values = Object.fromEntries(Object.keys(jobs).map((key, i) => [key, ready[i]]));
  return {
    playerSheet: values.playerSheet,
    // 原版双方共用同一张角色贴图集；房间首屏不取它，开战时一次解码后两处复用。
    enemySheet: values.playerSheet,
    shell: values.shell,
    weapons: { [id]: values.weaponIcon },
    projectiles: {
      [id]: values.projectile,
      [`${id}::pow`]: values.specialProjectile,
      carry: values.carry,
    },
    arms: { [id]: [values.hold0, values.hold1] },
    shoot: { [id]: values.shootNormal, [`${id}::pow`]: values.shootSpecial },
    weaponMovies: { [id]: values.weaponNormal, [`${id}::pow`]: values.weaponSpecial },
  };
}

/** 战斗中爆炸/传送特效同样只取当前需要的序列。 */
export async function loadExplosionSheetsFor(renderer, weaponId, generation) {
  const ids = explosionIdsFor(weaponId);
  const jobs = ids.map((id) => {
    const meta = id === '3'
      ? { frames: 15, fps: 24, dir: 'assets/balls/boom-3' }
      : BALL_ASSETS.explosions[id];
    if (!meta) return Promise.resolve(null);
    return framesFor(meta, generation).then((frames) => ({ id, frames, fps: meta.fps || 24 }));
  });
  jobs.push(Promise.all(Array.from({ length: 14 }, (_, i) =>
    loadImageOnce(`assets/balls/teleport/f${String(i + 1).padStart(3, '0')}.png`, generation))));
  const [sheets, teleport] = await Promise.all([Promise.all(jobs.slice(0, jobs.length - 1)), jobs[jobs.length - 1]]);
  if (generation !== currentSceneGeneration() || !renderer?.images) return;
  renderer.images.explosions = renderer.images.explosions || {};
  for (const item of sheets.filter(Boolean)) {
    if (!item.frames?.frames?.length) continue;
    const rec = item.frames;
    renderer.images.explosions[item.id] = {
      frames: rec.frames, fps: rec.fps || item.fps,
      width: rec.frames[0].naturalWidth || rec.frames[0].width,
      height: rec.frames[0].naturalHeight || rec.frames[0].height,
      scale: 0.85,
    };
  }
  const shoot = await loadImageOnce('assets/balls/shoot-3.png', generation);
  if (generation !== currentSceneGeneration()) return;
  renderer.images.shoot = renderer.images.shoot || {};
  renderer.images.shoot.carry = shoot;
  const readyTeleport = teleport.filter(Boolean);
  if (readyTeleport.length) {
    renderer.images.teleport = {
      frames: readyTeleport, fps: 24,
      width: readyTeleport[0].naturalWidth || readyTeleport[0].width,
      height: readyTeleport[0].naturalHeight || readyTeleport[0].height,
    };
  }
}
