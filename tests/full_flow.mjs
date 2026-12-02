/**
 * 全流程验收（静态站 = 玩家打开分享链接的真实入口）：
 *   首屏加载 → 个人房间 → 房内选地图 + 选武器 → 点开始 → 加载所选地图
 *   → 战斗 → 暂停 / 继续 → 主动结束回房 → 再开一局 → 结算翻牌 → 回同一个房间
 *
 * SOURCE 对照见 docs/FLOW_AUDIT_2026-11-30.md 与本轮提交说明：
 *   RoomInfo.mapId / RoomManager.current / TakeOutCardController.setState()
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LABEL = process.argv[2] || 'run';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.wasm': 'application/wasm', '.gz': 'application/gzip',
  '.webp': 'image/webp', '.map': 'application/octet-stream',
};

function staticServe() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://local').pathname);
    requests.push(pathname);
    if (pathname.startsWith('/api/')) { res.writeHead(404); res.end('not found'); return; }
    const file = path.resolve(DIST, pathname === '/' ? 'index.html' : pathname.slice(1));
    if (!file.startsWith(`${DIST}${path.sep}`)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.readFile(file, (error, data) => {
      if (error) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () =>
    resolve({ server, requests, port: server.address().port })));
}

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});
try {
  const { server, requests, port } = await staticServe();
  const base = `http://127.0.0.1:${port}`;
  const page = await browser.newPage();
  await page.setCacheEnabled(false);
  await page.setViewport({ width: 1120, height: 820, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  // ---------- 1. 首屏加载 → 个人房间 ----------
  await page.goto(`${base}/?test=1&map=1156`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__GUNNY_ROOM_UI__?.isLocalRoom?.(), { timeout: 30000 });
  await page.waitForFunction(() => {
    const layer = document.getElementById('ddtServerLayer');
    return layer && !layer.hidden && !document.getElementById('ddtRoom').hidden;
  }, { timeout: 30000 });
  await sleep(500);
  check('首屏加载后直接进个人房间', await page.evaluate(() =>
    !document.getElementById('ddtServerLayer').hidden
    && document.getElementById('roomMapPicker').hidden
    && !document.getElementById('mapPicker') && !document.getElementById('mapButton')
    && document.querySelectorAll('[data-action="toggle-map-picker"]').length === 1
    && !window.__GUNNY_HOOKS__.battleState().active),
  await page.evaluate(() => window.__GUNNY_HOOKS__?.battleState?.() || 'no-hooks'));

  // ---------- 2. 房内选地图 ----------
  const heavyOf = (list) => list.filter((p) => /map-\d+-(back|fore)|fore\.map/.test(p));
  check('选图阶段没有加载完整地图资源', heavyOf(requests).length === 0, heavyOf(requests).join(',') || 'none');
  await page.evaluate(() => document.querySelector('[data-action="toggle-map-picker"]').click());
  check('房间内可打开选图弹窗', await page.evaluate(() => !document.getElementById('roomMapPicker').hidden));
  await page.evaluate(() => document.querySelector('#ddtMapGrid .ddt-map[data-map="1002"]').click());
  await sleep(220);
  check('房内选图只高亮所选地图并更新预览', await page.evaluate(() => {
    const active = [...document.querySelectorAll('#ddtMapGrid .ddt-map.is-active')].map((e) => e.dataset.map);
    const thumb = document.getElementById('roomMapThumb').src;
    return active.length === 1 && active[0] === '1002' && thumb.includes('1002-preview.webp');
  }));
  await page.evaluate(() => document.querySelector('#roomMapPicker .cmp-close').click());
  check('选完关掉弹窗', await page.evaluate(() => document.getElementById('roomMapPicker').hidden));
  check('选图全程仍不加载完整地图资源', heavyOf(requests).length === 0, heavyOf(requests).join(',') || 'none');

  // ---------- 3. 房内选武器 ----------
  await page.evaluate(() => document.querySelector('#ddtWeaponList .ddt-weapon[data-weapon="sbrick-2"]').click());
  await sleep(200);
  check('房内可换武器并高亮', await page.evaluate(() => {
    const active = [...document.querySelectorAll('#ddtWeaponList .ddt-weapon.is-active')].map((e) => e.dataset.weapon);
    const label = document.getElementById('ddtEquipped').textContent;
    return active.length === 1 && active[0] === 'sbrick-2' && label.includes('形态Ⅱ');
  }));

  // ---------- 4. 点开始 → 加载所选地图 → 战斗 ----------
  requests.length = 0;
  await page.click('[data-action="start-battle"]');
  await page.waitForFunction(() => window.__GUNNY_HOOKS__?.battleState?.().active, { timeout: 120000 });
  const bs = await page.evaluate(() => window.__GUNNY_HOOKS__.battleState());
  check('开始后进入战斗，地图/武器都是房内所选',
    bs.mapId === '1002' && bs.weaponId === 'sbrick-2', JSON.stringify(bs));
  const loaded = heavyOf(requests).map((p) => (p.match(/map-(\d+)/) || [])[1] || (p.match(/(\d+)\.fore/) || [])[1]);
  check('只加载所选地图的完整资源', loaded.length > 0 && loaded.every((id) => id === '1002'), loaded.join(','));

  // ---------- 5. 暂停 / 继续 ----------
  await page.click('#pause');
  check('战斗中可暂停', await page.evaluate(() => !document.getElementById('pauseMenu').hidden));
  const clock = () => page.evaluate(() => window.__GUNNY_ENGINE__.match.time);
  const frozenTime = await clock();
  await sleep(250);
  check('暂停冻结权威引擎', (await clock()) === frozenTime);
  await page.click('#pauseResume');
  check('暂停后可继续', await page.evaluate(() => document.getElementById('pauseMenu').hidden));

  await page.waitForFunction((t) => window.__GUNNY_ENGINE__.match.time > t, {}, frozenTime);
  await page.evaluate(() => { window.previousMatch = window.__GUNNY_ENGINE__.match; });
  await page.click('#pause');
  await page.click('#pauseRestart');
  await page.waitForFunction(() => window.__GUNNY_HOOKS__.battleState().active
    && window.previousMatch !== window.__GUNNY_ENGINE__.match
    && document.getElementById('ddtServerLayer').hidden);
  check('重开同图，回合与体力重置', await page.evaluate(() => {
    const m = window.__GUNNY_ENGINE__.match;
    return window.__GUNNY_MAP_ID__ === '1002' && m.stamina === 2000 && m.stats.playerShots === 0;
  }));
  await page.evaluate(() => document.activeElement?.blur());
  for (const key of ['1', '2', '3']) await page.keyboard.press(key);
  await page.keyboard.down('Space');
  await sleep(220);
  await page.keyboard.up('Space');
  await page.waitForFunction(() => window.__GUNNY_ENGINE__.match.stats.playerShots === 12, { timeout: 25000 });
  const fires = await page.evaluate(() => window.__GUNNY_ENGINE__.match.eventLog
    .filter((e) => e.type === 'fire' && e.data.actor === 0).map((e) => e.data.shell || 0));
  check('实按 1、2、3 再发射：四轮分别从第 1、4、7、10 弹开始', fires.join() === '0,3,6,9', fires.join());
  // ---------- 6. 主动结束回房，选中的图/武器保留 ----------
  await page.click('#pause');
  await page.click('#pauseQuit');
  await page.waitForFunction(() => !document.getElementById('ddtServerLayer').hidden, { timeout: 10000 });
  check('主动结束后回到同一个房间', await page.evaluate(() =>
    !document.getElementById('ddtServerLayer').hidden
    && !document.getElementById('ddtRoom').hidden
    && !window.__GUNNY_HOOKS__.battleState().active));
  check('回房后地图/武器保留', await page.evaluate(() => {
    const l = window.__GUNNY_ROOM_UI__.getLoadout();
    return l.mapId === '1002' && l.weaponId === 'sbrick-2';
  }));

  // ---------- 7. 换图换武器再开一局 ----------
  await page.evaluate(() => document.querySelector('[data-action="toggle-map-picker"]').click());
  await page.evaluate(() => document.querySelector('#ddtMapGrid .ddt-map[data-map="1003"]').click());
  await page.evaluate(() => document.querySelector('#roomMapPicker .cmp-close').click());
  await page.evaluate(() => document.querySelector('#ddtWeaponList .ddt-weapon[data-weapon="sbrick-3"]').click());
  requests.length = 0;
  await page.click('[data-action="start-battle"]');
  await page.waitForFunction(() => window.__GUNNY_HOOKS__?.battleState?.().active, { timeout: 120000 });
  const bs2 = await page.evaluate(() => window.__GUNNY_HOOKS__.battleState());
  check('回房后换图换武器可开下一局', bs2.mapId === '1003' && bs2.weaponId === 'sbrick-3', JSON.stringify(bs2));

  // ---------- 8. 结算翻牌 → 回房 ----------
  await page.evaluate(() => window.__GUNNY_HOOKS__.showResult({
    winner: 0, stats: { playerShots: 1, playerHits: 1 }, round: 1,
  }));
  await page.waitForFunction(() => !document.getElementById('modal').hidden, { timeout: 10000 });
  check('战斗结束进入结算', await page.evaluate(() => document.getElementById('modal').classList.contains('is-result')));
  check('结算按钮文案是返回房间', await page.evaluate(() =>
    document.getElementById('modalAction').textContent.trim() === '返回房间'));
  await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#cardsRow .result-card')];
    cards.slice(0, 2).forEach((c) => c.click());
  });
  await sleep(250);
  check('结算可翻牌', await page.evaluate(() =>
    document.querySelectorAll('#cardsRow .result-card.is-picked').length === 2
    && !document.querySelector('#cardsRow .result-card.is-preview')));
  await page.evaluate(() => document.querySelector('#cardsRow .result-card:enabled')?.click());
  check('选满后揭晓整盘，已选卡与展示卡区分', await page.evaluate(() =>
    document.querySelectorAll('#cardsRow .result-card.is-picked:disabled').length === 3
    && document.querySelectorAll('#cardsRow .result-card.is-preview:disabled').length === 6));
  await page.evaluate(() => {
    document.getElementById('claimReward').click();
    document.getElementById('resultReplay').click();
  });
  await page.waitForFunction(() => window.__GUNNY_HOOKS__.battleState().active
    && document.getElementById('modal').hidden && document.getElementById('ddtServerLayer').hidden
    && window.__GUNNY_ENGINE__.match.stats.playerShots === 0);
  check('胜后领牌能直接再战', await page.evaluate(() => window.__GUNNY_MAP_ID__ === '1003'));
  await page.evaluate(() => window.__GUNNY_HOOKS__.showResult({
    winner: 1, stats: {}, round: 1,
  }));
  check('败局可重试，不生成翻牌区', await page.evaluate(() =>
    !document.getElementById('cardsRow') && !document.getElementById('resultReplay').disabled));
  await page.evaluate(() => document.getElementById('modalAction').click());
  await page.waitForFunction(() => !document.getElementById('ddtServerLayer').hidden, { timeout: 10000 });
  check('翻牌后回到同一个房间并可继续换图', await page.evaluate(() =>
    !document.getElementById('ddtServerLayer').hidden
    && !window.__GUNNY_HOOKS__.battleState().active
    && document.getElementById('roomMapPicker').hidden));

  if (process.env.DDT_FLOW_SCREENSHOT) await page.screenshot({ path: process.env.DDT_FLOW_SCREENSHOT });
  check('全程无页面错误', errors.length === 0, errors.join(' | ') || 'none');
  server.close();
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\nRESULT ${results.length - failed.length}/${results.length} PASS (${LABEL})`);
if (failed.length) process.exitCode = 1;
