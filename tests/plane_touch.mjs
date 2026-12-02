/**
 * 手机横屏「飞机（飞行/传送弹 F 键）」触屏验收（触屏模拟，非真机）。
 * 原版 LocalPlayer.useFlyImp(): sendAirPlane() -> currentBomb=3, flyEnabled=false
 * （点一下选中传送弹，再瞄准发射，每回合一次）；图标用 10016/Pic=2 的道具栏图。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net'; import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSX = path.join(ROOT, 'node_modules', '.bin', 'tsx');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = path.join(ROOT, 'dist', 'screenshots'); fs.mkdirSync(OUT, { recursive: true });
const LABEL = process.argv[2] || 'run';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const probe = net.createServer(); await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const port = probe.address().port; await new Promise((r) => probe.close(r));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plane-touch-'));
const server = spawn(TSX, ['server-node/src/index.ts'], {
  cwd: ROOT,
  env: { ...process.env, DDT_HOST: '127.0.0.1', DDT_PORT: String(port), DDT_DATA_DIR: dataDir,
    DDT_DB_PATH: path.join(dataDir, 'ddt.sqlite'), DDT_DEBUG: '1', DDT_MODE: 'server', DDT_REWARD_POOL: 'test' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 160; i += 1) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* wait */ } await sleep(150); }

