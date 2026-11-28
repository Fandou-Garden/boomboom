/**
 * 八种原版武器形态 —— 真实浏览器验收。
 *
 * 对八把武器逐一执行「房间选武器 → 开始战斗 → 普通攻击 → 大招」，
 * 断言：
 *   * 战斗冻结的 weapon 与服务端目录一致
 *   * 普通攻击命中坑洞 = Common 对应的 Crater（黑白家电 321 / 司马砸缸 381）
 *   * 大招命中坑洞 = Special 对应的 Crater（331 / 391），且伤害 = 510（普通 340×1.5）
 *   * 页面无未捕获 JS 错误、无 404 资源
 * 同时输出 16 张截图到 dist/screenshots/eight-weapons/。
 *
 * 用法：GAME_URL=http://127.0.0.1:8100/?test=1 node tests/eight_weapons.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = process.env.GAME_URL || 'http://127.0.0.1:8100/?test=1';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = path.join(__dirname, '..', 'dist', 'screenshots', 'eight-weapons');

const WEAPONS = [
  { key: 'stelevision-1', label: '极·黑白家电（普通形态）', normal: '321', special: '331' },
  { key: 'stelevision-2', label: '极·黑白家电（形态Ⅱ）', normal: '321', special: '331' },
  { key: 'stelevision-3', label: '极·黑白家电（形态Ⅲ）', normal: '321', special: '331' },
  { key: 'stelevision-4', label: '极·黑白家电（形态Ⅳ）', normal: '321', special: '331' },
  { key: 'sbrick-1', label: '极·司马砸缸（普通形态）', normal: '381', special: '391' },
  { key: 'sbrick-2', label: '极·司马砸缸（形态Ⅱ）', normal: '381', special: '391' },
  { key: 'sbrick-3', label: '极·司马砸缸（形态Ⅲ）', normal: '381', special: '391' },
  { key: 'sbrick-4', label: '极·司马砸缸（形态Ⅳ）', normal: '381', special: '391' },
];

const ok = [];
const fail = [];
const note = (good, text) => (good ? ok.push(text) : fail.push(text));

async function api(page, method, url, body) {
  return page.evaluate(async (m, u, b) => {
    const r = await fetch(u, {
      method: m,
      headers: b ? { 'content-type': 'application/json' } : undefined,
      body: b ? JSON.stringify(b) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, method, url, body);
}
const state = async (page) => (await api(page, 'GET', '/api/state')).body;

async function waitPhase(page, phases, tries = 160) {
  for (let i = 0; i < tries; i += 1) {
    const s = await state(page);
    if (phases.includes(s.phase)) return s;
    await sleep(100);
  }
  return state(page);
}

/** 用当前武器原版包线的中值角度，向引擎求解一个真能命中的力度。 */
async function solveForce(page, angle) {
  const rec = await page.evaluate((a) => {
    const t = window.__GUNNY_TEST__;
    t.setAngle(a);
    return t.recommendation();
  }, angle);
  return rec?.reachable ? Math.round(rec.force) : null;
}

/**
 * 调试模式下用服务端 `fire` 直接下发角度/力度：力度是解算出的精确值，
 * 不会被蓄力轮询的 16ms 粒度抬高（那会让炮弹越过目标）。
 * 真实「蓄力→松手」链路由 tests/tv_smoke.cjs 覆盖。
 */
async function fireWith(page, angle, force) {
  const res = await api(page, 'POST', '/api/command', { type: 'fire', actor: 0, angle, force });
  if (res.status !== 200) fail.push(`fire 被拒绝：${JSON.stringify(res.body)}`);
  return force;
}

