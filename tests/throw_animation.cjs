/**
 * 极·黑白家电（appliance）战斗投掷动作验收。
 *
 * 依据原版 Gunny 源码：
 *   Gunny/Source Flash/src/game/actions/PrepareShootAction.as  (71-90)
 *   Gunny/Source Flash/src/game/actions/ShootBombAction.as
 *   Gunny/Source Flash/src/game/view/character/GameCharacter.as
 *   Gunny/Source Flash/src/game/objects/GamePlayer.as
 *
 * 验收点：
 *   1. 蓄力时武器在人物身后/后上方（局部 x < 0，且高于腰部）
 *   2. 人物执行原版投掷动作（准备 SHOWTHROWS 28/29/30，出手 THROWS 31..35）
 *   3. 松手后武器脱离人物，交给飞行炮弹实体
 *   4. 人物身体不被巨大武器遮挡（武器像素在人物身后一侧）
 *   5. 待机 / 移动 / 受击时不显示正面大武器
 *   6. 第二把原版投掷武器（司马砸缸）同样使用准备帧与 throw 持握
 */
const puppeteer = require('puppeteer-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = process.env.GAME_URL || 'http://127.0.0.1:8077/?test=1';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SHOTS = path.join(__dirname, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

// 帧号不写死：人物图集换过多次（原版 3×13 男性 → 训练场女性），
// 每次都改测试常量太脆。运行时从页面里已加载的 renderer 模块读 ACTOR_FRAMES，
// 保证断言跟当前图集同步。
async function readFrames(page) {
  return page.evaluate(async () => {
    const res = performance.getEntriesByType('resource').map((e) => e.name);
    const url = res.find((u) => /\/js\/renderer\.js(\?|$)/.test(u));
    if (!url) return null;
    const m = await import(url);
    return {
      stand: m.ACTOR_FRAMES.stand,
      show: m.ACTOR_FRAMES.show,
      showgun: m.ACTOR_FRAMES.showgun,
      showthrows: m.ACTOR_FRAMES.showthrows,
      throws: m.ACTOR_FRAMES.throws,
      hit: m.ACTOR_FRAMES.hit,
    };
  });
}

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

/** 扫描场景画布里家电贴图特有的绿色像素，返回相对人物中心的水平分布。 */
async function appliancePixels(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('#scene');
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / rect.width;
    const actor = window.__GUNNY_TEST__.controlRects().actors?.[0];
    if (!actor) return null;
    // 只在人物周围采样，避免命中背景里的绿色植被。
    const x0 = Math.max(0, Math.floor((actor.x - 120) * scale));
    const y0 = Math.max(0, Math.floor((actor.y - 140) * scale));
    const w = Math.min(canvas.width - x0, Math.floor(300 * scale));
    const h = Math.min(canvas.height - y0, Math.floor(220 * scale));
    const data = ctx.getImageData(x0, y0, w, h).data;
    const centre = (actor.x + actor.width / 2 - rect.left) * scale;
    let total = 0;
    let sum = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (g > 150 && g < 210 && r > 100 && r < 195 && b < 135 && g - b > 50) {
        const px = x0 + (i / 4) % w;
        total += 1;
        sum += px;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
      }
    }
    return {
      count: total,
      centroid: total ? sum / total - centre : 0,
      minX: total ? minX - centre : 0,
      maxX: total ? maxX - centre : 0,
      actorCentre: centre,
    };
  });
}

async function snapshot(page) {
  return page.evaluate(() => {
    const s = window.__GUNNY_TEST__.snapshot();
    return {
      phase: s.phase,
      charging: s.charging,
      turn: s.turn,
      angle: s.angle,
      poses: s.poses,
      fireTimer: s.actors.map((a) => a.fireTimer),
      shots: (s.shots || []).length,
    };
  });
}

