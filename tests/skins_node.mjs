/**
 * Node 版房间皮肤入口验收 + 横屏截图证据。
 * 运行：node tests/skins_node.mjs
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
const TSX = path.join(ROOT, 'node_modules', '.bin', 'tsx');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SHOTS = path.join(ROOT, 'tests', 'screenshots', 'skins');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  const probe = net.createServer();
  await new Promise((r) => probe.listen(0, '127.0.0.1', r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  return port;
}

async function startNode(port, dataDir) {
  const proc = spawn(TSX, ['server-node/src/index.ts'], {
    cwd: ROOT,
    env: { ...process.env, DDT_HOST: '127.0.0.1', DDT_PORT: String(port),
      DDT_DATA_DIR: dataDir, DDT_DB_PATH: path.join(dataDir, 'ddt.sqlite'),
      DDT_DEBUG: '1', DDT_MODE: 'server', DDT_REWARD_POOL: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  proc.stdout.on('data', (d) => { logs += d.toString(); });
  proc.stderr.on('data', (d) => { logs += d.toString(); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 160; i += 1) {
    try { if ((await fetch(`${base}/healthz`)).ok) return { proc, base, logs: () => logs }; } catch {}
    await sleep(150);
  }
  throw new Error(`server did not start:\n${logs}`);
}

async function stopServer(handle) {
  if (!handle?.proc || handle.proc.exitCode !== null) return;
  const exited = new Promise((r) => handle.proc.once('exit', r));
  handle.proc.kill('SIGTERM');
  await Promise.race([exited, sleep(5000)]);
  if (handle.proc.exitCode === null) handle.proc.kill('SIGKILL');
}

async function waitRoom(page) {
  await page.waitForFunction(() => {
    const l = document.getElementById('ddtServerLayer');
    return l && !l.hidden && !!document.querySelector('[data-action="start-battle"]');
  }, { timeout: 60000 });
  await sleep(250);
}

async function waitBattle(page) {
  await page.waitForFunction(() => {
    const s = window.__GUNNY_TEST__?.snapshot?.();
    return s && ['player', 'enemy_move'].includes(s.phase) && s.actors?.length >= 2;
  }, { timeout: 60000 });
  await sleep(250);
}

async function main() {
  assert.ok(fs.existsSync(CHROME), `未找到 Chrome：${CHROME}`);
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ddt-skins-node-'));
  const server = await startNode(port, dataDir);
  let browser;
  try {
    browser = await puppeteer.launch({
      executablePath: CHROME, headless: 'new',
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
    });
    const page = await browser.newPage();
    // 手机横屏视口
    await page.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: true });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${server.base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitRoom(page);

    for (const skin of ['22', '33']) {
      // 点房间皮肤按钮（真实入口）
      await page.click(`#ddtSkinPicker [data-skin="${skin}"]`);
      await sleep(150);
      const figure = await page.$eval('#ddtSkinFigure', (el) => el.getAttribute('src'));
      assert.ok(figure.includes(`room-character-${skin}.png`),
        `${skin}: 房主位应立即显示所选角色，实际 ${figure}`);
      const active = await page.$eval(`#ddtSkinPicker [data-skin="${skin}"]`, (el) => el.classList.contains('is-active'));
      assert.ok(active, `${skin}: 选中态未生效`);
      await page.screenshot({ path: path.join(SHOTS, `room-${skin}.png`) });

      await page.click('[data-action="start-battle"]');
      await waitBattle(page);
      await page.screenshot({ path: path.join(SHOTS, `battle-${skin}.png`) });
      const sheet = await page.evaluate(() => {
        const canvas = document.getElementById('scene');
        return !!canvas && canvas.width > 0;
      });
      assert.ok(sheet, `${skin}: 战斗画布未就绪`);

      // 短蓄力起始帧：空格按下后立刻截图并记录帧号（28/29 为准备开头）
      await page.keyboard.down('Space');
      await page.waitForFunction(() => window.__GUNNY_TEST__?.snapshot?.().charging === true, { timeout: 2000 });
      const chargeFrame = await page.evaluate(() => window.__GUNNY_TEST__.snapshot().poses?.[0]?.frame);
      await page.screenshot({ path: path.join(SHOTS, `charge-start-${skin}.png`) });
      await page.keyboard.up('Space');
      console.log(`[skins-node] ${skin} 蓄力起始帧: ${chargeFrame}`);
      // 回房切下一位
      await page.evaluate(() => window.__GUNNY_HOOKS__?.releaseBattle?.());
      await page.goto(`${server.base}/?test=1&t=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await waitRoom(page);
    }
    assert.deepEqual(errors, [], `浏览器错误：${errors.join('; ')}`);
    console.log(`[skins-node] 通过：端口 ${port}，临时库 ${dataDir}，截图 ${SHOTS}`);
  } finally {
    if (browser) await browser.close();
    await stopServer(server);
  }
}

main().catch((e) => { console.error('[skins-node] 失败:', e.stack || e.message); process.exitCode = 1; });