async function waitImpact(page, tries = 180) {
  for (let i = 0; i < tries; i += 1) {
    await sleep(100);
    const s = await state(page);
    if (s.lastImpact) return s.lastImpact;
  }
  return null;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });

  const pageErrors = [];
  const missing = [];
  page.on('pageerror', (e) => pageErrors.push(String(e.message || e)));
  page.on('response', (r) => {
    if (r.status() === 404) missing.push(r.url());
  });

  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(3500);
  await api(page, 'POST', '/api/server/room/leave');
  await sleep(300);

  // 原版爆炸帧必须真的装进渲染器（4 组 × 51 帧），而不是回退到粒子圆点。
  await page.waitForFunction(() => {
    const frames = window.__GUNNY_TEST__?.explosionFrames?.() || {};
    return Object.keys(frames).length === 4
      && Object.values(frames).every((n) => n >= 51);
  }, { timeout: 30000 }).catch(() => {});
  const frames = await page.evaluate(() => window.__GUNNY_TEST__.explosionFrames());
  note(Object.keys(frames).length === 4 && Object.values(frames).every((n) => n >= 51),
    `原版爆炸帧已装载 ${JSON.stringify(frames)}`);

  const room = (await api(page, 'GET', '/api/server/room')).body.room;
  note(JSON.stringify(room.weapons.map((w) => w.weaponId))
    === JSON.stringify(WEAPONS.map((w) => w.key)), '房间 API 恰好八项');

  for (const w of WEAPONS) {
    const def = room.weapons.find((x) => x.weaponId === w.key);
    const instanceId = def?.id;
    if (!instanceId) { fail.push(`${w.key} 缺少武器实例`); continue; }

    // 每把武器重新加载一次页面：客户端地形与服务端一样从零开始，
    // 避免上一局留下的坑洞让瞄准解算与权威弹道出现偏差。
    await page.reload({ waitUntil: 'domcontentloaded' });
    await sleep(2600);

    // --- 普通攻击 ---
    await api(page, 'POST', '/api/server/room/leave');
    await sleep(150);
    const equip = await api(page, 'POST', '/api/server/room/weapon', { weaponInstanceId: instanceId });
    note(equip.status === 200, `${w.key} 房间装备成功`);
    const started = await api(page, 'POST', '/api/server/room/start', {});
    note(started.status === 200, `${w.key} 开始战斗`);
    const s0 = await waitPhase(page, ['player']);
    note(s0.weapon === w.key, `${w.key} 战斗冻结武器（实际 ${s0.weapon}）`);
    const angle = Math.round(((def.angleMin ?? 30) + (def.angleMax ?? 60)) / 2);
    const normalForce = await solveForce(page, angle);
    note(normalForce !== null, `${w.key} 角度 ${angle}° 可解出命中力度（${normalForce}）`);
    // 等「轮到你出手」横幅淡出，截图里才能看到真实炮弹与手持武器。
    await sleep(1700);
    // 真实蓄力一瞬的持武特写（原版 arm/<Pic>/1/1/game.png 贴图集），
    // 然后取消蓄力，用精确力度走调试发射，保证命中与伤害可断言。
    await api(page, 'POST', '/api/command', { type: 'aim_absolute', value: angle });
    await api(page, 'POST', '/api/command', { type: 'charge_start' });
    await sleep(280);
    await page.screenshot({
      path: path.join(OUT, `${w.key}-hold.png`),
      clip: { x: 120, y: 280, width: 420, height: 300 },
    });
    await api(page, 'POST', '/api/command', { type: 'charge_cancel' });
    await fireWith(page, angle, normalForce ?? 430);
    await sleep(420);
    await page.screenshot({ path: path.join(OUT, `${w.key}-normal.png`) });
    const hit = await waitImpact(page);
    if (hit) {
      // 命中后 260ms：原版 blastOutMovie 爆炸动画 + 新挖出的坑都在画面里。
      await sleep(260);
      await page.screenshot({ path: path.join(OUT, `${w.key}-normal-boom.png`) });
    }
    if (!hit) { fail.push(`${w.key} 普通攻击没有命中事件`); }
    else {
      note(hit.craterArt === w.normal, `${w.key} 普通弹坑洞 ${hit.craterArt}（期望 ${w.normal}）`);
      const booms = await page.evaluate(() => window.__GUNNY_TEST__.booms());
      note(booms.length > 0 && booms.some((b) => b.art === w.normal),
        `${w.key} 播放对应爆炸动画 boom-${w.normal}（${JSON.stringify(booms.map((b) => b.art))}）`);
      note(hit.damage === 340, `${w.key} 普通伤害 ${hit.damage}（期望 340）`);
    }

    // --- 大招 ---
    await api(page, 'POST', '/api/server/room/leave');
    await sleep(150);
    await api(page, 'POST', '/api/server/room/weapon', { weaponInstanceId: instanceId });
    await api(page, 'POST', '/api/server/room/start', {});
    await waitPhase(page, ['player']);
    await api(page, 'POST', '/api/command', { type: 'debug_set_energy', value: 100 });
    const pow = await api(page, 'POST', '/api/command', { type: 'pow', value: 100 });
    note(pow.status === 200, `${w.key} 大招已选中`);
    const powForce = await solveForce(page, angle);
    await sleep(1700);
    await fireWith(page, angle, powForce ?? normalForce ?? 430);
    await sleep(420);
    await page.screenshot({ path: path.join(OUT, `${w.key}-special.png`) });
    const powHit = await waitImpact(page);
    if (powHit) {
      await sleep(260);
      await page.screenshot({ path: path.join(OUT, `${w.key}-special-boom.png`) });
    }
    if (!powHit) { fail.push(`${w.key} 大招没有命中事件`); }
    else {
      note(powHit.craterArt === w.special, `${w.key} 大招坑洞 ${powHit.craterArt}（期望 ${w.special}）`);
      const powBooms = await page.evaluate(() => window.__GUNNY_TEST__.booms());
      note(powBooms.length > 0 && powBooms.some((b) => b.art === w.special),
        `${w.key} 大招播放爆炸动画 boom-${w.special}`);
      note(powHit.damage === 510, `${w.key} 大招伤害 ${powHit.damage}（期望 510）`);
    }
  }

  await api(page, 'POST', '/api/server/room/leave');
  note(pageErrors.length === 0, `页面无未捕获 JS 错误${pageErrors.length ? '：' + pageErrors.slice(0, 3).join(' | ') : ''}`);
  note(missing.length === 0, `无资源 404${missing.length ? '：' + [...new Set(missing)].slice(0, 6).join(' | ') : ''}`);

  console.log('\n== PASS ==');
  ok.forEach((x) => console.log('  ✓ ' + x));
  if (fail.length) {
    console.log('\n== FAIL ==');
    fail.forEach((x) => console.log('  ✗ ' + x));
  }
  console.log(`\n结果：${ok.length} 通过 / ${fail.length} 失败`);
  console.log(`截图目录：${OUT}`);
  await browser.close();
  process.exitCode = fail.length ? 1 : 0;
})().catch((e) => {
  console.error('脚本异常:', e);
  process.exitCode = 1;
});
