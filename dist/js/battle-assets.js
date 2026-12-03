/**
 * 同一局的角色、武器、特效与坑洞遮罩只加载一次，PvE 换图时仍沿用。
 * 地图的前景、背景及可变画布由各关卡持有。
 */
import { loadImage, Terrain } from './terrain.js?v=77';
import { BALL_ASSETS } from './ball-assets.js?v=77';
import { BALL_DEFS, WEAPON_DEFS } from './engine/constants.js?v=69';
import { skinAssets } from './skins.js?v=4';
import { EFFECT_ATLASES } from './effect-atlases.js?v=77';

function framesFor(rec, imageFor) {
  if (!rec?.dir || !rec.frames) return Promise.resolve(null);
  return Promise.all(Array.from({ length: rec.frames }, (_, i) =>
    imageFor(`${rec.dir}/f${String(i + 1).padStart(3, '0')}.png`)))
    .then((frames) => ({ ...rec, frames }));
}

/** 当前武器实际会用到的坑洞图，不再预载其余武器的 crater。 */
function craterArtUrlsFor(weaponId) {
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

function loadAtlas(id, imageFor) {
  const atlas = EFFECT_ATLASES[id];
  return imageFor(atlas.src).then((image) => ({ ...atlas, image }));
}

/**
 * 只加载当前配装的角色、炮弹、武器和特效。
 */
async function loadBattleImages(weaponId, skinId, imageFor) {
  const def = WEAPON_DEFS[weaponId] || WEAPON_DEFS['sbrick-1'];
  const id = def.id;
  const normal = BALL_ASSETS.balls[def.ballId];
  const special = BALL_ASSETS.balls[def.specialBallId];
  if (!normal || !special) throw new Error(`武器 ${id} 缺少 BALL_ASSETS 条目`);
  const skin = skinAssets(skinId);
  // Refresh the restored form III art in the immutable cache. Use the same
  // icon URL as the room so the battle can reuse the request.
  const isApplianceIII = id === 'stelevision-3';
  const artFor = (src) => imageFor(isApplianceIII ? `${src}?v=39` : src);

  // 玩家皮肤图缺失时回退默认角色，保证开战不被皮肤资源阻塞。
  const defaultSkin = skinAssets('default');
  const enemySheet = imageFor(defaultSkin.sheet);
  const player = skin.id === defaultSkin.id
    ? enemySheet.then((sheet) => ({ sheet, skinId: defaultSkin.id }))
    : imageFor(skin.sheet).then((sheet) => ({ sheet, skinId: skin.id }))
      .catch(() => enemySheet.then((sheet) => ({ sheet, skinId: defaultSkin.id })));
  const effectIds = [def.bombPartical, def.specialBombPartical, '3'];
  const jobs = {
    player,
    enemySheet,
    shell: imageFor('assets/shell-bomb.png'),
    weaponIcon: imageFor(`${def.icon}?v=${isApplianceIII ? 39 : 37}`),
    projectile: artFor(def.projectileArt),
    specialProjectile: artFor(def.specialProjectileArt),
    carry: imageFor('assets/projectile-carry.png'),
    hold0: imageFor(def.hold[0]),
    hold1: artFor(def.hold[1]),
    shootNormal: imageFor(normal.shootMovie.file),
    shootSpecial: imageFor(special.shootMovie.file),
    shootCarry: imageFor('assets/balls/shoot-3.png'),
    weaponNormal: framesFor(normal.weaponMovie, artFor),
    weaponSpecial: framesFor(special.weaponMovie, artFor),
    explosions: Promise.all(effectIds.map((key) => loadAtlas(key, imageFor))),
    teleport: loadAtlas('teleport', imageFor),
  };
  const ready = await Promise.all(Object.values(jobs));
  const values = Object.fromEntries(Object.keys(jobs).map((key, i) => [key, ready[i]]));
  return {
    playerSheet: values.player.sheet,
    skinId: values.player.skinId,
    // 对手（含 PvE Boss）用图独立于玩家皮肤：22/33 不改变敌人显示。
    enemySheet: values.enemySheet,
    shell: values.shell,
    weapons: { [id]: values.weaponIcon },
    projectiles: {
      [id]: values.projectile,
      [`${id}::pow`]: values.specialProjectile,
      carry: values.carry,
    },
    arms: { [id]: [values.hold0, values.hold1] },
    shoot: { [id]: values.shootNormal, [`${id}::pow`]: values.shootSpecial, carry: values.shootCarry },
    weaponMovies: { [id]: values.weaponNormal, [`${id}::pow`]: values.weaponSpecial },
    explosions: Object.fromEntries(effectIds.map((key, i) => [key, values.explosions[i]])),
    teleport: values.teleport,
  };
}

export function createBattleMedia(weaponId, skinId) {
  const controller = new AbortController();
  const entries = new Map();
  let rgbaBytes = 0;
  let masks = null;
  const imageFor = (src) => {
    if (!entries.has(src)) {
      entries.set(src, loadImage(src, controller.signal).then((image) => {
        if (!controller.signal.aborted) rgbaBytes += image.naturalWidth * image.naturalHeight * 4;
        return image;
      }));
    }
    return entries.get(src);
  };
  const ready = Promise.all([
    loadBattleImages(weaponId, skinId, imageFor),
    Terrain.loadCraterArt(craterArtUrlsFor(weaponId), imageFor).then((art) => {
      controller.signal.throwIfAborted();
      masks = art;
      return art;
    }),
  ]).then(([images, craterArt]) => ({ images, craterArt }));
  return {
    weaponId, ready,
    stats: () => ({ images: entries.size, rgbaBytes }),
    dispose() {
      controller.abort();
      entries.clear();
      for (const { maskCanvas } of Object.values(masks || {})) maskCanvas.width = maskCanvas.height = 1;
      masks = null;
      rgbaBytes = 0;
    },
  };
}
