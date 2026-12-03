/**
 * 资源存在性 + macOS 大小写回归。
 *
 * 原版美术归档的文件名大小写并不统一（`blastOut381.swf` vs `blastout382.swf`、
 * `craterBrink.png` vs `craterbrink.png`、`Stelevision` vs `television`）。
 * macOS 默认文件系统大小写不敏感，写错大小写在本机能打开、打包到 Linux 就 404，
 * 所以这里做两件事：
 *
 *  1. 引擎/清单里引用的每个资源，必须**按完全一致的大小写**在磁盘上存在；
 *  2. 产出到 dist 的文件名统一小写，原始大小写只保留在 manifest 的 `source`
 *     路径里（便于回溯原版归档）。
 *
 * Run: sh scripts/node.sh --test tests/assets_case.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { WEAPON_DEFS, BALL_DEFS, WEAPON_ORDER, appliancePicForTemplate } from '../dist/js/engine/constants.js';
import { BALL_ASSETS } from '../dist/js/ball-assets.js';
import { EFFECT_ATLASES } from '../dist/js/effect-atlases.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

/** 逐段比对目录项，确保大小写完全一致（大小写不敏感文件系统也能查出错拼）。 */
function existsExactCase(relative) {
  const parts = relative.split('/').filter(Boolean);
  let current = DIST;
  for (const part of parts) {
    if (!existsSync(current)) return false;
    const entries = readdirSync(current);
    if (!entries.includes(part)) return false;
    current = path.join(current, part);
  }
  return existsSync(current);
}

function listDir(relative) {
  const target = path.join(DIST, relative);
  if (!existsSync(target)) return [];
  return readdirSync(target).filter((name) => !name.startsWith('.'));
}

function files(relative, filter = () => true) {
  if (!existsSync(path.join(DIST, relative))) return [];
  return listDir(relative).filter((name) => filter(name) && statSync(path.join(DIST, relative, name)).isFile());
}

test('八把武器的每个美术引用都存在且大小写完全一致', () => {
  const missing = [];
  for (const id of WEAPON_ORDER) {
    const w = WEAPON_DEFS[id];
    for (const rel of [w.icon, w.hold[0], w.hold[1], w.show, w.projectileArt, w.specialProjectileArt]) {
      if (!existsExactCase(rel)) missing.push(`${id}: ${rel}`);
    }
    for (const key of [w.bombPartical, w.specialBombPartical]) {
      const atlas = EFFECT_ATLASES[key];
      if (!atlas || !existsExactCase(atlas.src) || atlas.frames.length !== 51) missing.push(`${id}: 图集 ${key}`);
    }
  }
  assert.deepEqual(missing, [], `缺失资源：\n${missing.join('\n')}`);
});

test('黑白家电背层按 TemplateID 查 Pic，不套 7014 基础版', () => {
  assert.equal(appliancePicForTemplate(70141), 'television2', '70141 → television2');
  assert.equal(appliancePicForTemplate(70142), 'television3', '70142 → television3');
  assert.equal(appliancePicForTemplate(7014), 'television', '7014 → 红绿基础版 television');
  assert.notEqual(appliancePicForTemplate(70141), appliancePicForTemplate(7014));
  assert.equal(WEAPON_DEFS['stelevision-2'].armPic, 'television2');
  assert.equal(WEAPON_DEFS['stelevision-3'].armPic, 'television3');
  // 导出的 1/1 game.png 必须是原版 1482×285（13×3 × 114×95），
  // 且不能是 icon/show 那类单帧图。
  for (const id of ['stelevision-1', 'stelevision-2', 'stelevision-3', 'stelevision-4']) {
    const file = path.join(DIST, WEAPON_DEFS[id].hold[1]);
    const header = readFileSync(file).subarray(0, 24);
    assert.equal(header.subarray(1, 4).toString('ascii'), 'PNG', `${id} 必须是 PNG`);
    assert.equal(header.readUInt32BE(16), 1482, `${id} 背层宽度`);
    assert.equal(header.readUInt32BE(20), 285, `${id} 背层高度`);
  }
});

test('飞行炮弹用真正的 bullet<ID> 位图，不是武器图标', () => {
  for (const id of WEAPON_ORDER) {
    const w = WEAPON_DEFS[id];
    const normal = path.posix.basename(w.projectileArt);
    const special = path.posix.basename(w.specialProjectileArt);
    assert.notEqual(normal, path.posix.basename(w.icon), `${id} 普通炮弹不能复用 icon.png`);
    assert.notEqual(special, path.posix.basename(w.icon), `${id} 大招炮弹不能复用 icon.png`);
    assert.match(normal, /^bullet-\d+\.png$/, `${id} 普通炮弹命名必须带 Ball ID`);
    assert.match(special, /^bullet-\d+\.png$/, `${id} 大招炮弹命名必须带 Ball ID`);
    assert.ok(normal.includes(w.ballId));
    assert.ok(special.includes(w.specialBallId));
  }
});