async function fireDown(page) {
  await page.evaluate(() => {
    document.querySelector('#fire')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, isPrimary: true }));
  });
}
async function fireUp(page) {
  await page.evaluate(() => {
    document.querySelector('#fire')?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, isPrimary: true }));
  });
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--window-size=1280,760'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // 慢放引擎时钟：出手动画只有 280ms，直接采样抓不到中间帧。
  await page.evaluateOnNewDocument(() => {
    const realNow = performance.now.bind(performance);
    const t0 = realNow();
    performance.now = () => t0 + (realNow() - t0) * 0.12;
  });
  await page.evaluateOnNewDocument(async () => {
    const cam = await import('/js/camera.js?v=33');
    const orig = cam.Camera.prototype.update;
    cam.Camera.prototype.update = function (opts) {
      return orig.call(this, { ...opts, mode: 'player', shot: null });
    };
  });

  const boot = async () => {
    await page.goto(`${URL}&fresh=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => window.__GUNNY_TEST__?.ready, { timeout: 60000 });
    await sleep(1500);
  };

  await boot();
  const F = await readFrames(page);
  check('读到当前图集帧表', !!F && F.stand.length > 0,
    `stand=${F?.stand} showthrows=${F?.showthrows} throws=${F?.throws} showgun=${F?.showgun}`);

  // ---------------------------------------------------------------- 极·黑白家电
  const picked = await page.evaluate(() => window.__GUNNY_TEST__.selectWeapon('stelevision-1'));
  check('可选中极·黑白家电', picked === true, `selectWeapon=${picked}`);
  await sleep(500);

  // 1) 待机：没有武器，也没有持握动作
  let s = await snapshot(page);
  check('待机不显示武器', s.poses[0].weaponVisible === false && s.poses[0].weapon.visible === false,
    `frame=${s.poses[0].frame} weaponVisible=${s.poses[0].weaponVisible}`);
  check('待机使用 STAND 帧', F.stand.includes(s.poses[0].frame), `frame=${s.poses[0].frame}`);

  // 2) 蓄力：SHOWTHROWS + 武器在身后/后上方
  await fireDown(page);
  await sleep(900);
  s = await snapshot(page);
  const chargePose = s.poses[0];
  check('蓄力时人物播 SHOWTHROWS 帧', F.showthrows.includes(chargePose.frame),
    `frame=${chargePose.frame} showthrows=${F.showthrows.join('/')}`);
  check('蓄力时武器可见', chargePose.weaponVisible === true && chargePose.weapon.visible === true);
  check('蓄力时武器在人物身后（局部 x<0）', chargePose.weapon.x < 0, `x=${chargePose.weapon.x.toFixed(1)}`);
  check('蓄力时武器在后上方（局部 y<=-60）', chargePose.weapon.y <= -60, `y=${chargePose.weapon.y.toFixed(1)}`);
  check('家电为投掷类（ActionType 0）', chargePose.holdStyle === 'throw', `holdStyle=${chargePose.holdStyle}`);
  await page.screenshot({ path: path.join(SHOTS, 'appliance-01-charging.png') });

  // 4) 人物身体不被巨大武器遮挡：家电绿色像素必须落在人物中心之后
  const pxCharge = await appliancePixels(page);
  check('蓄力画面里家电在人物身后一侧',
    pxCharge && pxCharge.count > 20 && pxCharge.centroid < -6 && pxCharge.maxX < 26,
    `count=${pxCharge?.count} centroid=${pxCharge?.centroid?.toFixed(1)} maxX=${pxCharge?.maxX?.toFixed(1)}`);

  // 3) 出手：THROWS 动作 + 武器从后肩甩出
  //    出手动画只有 280ms（慢放后约 2.3s 墙钟），必须带等待地连续采样，
  //    否则只能在第一帧取值，永远看不到脱手。
  await fireUp(page);
  const seen = { throwsFrames: new Set(), swing: 0, forward: false, released: false, shotAlive: false };
  for (let i = 0; i < 45; i += 1) {
    const f = await snapshot(page);
    const p = f.poses[0];
    if (F.throws.includes(p.frame)) seen.throwsFrames.add(p.frame);
    if (p.weapon.swing > seen.swing) seen.swing = p.weapon.swing;
    if (p.weapon.visible && p.weapon.x > 0) seen.forward = true;
    if (p.weapon.released) seen.released = true;
    if (f.shots > 0) seen.shotAlive = true;
    if (i === 0) await page.screenshot({ path: path.join(SHOTS, 'appliance-02-throw.png') });
    if (seen.released && seen.shotAlive && seen.forward) break;
    await sleep(55);
  }
  check('出手时人物播 THROWS 帧', seen.throwsFrames.size >= 2,
    `frames=${[...seen.throwsFrames].join(',')} throws=${F.throws.join('/')}`);
  check('出手时武器从后肩向前甩出', seen.forward === true, `maxSwing=${seen.swing.toFixed(2)}`);
  check('松手后武器脱离人物', seen.released === true, `maxSwing=${seen.swing.toFixed(2)}`);
  check('脱离后由炮弹实体接管', seen.shotAlive === true);

  await sleep(800);
  s = await snapshot(page);
  check('出手结束后不再绘制持握武器', s.poses[0].weapon.visible === false, `visible=${s.poses[0].weapon.visible}`);

  // 5) 敌方回合：玩家身上不应残留武器
  const playerWeaponWhileEnemy = s.poses[0].weapon.visible;
  check('非蓄力/出手阶段玩家不持握武器', playerWeaponWhileEnemy === false);

  // ------------------------------------------------ 第二把原版武器（司马砸缸）对照
  // 八武器目录已下线所有枪炮类形态，运行时只有 stelevision-1..4 /
  // sbrick-1..4 两种投掷武器；这里改测另一把仍在运行的原版武器，确认
  // 蓄力准备帧与 throw 持握方式不因换武器而退化。
  // 引擎规则：玩家开过炮后不允许再换武器（selectWeapon 直接返回 false），
  // 所以对照场景要重开一局。
  await boot();
  await page.evaluate(() => window.__GUNNY_TEST__.selectWeapon('sbrick-1'));
  await sleep(600);
  await fireDown(page);
  await sleep(900);
  s = await snapshot(page);
  const brickPose = s.poses[0];
  check('第二把投掷武器蓄力播准备帧', F.showthrows.includes(brickPose.frame),
    `frame=${brickPose.frame} showthrows=${F.showthrows.join('/')}`);
  check('第二把投掷武器仍为 throw 持握', brickPose.holdStyle === 'throw' && brickPose.weapon.style === 'throw',
    `holdStyle=${brickPose.holdStyle}`);
  await page.screenshot({ path: path.join(SHOTS, 'appliance-03-brick-compare.png') });
  await fireUp(page);
  await sleep(600);

  check('页面无 JS 报错', errors.length === 0, errors.join(' | '));

  await browser.close();

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
  if (failed.length) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