const results = []; const check = (n, ok, d) => { results.push({ n, ok: !!ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${d ? ` — ${d}` : ''}`); };
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, p))).digest('hex');

// 原版素材逐字节核对：
// - corei.swf game.crazyTank.view.Prop2Asset（10016/Pic=2）= 按钮图标
// - blastout3.swf DefineSprite_17 bullet3（Bomb.FLY_BOMB=3）= 飞行弹体
const ICON_HASH = 'f445b334fd430f148976e53572d707097986f1bf2bac516ee440cd3b19ae9c1d';
const BULLET_HASH = 'c45d0eeb4cd383c621893277ec82330da95b995f2368050e40f930c2fcd30509';
check('飞机按钮图标逐字节等于原版 Prop2Asset（10016/Pic=2）',
  sha('dist/assets/skill-10016.png') === ICON_HASH, sha('dist/assets/skill-10016.png'));
check('飞行弹体逐字节等于原版 bullet3 灰白纸飞机（Bomb.FLY_BOMB=3）',
  sha('dist/assets/projectile-carry.png') === BULLET_HASH, sha('dist/assets/projectile-carry.png'));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
let err = '';
try {
  const page = await browser.newPage();
  await page.setCacheEnabled(false);
  await page.setViewport({ width: 844, height: 390, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await page.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!document.getElementById('ddtServerLayer'), { timeout: 30000 });
  await page.click('[data-action="start-battle"]');
  await page.waitForFunction(() => window.__GUNNY_TEST__?.ready && window.__GUNNY_TEST__.combatState()?.phase === 'player', { timeout: 90000 });
  await page.click('#sound');
  await page.evaluate(() => window.__GUNNY_TEST__.audioReady());
  const starting = await page.evaluate(() => ({
    slots: [...document.querySelectorAll('.skill-button:not([hidden])')].map((button) => button.getAttribute('aria-keyshortcuts')),
    planeHidden: document.getElementById('carryButton').hidden,
  }));
  check('开局仅有 5～8 号技能，飞机需选牌获得',
    JSON.stringify(starting.slots) === '["5","6","7","8"]' && starting.planeHidden, JSON.stringify(starting));
  await page.evaluate(() => window.__GUNNY_TEST__.firePlayer(45, 2000));
  const firstCard = '#skillDraft:not([hidden]) .draft-card[data-draft-index="0"]';
  await page.waitForSelector(firstCard, { timeout: 45000 });
  await page.click(firstCard);
  await page.waitForFunction(() => {
    const plane = document.getElementById('carryButton');
    return !plane.hidden && !plane.disabled;
  });
  await sleep(1000);
  const st = () => page.evaluate(() => window.__GUNNY_TEST__.snapshot());
  const client = () => page.evaluate(() => ({
    armed: document.getElementById('carryButton')?.getAttribute('aria-pressed'),
    disabled: document.getElementById('carryButton')?.disabled,
  }));

  // 体力不足：飞行是每回合一次的道具，不按体力扣费；体力低不应误禁用飞行。
  await page.evaluate(() => window.__GUNNY_TEST__.setStamina(50));
  await sleep(200);
  const lowUi = await page.evaluate(() => ({ disabled: document.getElementById('carryButton')?.disabled }));
  check('体力不足不误禁用飞行（每回合一次，非体力道具）', lowUi.disabled === false, `disabled=${lowUi.disabled}`);
  await page.evaluate(() => window.__GUNNY_TEST__.setStamina(2000));

  // 记录 click detail：触屏 tap 合成的 click detail 可能被 detail===0 过滤
  await page.evaluate(() => { window.__CLICK_DETAIL__ = []; const b = document.getElementById('carryButton');
    b?.addEventListener('click', (e) => window.__CLICK_DETAIL__.push(e.detail)); });

  const b = await (await page.$('#carryButton')).boundingBox();
  const audioBeforeTap = await page.evaluate(() => window.__GUNNY_TEST__.audioDebug().events.length);
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  await sleep(500);
  const d1 = await page.evaluate(() => window.__CLICK_DETAIL__.slice());
  const tapAudio = await page.evaluate((n) => window.__GUNNY_TEST__.audioDebug().events.slice(n)
    .map((e) => ({ name: e.name, sample: e.sample })), audioBeforeTap);
  check('按键音效 008 + 道具生效音 039（WeaponPropBar / doUseItemAnimation）',
    tapAudio.some((e) => e.name === 'select' && e.sample === '008')
    && tapAudio.some((e) => e.name === 'carry' && e.sample === '039'),
    JSON.stringify(tapAudio));
  const armed1 = (await st()).carryArmed;
  const ui1 = await client();
  console.log('CLICK_DETAIL', JSON.stringify(d1), 'armed', armed1, 'ui', JSON.stringify(ui1));

  // 原版：点一次即选中传送弹。选中状态必须清楚可见（aria-pressed + is-armed）
  check('触屏点一次飞机即可选中（carryArmed=true）', armed1 === true, `armed=${armed1} detail=${JSON.stringify(d1)}`);
  check('选中状态清楚可见（aria-pressed=true + is-armed）',
    ui1.armed === 'true' && await page.evaluate(() => document.getElementById('carryButton').classList.contains('is-armed')),
    `aria-pressed=${ui1.armed}`);
  await page.screenshot({ path: path.join(OUT, `plane-${LABEL}-armed.png`) });

  // 再点一次：原版每回合一次、点中即锁定，不应静默自发取消（若实现为 toggle 会取消）
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  await sleep(400);
  const armed2 = (await st()).carryArmed;
  console.log('armed after 2nd tap', armed2);
  check('再次点击不取消选中（原版每回合一次、选中即锁定）', armed2 === true, `armed=${armed2}`);

  // 完成原版动作：选中后发射，弹种应为传送弹（carry），服务端确认
  await page.evaluate(() => window.__GUNNY_TEST__.setAngle(45));
  const fire = await (await page.$('#fire')).boundingBox();
  const audioBeforeFire = await page.evaluate(() => window.__GUNNY_TEST__.audioDebug().events.length);
  await page.touchscreen.touchStart(fire.x + fire.width / 2, fire.y + fire.height / 2);
  await sleep(700);
  await page.touchscreen.touchEnd();
  // 落点瞬间：原版 blastOutMovie3 光柱 + transmittedEffoct 人物传送同时出现。
  // 传送特效只有 0.6s，3.7s 后采样必然已消失，这里先高频捕捉并截图。
  let artAtImpact = null;
  try {
    await page.waitForFunction(() => {
      const a = window.__GUNNY_TEST__.flyArt();
      return a.blastEffects > 0 && a.teleportEffects > 0;
    }, { timeout: 8000, polling: 40 });
    artAtImpact = await page.evaluate(() => window.__GUNNY_TEST__.flyArt());
    await page.screenshot({ path: path.join(OUT, `plane-${LABEL}-impact.png`) });
  } catch { /* 落点未命中或时序差异，下面用资源加载断言兜底 */ }
  check('落点瞬间同时播放光柱与人物传送特效', !!artAtImpact, JSON.stringify(artAtImpact));
  await sleep(3700);
  const fireAudio = await page.evaluate((n) => window.__GUNNY_TEST__.audioDebug().events.slice(n)
    .map((e) => ({ name: e.name, sample: e.sample })), audioBeforeFire);
  // SOURCE: useFlyImp() sets currentBomb = Bomb.FLY_BOMB = 3; ShootBombAction
  // uses BallList ID=3 (ShootSound=023 / BombSound=096). Item template 10016's
  // 114/102 are a different ball group and must NOT be used for the plane.
  check('飞行弹出手音 023（BallList ID=3 ShootSound）',
    fireAudio.some((e) => e.name === 'fire' && e.sample === '023'), JSON.stringify(fireAudio));
  check('飞行弹落点音 096（BallList ID=3 BombSound）',
    fireAudio.some((e) => e.name === 'explosion' && e.sample === '096'), JSON.stringify(fireAudio));
  check('飞行弹不再误用 114/102',
    !fireAudio.some((e) => e.sample === '114' || e.sample === '102'), JSON.stringify(fireAudio));
  // SOURCE: 三份原版美术必须真的加载并参与渲染（不是只改了音效）。
  // - 落点：bullet3.swf blastOutMovie3（15 帧）
  // - 人物传送：game.swf asset.game.transmittedEffoct（14 帧）
  // - 出手：blastout3.swf shootMovie3（1 帧）
  const flyArt = await page.evaluate(() => window.__GUNNY_TEST__.flyArt());
  check('落点光柱 blastOutMovie3 15 帧已加载', flyArt.blast === 15, JSON.stringify(flyArt));
  check('人物传送 transmittedEffoct 14 帧已加载', flyArt.teleport === 14, JSON.stringify(flyArt));
  check('出手特效 shootMovie3 已加载', flyArt.shoot === 1, JSON.stringify(flyArt));
  const after = await st();
  console.log('shots', JSON.stringify(after.shots?.map((s) => ({ ball: s.ball, type: s.type, kind: s.kind }))), 'carryArmed after fire', after.carryArmed);
  check('发射后消耗飞行（每回合一次，carryArmed 复位）', after.carryArmed === false, `carryArmed=${after.carryArmed}`);
  await page.screenshot({ path: path.join(OUT, `plane-${LABEL}-fired.png`) });

  // 非本人回合：飞行格必须禁用且有明确文案（原版 flyEnabled 在对手回合为 false）
  await sleep(1800);
  const enemyPhase = await page.evaluate(() => window.__GUNNY_TEST__.combatState()?.phase);
  const enemyUi = await page.evaluate(() => ({ disabled: document.getElementById('carryButton')?.disabled,
    title: document.getElementById('carryButton')?.title }));
  if (enemyPhase !== 'player') {
    check('非本人回合飞行格禁用且有明确反馈', enemyUi.disabled === true,
      `phase=${enemyPhase} disabled=${enemyUi.disabled} title="${enemyUi.title}"`);
  }

  check('全程无页面错误', errors.length === 0, errors.join(' | ') || 'none');
} catch (e) { err = String(e && e.stack || e); console.log('ERROR', err); check('脚本执行完成', false, err); }
finally { await browser.close(); server.kill('SIGTERM'); }

const pass = results.filter((r) => r.ok).length;
console.log(`\nRESULT ${pass}/${results.length} PASS`);
fs.writeFileSync(path.join(OUT, `plane-${LABEL}.json`), JSON.stringify({ label: LABEL, results, error: err }, null, 2));
process.exit(results.every((r) => r.ok) ? 0 : 1);
