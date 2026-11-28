/**
 * 黑白家电最小闭环冒烟：房间四缩略图切换 -> 进入战斗 -> 合法发射 -> 命中爆炸 -> 进入下一回合。
 * 不断言像素、不生成图片，只读服务端状态。
 */
const puppeteer = require('puppeteer-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = 'http://127.0.0.1:8100/';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const getJSON = async (page, p) => page.evaluate(async (u) => (await fetch(u).then((r) => r.json())), p);
const cmd = async (page, body) =>
  page.evaluate(async (b) => {
    const r = await fetch('/api/command', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }, );
    return r.status;
  }, body);
const post = async (page, p, body) =>
  page.evaluate(async (u, b) => {
    const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) });
    return r.status;
  }, p, body);

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 800, deviceScaleFactor: 1 });
  const ok = [];
  const fail = [];

  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(3500);

  // 回到房间，装备 appliance
  await post(page, '/api/server/room/leave');
  await sleep(300);
  const eq = await post(page, '/api/server/room/weapon', { weaponInstanceId: 'wi_local-player_appliance' });
  eq === 200 ? ok.push('装备 appliance 200') : fail.push('装备 appliance -> ' + eq);

  // 1) 四态切换：API + 页面高亮
  for (const key of ['normal', 'v2', 'v3', 'v4']) {
    const st = await post(page, '/api/server/room/weapon/appearance', { weaponInstanceId: 'wi_local-player_appliance', appearance: key });
    const room = await getJSON(page, '/api/server/room');
    const w = room.room.weapons.find((x) => (x.id || x.instanceId || '').includes('appliance')) || room.room.equipped;
    const got = w && w.appearance;
    st === 200 && got === key ? ok.push(`切外观 ${key} -> 持久化 ${got}`) : fail.push(`切外观 ${key} 失败 st=${st} got=${got}`);
  }

  // 页面缩略图
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3000);
  const thumbs = await page.$$eval('.ddt-appearance', (els) =>
    els.map((e) => ({ key: e.dataset.appearance || e.getAttribute('data-appearance'), src: e.querySelector('img')?.getAttribute('src') })),
  );
  thumbs.length === 4 ? ok.push('房间显示 4 张缩略图: ' + thumbs.map((t) => t.key).join(',')) : fail.push('缩略图数量 ' + thumbs.length);
  const missImg = thumbs.filter((t) => !t.src);
  missImg.length ? fail.push('缩略图缺 src: ' + JSON.stringify(missImg)) : ok.push('4 张缩略图均已绑定现有资源');

  // 点击“形态三”，验证高亮与后端一致
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('.ddt-appearance')].find((e) => (e.dataset.appearance || e.getAttribute('data-appearance')) === 'v3');
    el?.click();
  });
  await sleep(1200);
  const roomAfter = await getJSON(page, '/api/server/room');
  const activeAfter = roomAfter.room.weapons.find((x) => (x.id || '').includes('appliance'));
  activeAfter?.appearance === 'v3' ? ok.push('点击缩略图形态三 -> 后端 appearance=v3') : fail.push('点击后 appearance=' + activeAfter?.appearance);

  // 2) 进入战斗：点按钮，等房间层隐藏
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3000);
  await page.click('[data-action="start-battle"]');
  await page.waitForFunction(() => document.getElementById('ddtServerLayer')?.hidden === true, { timeout: 20000 });
  ok.push('点击开始 -> 房间层隐藏，进入战斗');

  let s = null;
  for (let i = 0; i < 100; i++) {
    s = await getJSON(page, '/api/state');
    if (s.phase === 'player') break;
    await sleep(100);
  }
  s.phase === 'player' ? ok.push('进入玩家回合 phase=player') : fail.push('未进入玩家回合 phase=' + s.phase);
  s.weapon === 'appliance' ? ok.push('本局武器 appliance') : fail.push('武器=' + s.weapon);

  // 3) 合法发射：瞄准 + 蓄力到 ~400 力度 + 松手
  await cmd(page, { type: 'aim_absolute', value: 70 });
  await cmd(page, { type: 'charge_start' });
  let pe = 0;
  for (let i = 0; i < 160; i++) {
    await sleep(16);
    const st = await getJSON(page, '/api/state');
    pe = st.force || 0;
    if (pe >= 394) break;
  }
  const rel = await cmd(page, { type: 'charge_release' });
  rel === 200 ? ok.push(`蓄力 ${Math.round(pe)} 后发射（200）`) : fail.push('charge_release ' + rel);

  // 4) 命中/爆炸 + 坑洞
  let impact = null;
  for (let i = 0; i < 120; i++) {
    await sleep(100);
    const st = await getJSON(page, '/api/state');
    if (st.lastImpact) {
      impact = st.lastImpact;
      break;
    }
  }
  if (!impact) fail.push('未拿到 lastImpact');
  else {
    ok.push(`命中 ${impact.type} @(${impact.x},${impact.y}) craterArt=${impact.craterArt} removed=${impact.removed}`);
    if (impact.craterArt !== '321') fail.push('普通弹坑洞应为 321，实际 ' + impact.craterArt);
  }

  // 5) 回合继续：phase 离开 resolve
  let next = '';
  for (let i = 0; i < 100; i++) {
    await sleep(150);
    const st = await getJSON(page, '/api/state');
    next = st.phase;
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
