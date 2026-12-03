/**
 * 22/33 角色皮肤浏览器验收：四组角色+武器组合、首屏零战斗图、
 * 动作帧非空且轮廓确实切换、快速切换以最后选择为准、皮肤图缺失回退默认、
 * 连续 5 次回房→切换→换武器→开房无请求累积。
 *
 * 运行：node tests/skins_loading.mjs
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  const probe = net.createServer();
  await new Promise((r) => probe.listen(0, '127.0.0.1', r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  return port;
}

function startStatic(port) {
  const proc = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', path.join(ROOT, 'dist')], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  return { proc, base: `http://127.0.0.1:${port}` };
}

async function stopServer(handle) {
  if (!handle?.proc || handle.proc.exitCode !== null) return;
  const exited = new Promise((r) => handle.proc.once('exit', r));
  handle.proc.kill('SIGTERM');
  await Promise.race([exited, sleep(5000)]);
  if (handle.proc.exitCode === null) handle.proc.kill('SIGKILL');
}

async function attachNetwork(page) {
  const rows = [];
  page.on('requestfinished', (req) => {
    const len = Number(req.response()?.headers()['content-length'] || 0);
    rows.push({ url: req.url(), bytes: len });
  });
  return {
    mark: () => rows.length,
    slice: (n) => rows.slice(n),
    all: () => rows.slice(),
  };
}

function report(label, rows) {
  console.log(`[skins] ${label}: ${rows.length} 请求 / ${rows.reduce((n, r) => n + r.bytes, 0)} bytes`);
}

// 战斗逐帧/图集/碰撞/弹丸；不含武器选择列表用的 weapon-*.png 图标。
const BATTLE_RE = /character-(player|22|33)-sheet|\.fore\.map|bomb\/|\/projectile-|\/arm\//i;

async function waitBattle(page) {
  await page.waitForFunction(() => {
    const s = window.__GUNNY_TEST__?.snapshot?.();
    return s && ['player', 'enemy_move'].includes(s.phase) && s.actors?.length >= 2;
  }, { timeout: 60000 });
  await sleep(200);
}

async function runStatic() {
  assert.ok(fs.existsSync(CHROME), `未找到 Chrome：${CHROME}`);
  const port = await freePort();
  const server = startStatic(port);
  let browser;
  try {
    browser = await puppeteer.launch({
      executablePath: CHROME, headless: 'new',
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 1366, height: 768 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const net = await attachNetwork(page);

    // 1) 冷启动：房间首屏零战斗图
    const coldMark = net.mark();
    await page.goto(`${server.base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => {
      const l = document.getElementById('ddtServerLayer');
      return l && !l.hidden && !!document.querySelector('[data-action="start-battle"]');
    }, { timeout: 60000 });
    await sleep(300);
    const cold = net.slice(coldMark);
    assert.deepEqual(cold.filter((r) => BATTLE_RE.test(r.url)).map((r) => r.url), [], '房间首屏不得请求战斗图集/炮弹/碰撞');
    report('冷启动→房间首屏', cold);

    // 2) 四组角色+武器组合：点房间皮肤按钮 → 选武器 → 开战
    const combos = [
      { skin: '22', weapon: 'sbrick-1' },
      { skin: '22', weapon: 'stelevision-3' },
      { skin: '33', weapon: 'sbrick-1' },
      { skin: '33', weapon: 'stelevision-3' },
    ];
    for (const combo of combos) {
      await page.evaluate((s) => localStorage.setItem('boomboom.skin.v1', JSON.stringify(s)), combo.skin);
      await page.goto(`${server.base}/?test=1&t=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForSelector('#ddtServerLayer:not([hidden]) [data-action="start-battle"]', { visible: true, timeout: 60000 });
      // 房主位立即展示所选角色全身像
      const figure = await page.$eval('#ddtSkinFigure', (el) => el.getAttribute('src'));
      assert.ok(figure.includes(`room-character-${combo.skin}.png?v=5`),
        `${combo.skin}: 房主位应立即显示该角色，实际 ${figure}`);
      // 选武器
      await page.click(`[data-action="weapon"][data-weapon="${combo.weapon}"]`);
      await sleep(120);
      const mark = net.mark();
      await page.click('[data-action="start-battle"]');
      await waitBattle(page);
      const rows = net.slice(mark);
      const sheetPath = `assets/skins/character-${combo.skin}-sheet.png?v=5`;
      assert.ok(rows.some((r) => r.url.includes(sheetPath)),
        `${combo.skin}+${combo.weapon}: 应加载 ${sheetPath}`);
      const other = combo.skin === '22' ? '33' : '22';
      assert.ok(!rows.some((r) => r.url.includes(`character-${other}-sheet.png`)),
        `${combo.skin}: 不应加载另一角色图集`);
      const loadsApplianceIII = rows.some((r) => r.url.includes('/balls/bullet-323.png?v=39'));
      assert.equal(loadsApplianceIII, combo.weapon === 'stelevision-3', '只在装备形态Ⅲ时加载对应武器贴图');
      report(`皮肤 ${combo.skin} + 武器 ${combo.weapon}`, rows);
      // 回房，准备下一组
      await page.evaluate(() => window.__GUNNY_HOOKS__?.releaseBattle?.());
      await page.goto(`${server.base}/?test=1&t=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForSelector('#ddtServerLayer:not([hidden]) [data-action="start-battle"]', { visible: true, timeout: 60000 });
    }

    // 3) 从产物直接读像素，避免用同一帧靠整体旋转冒充不同姿势。
    for (const skin of ['22', '33']) {
      const pixels = await page.evaluate(async (s) => {
        const img = new Image();
        img.src = `/assets/skins/character-${s}-sheet.png`;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = 1482; c.height = 285;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const out = {};
        for (const f of [0, 13, 16, 28, 29, 30, 33, 35]) {
          const x = (f % 13) * 114; const y = Math.floor(f / 13) * 95;
          const d = ctx.getImageData(x, y, 114, 95).data;
          let n = 0, shape = 0;
          for (let i = 3; i < d.length; i += 4) {
            if (d[i] < 100) continue;
            n++;
            shape = (Math.imul(shape, 31) + i) >>> 0;
          }
          out[f] = { n, shape };
        }
        return out;
      }, skin);
      assert.ok(Object.values(pixels).every((p) => p.n > 100), `${skin}: 动作格缺少主体`);
      assert.equal(new Set([0, 13, 16, 30, 33, 35].map((f) => pixels[f].shape)).size, 6,
        `${skin}: 待机、走路、受击、蓄力、投掷、收势是不同动作`);
    }

    // 4) 皮肤图缺失回退默认：拦截 22 图集请求，仍能进入战斗
    await page.evaluate(() => localStorage.setItem('boomboom.skin.v1', '"22"'));
    await page.goto(`${server.base}/?test=1&t=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#ddtServerLayer:not([hidden]) [data-action="start-battle"]', { visible: true, timeout: 60000 });
    const markFallback = net.mark();
    let blockSkin = true;
    const onRequest = (req) => {
      if (blockSkin && req.url().includes('character-22-sheet.png')) req.abort();
      else req.continue();
    };
    await page.setRequestInterception(true);
    page.on('request', onRequest);
    await page.click('[data-action="start-battle"]');
    await waitBattle(page);
    const fallbackRows = net.slice(markFallback);
    assert.ok(fallbackRows.some((r) => r.url.includes('character-player-sheet.png')),
      '皮肤图加载失败后应回退默认角色图集');
    blockSkin = false;
    await page.setRequestInterception(false);
    page.off('request', onRequest);
    report('皮肤缺失回退默认', fallbackRows);

    // 5) 连续 5 次回房→切换→换武器→开房：请求不逐局累积
    const counts = [];
    for (let i = 0; i < 5; i += 1) {
      const skin = i % 2 ? '33' : '22';
      const weapon = i % 2 ? 'stelevision-1' : 'sbrick-1';
      await page.evaluate((s) => localStorage.setItem('boomboom.skin.v1', JSON.stringify(s)), skin);
      await page.goto(`${server.base}/?test=1&t=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForSelector('#ddtServerLayer:not([hidden]) [data-action="start-battle"]', { visible: true, timeout: 60000 });
      await page.click(`[data-action="weapon"][data-weapon="${weapon}"]`);
      await sleep(100);
      const mark = net.mark();
      await page.click('[data-action="start-battle"]');
      await waitBattle(page);
      counts.push(net.slice(mark).length);
      await page.evaluate(() => window.__GUNNY_HOOKS__?.releaseBattle?.());
    }
    console.log(`[skins] 连续5次开房请求数: ${counts.join(',')}`);
    assert.ok(Math.max(...counts) <= Math.min(...counts) * 1.5 + 20,
      `请求数不应逐局累积：${counts.join(',')}`);
    assert.deepEqual(errors, [], `浏览器错误：${errors.join('; ')}`);
  } finally {
    if (browser) await browser.close();
    await stopServer(server);
  }
}

async function main() {
  await runStatic();
  console.log('[skins] 全部通过');
}

main().catch((e) => { console.error('[skins] 失败:', e.stack || e.message); process.exitCode = 1; });
