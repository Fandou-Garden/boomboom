/**
 * 八武器房间冒烟：房间只显示八项 → 装备形态Ⅱ → 进入战斗 → 合法发射 →
 * 命中爆炸 → 进入下一回合。只读服务端状态，不断言像素。
 */
const puppeteer = require('puppeteer-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = process.env.GAME_URL || 'http://127.0.0.1:8100/';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const getJSON = async (page, p) => page.evaluate(async (u) => (await fetch(u).then((r) => r.json())), p);
const cmd = async (page, body) =>
  page.evaluate(async (b) => {
    const r = await fetch('/api/command', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    return r.status;
  }, body);
const post = async (page, p, body) =>
  page.evaluate(async (u, b) => {
    const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) });
    return r.status;
  }, p, body);

const EIGHT = [
  'stelevision-1', 'stelevision-2', 'stelevision-3', 'stelevision-4',
  'sbrick-1', 'sbrick-2', 'sbrick-3', 'sbrick-4',
];

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 800, deviceScaleFactor: 1 });
  const ok = [];
  const fail = [];

  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(3500);

  await post(page, '/api/server/room/leave');
  await sleep(300);

  // 1) 房间恰好八项，卡片图标来自原版 arm/<Pic>/1/icon.png
  const room = await getJSON(page, '/api/server/room');
  const ids = room.room.weapons.map((w) => w.weaponId);
  JSON.stringify(ids) === JSON.stringify(EIGHT)
    ? ok.push('房间 API 恰好八项，顺序固定')
    : fail.push('房间武器=' + JSON.stringify(ids));
  const badIcon = room.room.weapons.filter((w) => !w.icon || !w.icon.endsWith('.png'));
  badIcon.length ? fail.push('缺图标: ' + JSON.stringify(badIcon.map((w) => w.weaponId))) : ok.push('八项均带原版图标');
  const dupBall = room.room.weapons.filter((w) => w.normalBallId === w.specialBallId);
  dupBall.length ? fail.push('普通/大招炮弹相同: ' + JSON.stringify(dupBall.map((w) => w.weaponId)))
    : ok.push('普通弹与大招弹为不同 Ball ID');

  const cards = await page.$$eval('.ddt-weapon', (els) => els.map((e) => e.textContent.trim()));
  cards.length === 8 ? ok.push('房间 UI 显示 8 张武器卡') : fail.push('房间 UI 卡片数 ' + cards.length);
  const appearance = await page.$$eval('.ddt-appearance', (els) => els.length);
  appearance === 0 ? ok.push('已移除旧「切换外观」入口') : fail.push('仍存在外观缩略图 ' + appearance);

  // 2) 装备形态Ⅱ
  const eq = await post(page, '/api/server/room/weapon', { weaponInstanceId: 'wi_local-player_stelevision-2' });
  eq === 200 ? ok.push('装备 stelevision-2（200）') : fail.push('装备 stelevision-2 -> ' + eq);

  // 3) 进入战斗
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3000);
  await page.click('[data-action="start-battle"]');
  await page.waitForFunction(() => document.getElementById('ddtServerLayer')?.hidden === true, { timeout: 20000 });
  ok.push('点击开始 -> 进入战斗');

  let s = null;
  for (let i = 0; i < 100; i++) {
    s = await getJSON(page, '/api/state');
    if (s.phase === 'player') break;
    await sleep(100);
  }
  s.phase === 'player' ? ok.push('进入玩家回合') : fail.push('phase=' + s.phase);
  s.weapon === 'stelevision-2' ? ok.push('战斗冻结武器 stelevision-2') : fail.push('武器=' + s.weapon);

  // 4) 合法发射：走真实「蓄力 → 松手」链路，但力度取推荐解算值，
  //    避免轮询粒度的几十点差异让炮弹落到悬崖边缘（会飞出地图）。
  const target = await page.evaluate(() => {
    const t = window.__GUNNY_TEST__;
    t.setAngle(60);
    const rec = t.recommendation();
    return rec?.reachable ? { angle: 60, force: Math.round(rec.force) } : null;
  });
  target ? ok.push(`推荐解算：${target.angle}° / 力度 ${target.force}`) : fail.push('推荐解算失败');
  const wantForce = target ? target.force : 640;
  await cmd(page, { type: 'aim_absolute', value: target ? target.angle : 60 });
  await cmd(page, { type: 'charge_start' });
  let pe = 0;
  for (let i = 0; i < 400; i++) {
    await sleep(16);
    const st = await getJSON(page, '/api/state');
    pe = st.force || 0;
    if (pe >= wantForce) break;
  }
  const rel = await cmd(page, { type: 'charge_release' });
  rel === 200 ? ok.push(`蓄力 ${Math.round(pe)} 后发射`) : fail.push('charge_release ' + rel);

  // 5) 命中：形态Ⅱ普通弹的坑洞仍是同家族 321
  let impact = null;
  for (let i = 0; i < 140; i++) {
    await sleep(100);
    const st = await getJSON(page, '/api/state');
    if (st.lastImpact) { impact = st.lastImpact; break; }
  }
  if (!impact) fail.push('未拿到 lastImpact');
  else {
    ok.push(`命中 ${impact.type} craterArt=${impact.craterArt} removed=${impact.removed}`);
    if (impact.craterArt !== '321') fail.push('普通弹坑洞应为 321，实际 ' + impact.craterArt);
    if (impact.damage && impact.damage !== 340) fail.push('普通伤害应为 340，实际 ' + impact.damage);
  }

  // 6) 回合推进
  let next = '';
  for (let i = 0; i < 100; i++) {
    await sleep(150);
    next = (await getJSON(page, '/api/state')).phase;
    if (next === 'player' || next === 'enemy' || next === 'enemy_move') break;
  }
  next && next !== 'resolve' ? ok.push('结算后进入下一拍 phase=' + next) : fail.push('回合未推进 phase=' + next);

  console.log('\n== PASS ==');
  ok.forEach((x) => console.log('  ✓ ' + x));
  if (fail.length) {
    console.log('\n== FAIL ==');
    fail.forEach((x) => console.log('  ✗ ' + x));
  }
  console.log(`\n结果：${ok.length} 通过 / ${fail.length} 失败`);
  await browser.close();
  process.exitCode = fail.length ? 1 : 0;
})().catch((e) => {
  console.error('脚本异常:', e.message);
  process.exitCode = 1;
});