test('16 个 Ball 都有导出位图与出手贴图', () => {
  const ids = Object.keys(BALL_DEFS);
  assert.equal(ids.length, 16, `BallDefs 数量 ${ids.length}`);
  for (const id of ids) {
    assert.ok(existsExactCase(`assets/balls/bullet-${id}.png`), `缺 bullet-${id}.png`);
    assert.ok(existsExactCase(`assets/balls/shoot-${id}.png`), `缺 shoot-${id}.png`);
    const frames = files(`assets/balls/shoot-${id}`, (name) => name.endsWith('.png'));
    assert.ok(frames.length >= 1, `shoot-${id} 出手帧为空`);
  }
});

test('四组 blastOutMovie 爆炸动画各 51 帧，且 manifest 记录原始符号', () => {
  const manifest = JSON.parse(readFileSync(path.join(DIST, 'assets/balls/manifest.json'), 'utf8'));
  assert.deepEqual(manifest.missing, [], `manifest 记录了缺失项：${JSON.stringify(manifest.missing)}`);
  const wanted = ['321', '331', '381', '391'];
  for (const id of wanted) {
    const entry = manifest.explosions[id];
    assert.ok(entry, `manifest 缺 explosion ${id}`);
    assert.equal(entry.frames, 51, `explosion ${id} 帧数`);
    assert.equal(entry.symbol, `blastOutMovie${id}`, `explosion ${id} 符号`);
    const source = path.join(ROOT, entry.sourceFrames);
    assert.equal(readdirSync(source).filter((name) => name.endsWith('.png')).length, 51, `${source} 帧数`);
    assert.equal(EFFECT_ATLASES[id].fps, entry.fps);
  }
});

test('飞行弹两组图集保留原帧数、速度和透明边框的锚点', () => {
  for (const [id, frames, anchor] of [['3', 15, [161.5, 91]], ['teleport', 14, [62, 279 * 0.82]]]) {
    const atlas = EFFECT_ATLASES[id];
    assert.ok(existsExactCase(atlas.src));
    assert.equal(atlas.frames.length, frames);
    assert.equal(atlas.fps, 24);
    assert.deepEqual(atlas.anchor, anchor);
  }
});

test('坑洞素材 321/331/381/391 成对存在', () => {
  for (const id of ['321', '331', '381', '391']) {
    assert.ok(existsExactCase(`assets/crater-${id}.png`), `缺 crater-${id}.png`);
    assert.ok(existsExactCase(`assets/craterbrink-${id}.png`), `缺 craterbrink-${id}.png`);
  }
});

test('dist 内产出文件名统一小写，原版大小写只保留在 manifest 里', () => {
  const offenders = [];
  for (const dir of ['assets/balls', 'assets/arm', 'assets']) {
    for (const name of listDir(dir)) {
      if (name !== name.toLowerCase() && !dir.endsWith('arm') && !name.startsWith('arm')) {
        offenders.push(`${dir}/${name}`);
      }
    }
  }
  assert.deepEqual(offenders, [], `产出文件名必须小写：${offenders.join(', ')}`);

  const manifest = JSON.parse(readFileSync(path.join(DIST, 'assets/balls/manifest.json'), 'utf8'));
  // 原版 Pic 大小写必须被保留（Stelevision / Sbrick），不能被改写成小写家族名。
  const pics = Object.values(manifest.weapons).map((w) => w.pic);
  assert.ok(pics.includes('Stelevision') && pics.includes('Sbrick'), `manifest pics = ${pics}`);
  assert.ok(pics.every((pic) => pic !== 'television' && pic !== 'brick'), '不得退回低品质家族 Pic');
});

test('ball-assets.js 的符号名与 BallList 一一对应', () => {
  for (const id of ['321', '322', '323', '324', '331', '332', '333', '334',
    '381', '382', '383', '384', '391', '392', '393', '394']) {
    const entry = BALL_ASSETS.balls[id];
    assert.ok(entry, `ball-assets 缺 ${id}`);
    assert.equal(entry.bullet.symbol, `bullet${id}`);
    assert.equal(entry.bullet.frames, 1);
    assert.equal(entry.shootMovie.symbol, `shootMovie${id}`);
    assert.ok(entry.shootMovie.file.toLowerCase().includes('shoot'));
  }
  for (const id of ['321', '331', '381', '391']) {
    assert.equal(BALL_ASSETS.explosions[id].symbol, `blastOutMovie${id}`);
    assert.equal(BALL_ASSETS.explosions[id].frames, 51);
  }
});
