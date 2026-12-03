import { RenderQuality } from './render-quality.js?v=1';
import { CONTROLS, PHYSICS, COMBAT, WORLD, SOURCE_COMMIT, SOURCE_REPO, AI, BATTLE, TERRAIN, VIEW, BUILD_VERSION } from './config.js?v=76';
import { RemoteMatch } from './net-client.js?v=80';
import { Camera, projectPoint } from './camera.js?v=72';
import { InputController } from './input.js?v=76';
import { solvePerfect } from './ai.js?v=76';
import { aimDialRotation, aimFacing, muzzlePoint, segmentTerrainHit } from './physics.js?v=72';
import { simulateShot as engineSimulateShot, muzzlePoint as engineMuzzlePoint } from './engine/physics.js?v=76';
import { getMap, resolveMapId } from './maps.js?v=53';
import { loadSave, claimReward, resetSave, formatAmount } from './save.js?v=53';
import { dataApi } from './data-api.js?v=53';
import { bgmFileFor, audioSceneDebug } from './audio-scenes.js?v=53';
import { DRAFT_SKILLS, ENEMY_NAME, PLAYER_NAME, SKILL_ORDER, SKILL_USES_PER_ROUND, STARTING_SKILLS, WEAPON_ORDER, WEAPON_DEFS } from './engine/constants.js?v=69';
import { setupDeveloperMode } from './developer-mode.js?v=63';
import { enableBonusDraw } from './bonus-cards.js?v=65';
import { firstPveStage, pveMapLabel } from './engine/pve.js?v=76';
import { skinAssets, normalizeSkinId } from './skins.js?v=4';

const $ = (id) => document.getElementById(id);
const els = {
  app: $('app'),
  canvas: $('scene'),
  topbar: $('topbar'),
  controls: $('controls'),
  hp0: $('hp0'), hp1: $('hp1'), hpBar0: $('hpBar0'), hpBar1: $('hpBar1'),
  playerCard: document.querySelector('.player-card'), enemyCard: document.querySelector('.enemy-card'),
  playerPortrait: $('playerPortrait'), enemyPortrait: $('enemyPortrait'),
  enemyName: $('enemyName'), enemyRole: $('enemyRole'),
  round: $('round'), turn: $('turn'), countdown: $('countdown'),
  buildVersion: $('buildVersion'),
  windArrow: $('windArrow'), windValue: $('windValue'), windDir: $('windDir'), previousWind: $('previousWind'), windBars: $('windBars'),
  minimap: $('minimap'), minimapWrap: $('minimapWrap'), minimapDistance: $('minimapDistance'),
  recenter: $('recenter'), elevationNote: $('elevationNote'), lastShot: $('lastShot'),
  angle: $('angle'), angleNote: $('angleNote'), joystick: $('joystick'),
  forcePct: $('forcePct'), forceRaw: $('forceRaw'), chargeTrack: $('chargeTrack'),
  chargeFill: $('chargeFill'), chargeThumb: $('chargeThumb'), powerText: $('powerText'),
  aimStatus: $('aimStatus'), recommendMarker: $('recommendMarker'), lastPowerMarker: $('lastPowerMarker'),
  recommendBand: $('recommendBand'), recommendText: $('recommendText'), lastPowerText: $('lastPowerText'),
  fire: $('fire'), fireLabel: $('fireLabel'),
  statHp: $('statHp'), statStamina: $('statStamina'), statEnergy: $('statEnergy'), statWeapon: $('statWeapon'),
  heal: $('heal'), healCount: $('healCount'),
  weaponButton: $('weaponButton'), weaponPicker: $('weaponPicker'), weaponGrid: $('weaponGrid'),
  weaponConfirm: $('weaponConfirm'), weaponSource: $('weaponSource'),
  skillExtra2: $('skillExtra2'), skillScatter: $('skillScatter'), skillExtra1: $('skillExtra1'),
  skillBoost50: $('skillBoost50'), skillBoost40: $('skillBoost40'), skillBoost30: $('skillBoost30'),
  skillBoost20: $('skillBoost20'), skillBoost10: $('skillBoost10'),
  pow: $('pow'), powPct: $('powPct'),
  carryButton: $('carryButton'),
  skillDraft: $('skillDraft'), skillDraftChoices: $('skillDraftChoices'),
  skillDraftTimer: $('skillDraftTimer'),
  draftInventory: $('draftInventory'), draftInventoryItems: $('draftInventoryItems'),
  left: $('left'), right: $('right'), up: $('up'), down: $('down'),
  sound: $('sound'), timerToggle: $('timerToggle'), help: $('help'), fullscreen: $('fullscreen'), restart: $('restart'),
  pause: $('pause'), pauseMenu: $('pauseMenu'), pauseResume: $('pauseResume'), pauseQuit: $('pauseQuit'), pauseBody: $('pauseBody'),
  modal: $('modal'), modalTitle: $('modalTitle'), modalBody: $('modalBody'), modalAction: $('modalAction'), modalClose: $('modalClose'),
  toast: $('toast'), turnFlash: $('turnFlash'), battleOutcome: $('battleOutcome'),
  battleOutcomeLabel: $('battleOutcomeLabel'), loading: $('loading'), fatal: $('fatal'), fatalText: $('fatalText'),
  displayTip: $('displayTip'), displayTipTitle: $('displayTipTitle'), displayTipText: $('displayTipText'), displayTipClose: $('displayTipClose'),
  portraitHint: $('portraitHint'),
  rotateNotice: $('rotateNotice'), rotateFull: $('rotateFull'), rotateDismiss: $('rotateDismiss'),
};

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const params = new URLSearchParams(location.search);
const currentMapId = resolveMapId(params.get('map'));
const currentMap = getMap(currentMapId);
const isTest = params.get('test') === '1';
const isCheat = params.get('cheat') === '1';
const isIPhone = /iPhone|iPod/.test(navigator.userAgent);
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = window.navigator.standalone === true
  || window.matchMedia?.('(display-mode: standalone)').matches;
// Fixed slots in reading order. Spending a skill never reorders this table;
// slots 1–3 are source attack items and 4–8 are stackable damage boosts.
const SKILL_SLOTS = SKILL_ORDER;
const SKILL_BUTTONS = [...document.querySelectorAll('.skill-button')];
const DRAFT_DIGITS = Array.from({ length: 10 }, (_, digit) => `assets/ui/num-${digit}.png`);
// game.swf layers from TurnAsset (751), winAsset (793) and lostAsset (778).
const BATTLE_CUE_ART = {
  turn: 'assets/ui/battle-turn.webp',
  win: 'assets/ui/battle-win.webp',
  lose: 'assets/ui/battle-lose.webp',
};
let turnCueBlob = null;
let turnCueRequest = null;
const TURN_FLASH_MS = Math.round(43 * 1000 / 24);
const WIND_BARS = [...(els.windBars?.children || [])];

let terrain = null;
let renderer = null;
let camera = null;
let game = null;
let input = null;
let minimapBase = null;
let battleMedia = null;    // 冻结配装，跨关沿用，回房即释放。
let battleLoad = null;     // 当前关卡的请求与安装权限。
/** 当前副本上下文：普通对战为 null。 */
let pveContext = null;
// Small-map backing store. The world is projected with ONE uniform scale
// (canvas height / world height), so the viewport frame aspect always equals
// the main canvas viewport aspect. Horizontal letterboxing is filled with the
// panel colour instead of stretching the map.
const MINIMAP_WIDTH = 280;
const MINIMAP_HEIGHT = 128;
// At high zoom the frame could shrink to a sliver; inflate both dimensions
// together so it stays visible without breaking the aspect ratio.
const MINIMAP_MIN_FRAME = 12;
let layout = { width: 1, height: 1, topInset: 0, bottomInset: 0, dpr: 1 };
let view = null;
let cameraMode = null;
let lastFrame = performance.now();
// 力度轨道像素宽度：只在布局变化时测量，蓄力帧里只做乘法。
let chargeTrackWidth = 0;
let minimapAccum = 0;
let paused = true;
let lastPausedDraw = 0;

/**
 * 「场景暂停」：任一全屏面板打开时冻结战场（倒计时、机器人、飞行中的炮弹
 * 都停在原地，继续后从停下的位置接着走）。暂停菜单只是其中一页，
 * 和说明/结算/选武器共用同一条冻结路径，不再各写一份判断。
 */
function scenePaused() {
  if (!els.modal.hidden || !els.rotateNotice.hidden || !els.weaponPicker.hidden) return true;
  return !!els.pauseMenu && !els.pauseMenu.hidden;
}
let modalMode = 'help';
let toastTimer = 0;
let displayTipTimer = 0;
let flashTimer = 0;
let countdownIntroTimer = 0;
let resultCardTimer = 0;
// Snapshots replace actor objects, so keep their visual ages across network updates.
const deathClocks = new Map();
// GameOverAction uses 3000 ms by default (75 logical ticks at 40 ms).
const OUTCOME_HOLD_SECONDS = 3;
let outcomeAge = 0;
let pendingResult = null;
let lastTurnKey = '';
// ArrowView.as: arrowClone_mc keeps the previous shot's angle line.
let lastDialRotation = null;
let portraitDismissed = false;
let booted = false;
/** 是否已进入战斗（enterBattle 完成）。选图/房间阶段为 false，frame 不跑战斗循环。 */
let battleActive = false;
/** 当前进入战斗使用的地图 id（区别于 URL 里 ?map= 的默认值）。 */
let battleMapId = null;
let minimapDrag = null;
let selectedWeaponId = 'sbrick-1';
let activeSkinId = 'default';  // 本局冻结的玩家皮肤，房间切换不影响已开战角色
// One id per battle. The profile stores claimed ids, so a refresh or a
// re-opened result screen can never pay the same fight twice.
let matchId = newMatchId();
function newMatchId() {
  return `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

const uiCache = {
  phase: '', angle: null, dialRotation: null, dialRange: '', forcePct: null, fillPct: null, wind: null, hp: [null, null], distance: null,
  elevation: null, note: '', disabled: null, charging: null, round: null, turn: null,
  fireLabel: '', countdown: null, countdownSecond: null, draftSecond: null, lastPower: undefined, recommendKey: '',
  selectedSkill: undefined, skillUses: '', powSelected: null, powPct: null,
  stamina: null, energy: null, healLabel: null, healCount: null, manualPan: null,
  weapon: null, weaponLocked: null, aimStatus: '', aimBad: null,
};

const SOUND_MASTER_GAIN = 0.8;
const UI_SAMPLES = ['008', '039'];
const BATTLE_SAMPLES = [...UI_SAMPLES, '019', '020', '016', '038', '042', '040', '067', '014', '023', '096'];

class SoundEngine {
  constructor() {
    this.enabled = false;
    this.userMuted = true;
    this.ctx = null;
    this.chargeLoop = null;
    this.chargeSamplePending = null;
    this.draftCountdownVoice = null;
    this.master = null;
    this.analyser = null;
    this.events = [];
    this.peak = 0;
    this.buffers = new Map();
    this.sampleJobs = new Map();
    this.sampleIds = UI_SAMPLES;
    this.sampleScene = 'room';
    this.sampleEpoch = 0;
    this.noiseBuffers = new Map();
    // 一次性音效的并发上限：每次 play 都会建一个 BufferSource + Gain，连点
    // 或连续命中时节点会无限增长（声音叠成一片、主线程也要多建节点）。超过
    // 上限就不再新建，另外同名音效在 55ms 内重复触发只保留第一次。
    this.maxVoices = 6;
    this.voices = new Set();
    this._lastVoiceAt = new Map();
    this.voiceDedupMs = 55;
    this.sampleLoading = null;
    this.sampleError = '';
    // BGM: 原版按场景切换。房间 065 / 大厅 062 / 战斗按 LoadMapsItems.xml
    // 的 BackMusic（不是地图编号本身）。证据与映射见 audio-scenes.js 与
    // docs/AUDIO_EVIDENCE.md。长曲使用媒体流，声音经过同一个音量节点。
    this.scene = 'room';
    this.sceneMapId = currentMapId;
    this.bgmUrl = bgmFileFor('room');
    this.bgmTrack = null;
    this.closeFadingTrack = null;
    this.bgmVolume = 0.22;
    this.bgmWanted = false;
    this.bgmPaused = false;
    // Original IDs extracted from flash/audio.swf; see docs/AUDIO_MAPPING.md.
    // Fire/explosion are per weapon: BallList.xml ShootSound/BombSound of the
    // Common ball referenced by BombConfig.xml.
    // 008 = every battle UI click. SOURCE: RightPropBar.as:252
    //   `SoundManager.instance.play("008")` inside __itemClicked(), before
    //   useProp(); also PropShortCutView.as:90/97 (keys 1-8), WeaponPropBar.as:61,
    //   SoulPropBar.as:142, CustomPropBar.as:99. Skill cards AND POW selection
    //   therefore share this one ID — there is no separate "POW select" sound.
    // 039 = GamePlayer.__usingItem / __usingSpecialKill 后进入
    //   doUseItemAnimation()：普通道具与特殊技能生效都在选中成功时播放。
    //   MapView.spellKill() 的 097 是另一条技能动画，不能拿它替代 039。
    this.sampleMap = {
      select: '008',
      'skill-select': '008',
      'pow-select': '008',
      'skill-use': '039',
      // 019 = 蓄力松手确认（EnergyView.as:223 play("019")）；020 是蓄力中的
      // 循环音（:190-191），由 startChargeLoop 用 BufferSource 循环播放。
      'charge-release': '019',
      heal: '039',
      pow: '039',
      carry: '039',
      death: '042',
      'turn-self': '016',
      'turn-enemy': '038',
      'battle-over': '040',
      win: '063',
      lose: '064',
      // 048 = LuckyCard.play() 翻牌；067 / 014 = CardCountDown 倒计时。
      // 048 之前只有 sampleFiles 条目、没有 sampleMap，play('048') 实际静音。
      '048': '048',
      '067': '067',
      '014': '014',
    };
    this.fireSamples = {
      'stelevision-1': '110', 'stelevision-2': '110', 'stelevision-3': '110', 'stelevision-4': '110',
      'sbrick-1': '116', 'sbrick-2': '116', 'sbrick-3': '116', 'sbrick-4': '116',
    };
    this.specialFireSamples = {
      'stelevision-1': '109', 'stelevision-2': '109', 'stelevision-3': '109', 'stelevision-4': '109',
      'sbrick-1': '113', 'sbrick-2': '113', 'sbrick-3': '113', 'sbrick-4': '113',
    };
    this.boomSamples = {
      'stelevision-1': '100', 'stelevision-2': '100', 'stelevision-3': '100', 'stelevision-4': '100',
      'sbrick-1': '107', 'sbrick-2': '107', 'sbrick-3': '107', 'sbrick-4': '107',
    };
    this.specialBoomSamples = {
      'stelevision-1': '099', 'stelevision-2': '099', 'stelevision-3': '099', 'stelevision-4': '099',
      'sbrick-1': '105', 'sbrick-2': '105', 'sbrick-3': '105', 'sbrick-4': '105',
    };
    this.sampleFiles = {
      '008': 'assets/audio/sound-008-ui.mp3',
      '016': 'assets/audio/sound-016-turn-self.mp3',
      '038': 'assets/audio/sound-038-turn-enemy.mp3',
      '039': 'assets/audio/sound-039-item.mp3',
      '040': 'assets/audio/sound-040-battle-over.wav',
      // SOURCE audio.swf Sound019/Sound020（FFDec 导出 Nellymoser FLV → MP3）。
      '019': 'assets/audio/sound-019-charge-release.mp3',
      '020': 'assets/audio/sound-020-charge-loop.mp3',
      '042': 'assets/audio/sound-042-death.mp3',
      '048': 'assets/audio/sound-048-card-flip.mp3',
      '014': 'assets/audio/sound-014-countdown.mp3',
      '067': 'assets/audio/sound-067-countdown.mp3',
      '063': 'assets/audio/sound-063-win.mp3',
      '064': 'assets/audio/sound-064-lose.mp3',
      '100': 'assets/audio/sound-100-boom-appliance.mp3',
      // SOURCE: 飞行弹实际是 Bomb.FLY_BOMB=3（LocalPlayer.useFlyImp 里
      // currentBomb=3），发射/落点音取 BallList ID=3 的 023 / 096；
      // 10016 只是道具模板 ID，其 114/102 属备用弹配置，不用于飞机。
      '023': 'assets/audio/sound-023-fire-cannon.mp3',
      '096': 'assets/audio/sound-096-boom-fly.mp3',
      '107': 'assets/audio/sound-107-boom-brick.mp3',
      '110': 'assets/audio/sound-110-fire-appliance.mp3',
      '116': 'assets/audio/sound-116-fire-brick.mp3',
      '099': 'assets/audio/sound-099-boom-special-appliance.mp3',
      '105': 'assets/audio/sound-105-boom-special-brick.mp3',
      '109': 'assets/audio/sound-109-fire-special-appliance.mp3',
      '113': 'assets/audio/sound-113-fire-special-brick.mp3',
    };
  }

  _ensureGraph() {
    if (!this.ctx) return false;
    if (!this.master) {
      this.master = this.ctx.createGain();
      this.master.gain.value = SOUND_MASTER_GAIN;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.master.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    }
    return true;
  }

  _audioContext() {
    if (this.ctx) return this.ctx;
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    return this.ctx;
  }

  /** Called from a real pointer/key event. */
  async unlock() {
    if (this.userMuted) return false;
    try {
      const ctx = this._audioContext();
      this._ensureGraph();
      if (ctx.state !== 'running') await ctx.resume();
      if (this.userMuted || ctx.state !== 'running') return false;
      if (!this.enabled) this.master.gain.value = SOUND_MASTER_GAIN;
      this.enabled = true;
      void this.loadSamples();
      void this.startBgm();
      return true;
    } catch {
      this.enabled = false;
      return false;
    }
  }

  _loadSample(id) {
    if (!this.enabled || this.userMuted || this.buffers.has(id) || !this.sampleFiles[id]) return Promise.resolve();
    const current = this.sampleJobs.get(id);
    if (current) return current.promise;
    const controller = new AbortController();
    const job = { controller };
    this.sampleJobs.set(id, job);
    job.promise = (async () => {
      try {
        const response = await fetch(this.sampleFiles[id], { cache: 'force-cache', signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.arrayBuffer();
        if (controller.signal.aborted) return;
        const buffer = await this.ctx.decodeAudioData(data);
        if (!controller.signal.aborted) this.buffers.set(id, buffer);
      } catch (error) {
        if (!controller.signal.aborted) this.sampleError = `${id}: ${error?.message || error}`;
      } finally {
        if (this.sampleJobs.get(id) === job) this.sampleJobs.delete(id);
      }
    })();
    return job.promise;
  }

  _keepSamples(ids) {
    this.sampleEpoch += 1;
    this.sampleLoading = null;
    for (const [id, job] of this.sampleJobs) {
      if (ids.includes(id)) continue;
      job.controller.abort();
      this.sampleJobs.delete(id);
    }
    for (const id of this.buffers.keys()) if (!ids.includes(id)) this.buffers.delete(id);
  }

  _sampleScope(scene, ids) {
    if (scene === this.sampleScene) return;
    this.sampleScene = scene;
    this.sampleIds = ids;
    this._keepSamples(ids);
    void this.loadSamples();
  }

  beginBattle(weapon) {
    const normalEnemy = 'sbrick-1';
    this._sampleScope(`battle:${weapon}`, [...new Set([
      ...BATTLE_SAMPLES, this.fireSamples[weapon], this.boomSamples[weapon],
      this.specialFireSamples[weapon], this.specialBoomSamples[weapon],
      this.fireSamples[normalEnemy], this.boomSamples[normalEnemy],
    ])]);
  }

  beginSettlement(win) {
    this._sampleScope(win ? 'win' : 'lose', [...UI_SAMPLES, '040', win ? '063' : '064', '067', '014', '048']);
  }

  leaveBattle() {
    this._sampleScope('room', UI_SAMPLES);
    this._stopVoices();
    this.noiseBuffers.clear();
  }

  loadSamples() {
    if (this.sampleLoading || !this.enabled || this.userMuted) return this.sampleLoading;
    const epoch = this.sampleEpoch;
    const ids = this.sampleIds;
    this.sampleLoading = (async () => {
      await Promise.all(ids.slice(0, 4).map((id) => this._loadSample(id)));
      for (const id of ids.slice(4)) {
        if (epoch !== this.sampleEpoch) break;
        await this._loadSample(id);
      }
      return this.buffers.size;
    })();
    return this.sampleLoading;
  }

  /** Start the current loop on demand. Streaming leaves long PCM out of the SFX cache. */
  async startBgm() {
    this.bgmWanted = true;
    if (!this.enabled || this.userMuted || this.ctx?.state !== 'running') return false;
    let track = this.bgmTrack;
    try {
      if (!track) {
        const media = new Audio();
        media.preload = 'none';
        media.loop = true;
        const source = this.ctx.createMediaElementSource(media);
        const gain = this.ctx.createGain();
        gain.gain.value = 0.0001;
        source.connect(gain).connect(this.master);
        track = this.bgmTrack = { media, source, gain, starting: null };
        media.src = this.bgmUrl;
      }
      if (track.media.paused) {
        track.starting ??= Promise.resolve(track.media.play()).finally(() => { track.starting = null; });
        await track.starting;
      }
      if (this.bgmTrack !== track) return false;
      this._fadeBgm(this.bgmPaused ? 0.0001 : (this.bgmDuck ?? this.bgmVolume));
      return true;
    } catch {
      if (this.bgmTrack === track && track?.media.error) this._stopBgmSource(0);
      return false;
    }
  }

  _stopBgmSource(seconds = 0.25) {
    this.closeFadingTrack?.();
    const track = this.bgmTrack;
    if (!track) return;
    this._fadeBgm(0.0001, seconds);
    this.bgmTrack = null;
    let timer = 0;
    const close = () => {
      window.clearTimeout(timer);
      this.closeFadingTrack = null;
      track.media.pause();
      track.media.removeAttribute('src');
      track.media.load();
      track.source.disconnect();
      track.gain.disconnect();
    };
    if (seconds === 0) close();
    else {
      this.closeFadingTrack = close;
      timer = window.setTimeout(close, seconds * 1000);
    }
  }

  /**
   * 场景切换：房间 065 / 大厅 062 / 战斗按地图 BackMusic。
   * 切换时淡出旧 loop 并释放 source/gain 节点，避免多局叠加与监听器增长。
   */
  async setScene(scene, mapId = null) {
    const url = bgmFileFor(scene, mapId ?? this.sceneMapId);
    this.scene = scene;
    if (mapId != null) this.sceneMapId = mapId;
    if (url === this.bgmUrl) return true;
    this.bgmUrl = url;
    if (!this.enabled || !this.ctx) return true; // 解锁后按当前 url 起播
    this._stopBgmSource(0.22);
    return this.startBgm();
  }

  /** 原版 BaseStoreView 进商店 pauseMusic() / 退出 resumeMusic()。 */
  pauseBgm() {
    this.bgmPaused = true;
    this._fadeBgm(0.0001, 0.25);
    return true;
  }

  resumeBgm() {
    this.bgmPaused = false;
    this._fadeBgm(this.bgmDuck ?? this.bgmVolume, 0.35);
    return true;
  }

  setBgmVolume(value) {
    const v = Math.min(1, Math.max(0, Number(value) || 0));
    this.bgmVolume = v;
    if (!this.bgmPaused) this._fadeBgm(this.bgmDuck ?? v, 0.2);
    return v;
  }

  /** Release the active and fading streams. */
  releaseBgm() {
    this.stopBgm();
  }

  /**
   * Loading-screen hand-off. The original has no dedicated "loading" SoundID
   * in audio.swf (SoundManager only maps 001-130 plus the 1001 BGM loop), and
   * no independent loading-music call was found in GameViewBase / MapView.
   * So the entry cue is the *same* current scene BGM ducked to 45% and lifted
   * back once the match starts — no extra clip is invented, nothing overlaps.
   */
  enterBattleLoading() {
    this.bgmDuck = this.bgmVolume * 0.45;
    if (!this.enabled || !this.ctx) return false;
    this.startBgm();
    return true;
  }

  exitBattleLoading() {
    this.bgmDuck = null;
    if (!this.bgmPaused) this._fadeBgm(this.bgmVolume, 0.5);
  }

  /** Smoothly ramp the BGM gain (avoids clicks on start/stop/mute). */
  _fadeBgm(target, seconds = 0.6) {
    if (!this.bgmTrack || !this.ctx) return;
    const now = this.ctx.currentTime;
    const g = this.bgmTrack.gain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(Math.max(0.0001, g.value), now);
    g.linearRampToValueAtTime(Math.max(0.0001, target), now + seconds);
  }

  /** Stop the BGM loop (used on mute). */
  stopBgm() {
    this.bgmWanted = false;
    this._stopBgmSource(0);
  }

  async ready() {
    if (!this.enabled) await this.unlock();
    return this.loadSamples() ?? 0;
  }

  async setEnabled(enabled) {
    this.userMuted = !enabled;
    if (!enabled) {
      this.enabled = false;
      if (this.master) this.master.gain.value = 0;
      this.stopBgm();
      this.stopChargeLoop();
      this.stopDraftCountdown();
      this._stopVoices();
      this._keepSamples([]);
      this.noiseBuffers.clear();
      return false;
    }
    return this.unlock();
  }

  tone(frequency, duration, type = 'sine', volume = 0.045, endFrequency = null, delay = 0) {
    if (!this.enabled || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, now);
    if (endFrequency) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFrequency), now + duration);
    gain.gain.setValueAtTime(Math.max(0.0001, volume), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain).connect(this.master);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  noise(duration = 0.25, volume = 0.06, cutoff = 900, delay = 0) {
    if (!this.enabled || !this.ctx || !this.master) return;
    let buffer = this.noiseBuffers.get(duration);
    if (!buffer) {
      const count = Math.max(1, Math.floor(this.ctx.sampleRate * duration));
      buffer = this.ctx.createBuffer(1, count, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < count; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / count);
      this.noiseBuffers.set(duration, buffer);
    }
    const source = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    const now = this.ctx.currentTime + delay;
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    source.buffer = buffer;
    source.connect(filter).connect(gain).connect(this.master);
    source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
    source.start(now);
  }

  _stopVoices() {
    for (const source of this.voices) {
      try { source.stop(); } catch { /* already stopped */ }
    }
    this._lastVoiceAt.clear();
  }

  _playBuffer(buffer, name) {
    if (!buffer || !this.ctx || !this.master) return null;
    // 并发与去重：短时间重复的同名音效直接丢弃，节点数封顶。
    const now = this.ctx.currentTime * 1000;
    const last = this._lastVoiceAt.get(name) || -Infinity;
    if (now - last < this.voiceDedupMs) return null;
    if (this.voices.size >= this.maxVoices) return null;
    this._lastVoiceAt.set(name, now);
    const source = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    const volumes = {
      fire: 0.95, explosion: 1, heal: 0.7, pow: 0.8, carry: 0.8, death: 0.9,
      select: 0.55, 'skill-select': 0.55, 'pow-select': 0.55,
      'turn-self': 0.62, 'turn-enemy': 0.5, win: 0.7, lose: 0.7,
      '048': 0.75, '067': 0.6, '014': 0.55, 'charge-release': 0.6,
    };
    source.buffer = buffer;
    gain.gain.value = volumes[name] ?? 0.8;
    source.connect(gain).connect(this.master);
    // onended 释放计数并断开节点，避免短音效累积成几百个悬挂节点。
    this.voices.add(source);
    source.onended = () => {
      if (this.draftCountdownVoice === source) this.draftCountdownVoice = null;
      this.voices.delete(source);
      try { source.disconnect(); } catch { /* no-op */ }
      try { gain.disconnect(); } catch { /* no-op */ }
    };
    source.start();
    return source;
  }

  _playSynth(name) {
    if (name === 'fire') {
      this.tone(210, 0.2, 'sawtooth', 0.07, 54);
      this.noise(0.16, 0.05, 1800);
    } else if (name === 'explosion') {
      this.noise(0.68, 0.22, 620);
      this.tone(78, 0.55, 'sine', 0.18, 28);
      this.tone(52, 0.42, 'triangle', 0.12, 24, 0.03);
    } else if (name === 'pow') {
      this.tone(180, 0.45, 'sawtooth', 0.075, 760);
      this.tone(360, 0.38, 'triangle', 0.055, 980, 0.08);
      this.tone(720, 0.32, 'sine', 0.04, 1300, 0.13);
      this.noise(0.34, 0.05, 2400, 0.05);
    } else if (name === 'death') {
      this.tone(330, 0.42, 'triangle', 0.06, 90);
      this.noise(0.28, 0.05, 1400);
    } else if (name === 'out') {
      this.tone(180, 0.2, 'triangle', 0.03, 90);
    } else if (name === 'turn') {
      this.tone(520, 0.08, 'sine', 0.035);
      this.tone(720, 0.1, 'sine', 0.028, null, 0.07);
    } else if (name === 'heal') {
      this.tone(440, 0.16, 'sine', 0.04, 660);
      this.tone(660, 0.18, 'sine', 0.03, 880, 0.09);
    } else if (name === 'land') {
      this.noise(0.16, 0.045, 360);
      this.tone(110, 0.12, 'sine', 0.035, 60);
    }
    // No synth branch for UI clicks / hits: the original soundtrack has no
    // such sounds, and inventing them is what made the browser build sound off.
  }

  _measure(name, sampleId = null) {
    const event = { name, sample: sampleId, at: performance.now(), peak: 0 };
    this.events.push(event);
    if (this.events.length > 200) this.events.splice(0, this.events.length - 200);
    if (!this.analyser) return;
    const samples = new Float32Array(this.analyser.fftSize);
    const started = performance.now();
    const read = () => {
      if (!this.analyser) return;
      this.analyser.getFloatTimeDomainData(samples);
      let peak = 0;
      for (let i = 0; i < samples.length; i += 1) peak = Math.max(peak, Math.abs(samples[i]));
      event.peak = Math.max(event.peak, peak);
      this.peak = Math.max(this.peak, peak);
      if (performance.now() - started < 260) window.setTimeout(read, 16);
    };
    window.setTimeout(read, 0);
  }

  play(name, weapon = null, retried = false, pow = false, carry = false, cure = false) {
    if (!this.enabled) return;
    // Removed: the invented browser "hit" chime. The original has no hit
    // SoundID; explosion audio is the hit feedback.
    if (name === 'hit') return;
    let id = this.sampleMap[name];
    if (name === 'fire') {
      // SOURCE: ShootBombAction.executeImp() 用 BallManager.findBall(currentBomb)，
      // useFlyImp() 把 currentBomb 设为 Bomb.FLY_BOMB=3 → BallList ID=3 ShootSound="023"。
      // 飞行弹出手不能用当前武器的开火音，也不是模板 10016 的 114。
      id = carry || cure ? '023' : (pow ? this.specialFireSamples : this.fireSamples)[weapon] || id;
    } else if (name === 'explosion') {
      // SOURCE: SimpleBomb.bomb() 播 this._info.Template.BombSound →
      // BallList ID=3 BombSound="096"。传送本身无独立音效（BombAction.TRANSLATE
      // / GameLiving.__transmit 均无 SoundManager 调用），落点只有这一次爆炸音。
      id = carry ? '096' : (pow ? this.specialBoomSamples : this.boomSamples)[weapon] || id;
    }
    const buffer = id ? this.buffers.get(id) : null;
    // Every sound with a real SoundID must play that original sample. The old
    // code fell back to a synthesized chime while samples were still loading,
    // which is exactly the fake "not from the source" audio. Wait for the
    // (tiny) UI decode instead, then stay silent if it truly failed.
    if (id && !buffer && !retried) {
      const match = game;
      const epoch = this.sampleEpoch;
      const started = performance.now();
      void this._loadSample(id).then(() => {
        if (game === match && epoch === this.sampleEpoch && performance.now() - started < 350) {
          this.play(name, weapon, true, pow, carry, cure);
        }
      });
      return;
    }
    this._measure(name, buffer ? id : null);
    if (buffer) return this._playBuffer(buffer, name);
    if (id) return;
    this._playSynth(name);
  }

  playDraftCountdown(seconds) {
    this.stopDraftCountdown();
    // CardCountDown.as __updateView: 014 each second, restart 067 at 04 and below.
    const sample = seconds <= 4 ? '067' : '014';
    if (this.buffers.has(sample)) this.draftCountdownVoice = this.play(sample);
  }

  stopDraftCountdown() {
    const voice = this.draftCountdownVoice;
    if (!voice) return;
    this.draftCountdownVoice = null;
    try { voice.stop(); } catch { /* already stopped */ }
  }

  /**
   * 蓄力持续音。SOURCE EnergyView.as:190–191 calcForce() 蓄力中每帧
   * play("020")、:222–226 松手 stop("020") + play("019")。020 = audio.swf
   * Sound020（3.58 s），这里用循环 BufferSource 播它；019（0.65 s）在松手
   * 时经 play('charge-release') 播一次。素材缺失/晚到时静音，不用合成音
   * 冒充（与项目「有 SoundID 就只用原版采样」的规则一致）。
   */
  startChargeLoop() {
    if (!this.enabled) return;
    // 幂等：已标记就不重复登记，但尚未起播（音频未解锁/采样未解码）时
    // 允许每帧重试（syncUI 的 re-arm 会再调一次）。
    this.chargeLoopWanted = true;
    if (this.chargeLoop) return;
    const buffer = this.buffers.get('020');
    if (!buffer) {
      // 晚到的采样解码完成后，先确认这轮蓄力还在，再起播。
      if (!this.chargeSamplePending) {
        this.chargeSamplePending = this._loadSample('020').then(() => {
          this.chargeSamplePending = null;
          if (this.chargeLoopWanted && !this.chargeLoop) this._startChargeSource();
        });
      }
      return;
    }
    this._startChargeSource();
  }

  _startChargeSource() {
    if (!this.enabled || this.ctx?.state !== 'running' || !this.master) return;
    const buffer = this.buffers.get('020');
    if (!buffer) return;
    const now = this.ctx.currentTime;
    const source = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    source.buffer = buffer;
    source.loop = true;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.5, now + 0.05);
    source.connect(gain).connect(this.master);
    source.start(now);
    source.onended = () => {
      try { source.disconnect(); } catch { /* already gone */ }
      try { gain.disconnect(); } catch { /* already gone */ }
    };
    this.chargeLoop = { source, gain };
    this._measure('charge-loop', '020');
  }

  /** 取消、失焦、切后台、回合结束、松手都走这里清理音源。 */
  stopChargeLoop() {
    this.chargeLoopWanted = false;
    const loop = this.chargeLoop;
    if (!loop) return;
    this.chargeLoop = null;
    const now = this.ctx ? this.ctx.currentTime : 0;
    loop.gain.gain.cancelScheduledValues(now);
    loop.gain.gain.setTargetAtTime(0.0001, now, 0.02);
    try { loop.source.stop(now + 0.1); } catch { /* already stopped */ }
  }

  debug() {
    return {
      enabled: this.enabled,
      chargeLoop: !!this.chargeLoop,
      userMuted: this.userMuted,
      state: this.ctx?.state ?? 'none',
      bgm: {
        wanted: this.bgmWanted, playing: this.bgmTrack?.media.paused === false,
        loaded: (this.bgmTrack?.media.readyState ?? 0) >= 2,
        volume: this.bgmVolume, url: this.bgmUrl, scene: this.scene,
        mapId: this.sceneMapId, paused: this.bgmPaused,
        cached: [],
      },
      sceneMap: audioSceneDebug(),
      samples: [...this.buffers.keys()],
      samplePcmBytes: [...this.buffers.values()].reduce((n, buffer) => n + buffer.length * buffer.numberOfChannels * 4, 0),
      synthBuffers: this.noiseBuffers.size,
      pendingSamples: this.sampleJobs.size,
      activeVoices: this.voices.size,
      sampleError: this.sampleError,
      events: this.events.map((event) => ({ ...event })),
      peak: this.peak,
    };
  }

  resetMeter() {
    this.events.length = 0;
    this.peak = 0;
  }
}

const sound = new SoundEngine();

function setViewportVariables() {
  const vv = window.visualViewport;
  const width = Math.max(1, vv?.width || window.innerWidth);
  const height = Math.max(1, vv?.height || window.innerHeight);
  const top = vv?.offsetTop || 0;
  const left = vv?.offsetLeft || 0;
  document.documentElement.style.setProperty('--app-width', `${width}px`);
  document.documentElement.style.setProperty('--app-height', `${height}px`);
  document.documentElement.style.setProperty('--vv-offset-top', `${top}px`);
  document.documentElement.style.setProperty('--vv-offset-left', `${left}px`);
  els.app.style.width = `${width}px`;
  els.app.style.height = `${height}px`;
  els.app.classList.toggle('app-compact', width <= 700);
  els.app.classList.toggle('app-tiny', width <= 560);
  els.app.classList.toggle('app-mini', width <= 435);
}

const renderQuality = new RenderQuality();

function measureLayout() {
  if (!booted) return;
  const appRect = els.app.getBoundingClientRect();
  const width = Math.max(1, appRect.width);
  const height = Math.max(1, appRect.height);
  // Bound both DPR and total pixels, then adapt to sustained frame pressure.
  const dpr = renderQuality.dpr(width, height, window.devicePixelRatio, game?.lowPower);
  layout = { width, height, dpr, topInset: 0, bottomInset: 0 };
  renderer?.resize(width, height, dpr);
  const trackWidth = els.chargeTrack?.clientWidth || 0;
  if (trackWidth !== chargeTrackWidth) {
    chargeTrackWidth = trackWidth;
    uiCache.fillPct = null;
  }
  // The viewport frame is derived from the live view on every draw, but redraw
  // once here so it is correct on the very next paint after a resize.
  drawMinimap();
  lastFrame = performance.now();
}

let layoutRaf = 0;
function scheduleLayout() {
  cancelAnimationFrame(layoutRaf);
  layoutRaf = requestAnimationFrame(() => {
    setViewportVariables();
    measureLayout();
  });
}

function applyPlayerControls(dt) {
  if (!game || paused) return;
  if (game.phase !== 'player' || game.charging) {
    // 蓄力/非玩家阶段不允许调角：清掉排队档数，否则松手后会补跳。
    input?.clearAngleTaps?.();
    if (game.phase !== 'player') game.player.walkDirection = 0;
    return;
  }
  const direction = input?.getMoveDirection() || 0;
  if (direction) game.movePlayer(direction, dt);
  else game.stopMoving();
  // 连点档数先按帧预算消化（每帧最多 2 档）。主线程卡住时浏览器会把点击
  // 排进事件队列，一次性回调就会「补跳」好几度；这里摊到多帧，次数不丢。
  const taps = input?.consumeAngleTaps?.(CONTROLS.angleTapMaxPerFrame) || 0;
  if (taps) game.setAngle(taps * CONTROLS.angleTapStep);
  const aim = input?.getAimDirection(CONTROLS.angleHoldDelayMs) || 0;
  // Taps and held input share one budget, including slow mobile frames.
  const aimBudget = Math.max(0, (CONTROLS.angleTapMaxPerFrame - Math.abs(taps)) * CONTROLS.angleTapStep);
  if (aim) game.setAngle(aim * Math.min(aimBudget, CONTROLS.angleSpeed * dt));
}

// 落点镜头的 volley 级状态。原版 PhysicalObjFocusAnimation.canReplace() 规定
// 旧弹不能把焦点从新弹抢回来；网页版用 volleyId 区分一轮连发，用 slot 区分
// 同一轮里的每一发，避免镜头在射手/弹体/落点之间来回跳。
let cameraLastVolley = null;
let cameraImpactVolley = null;
let cameraFollowSlot = null;
let cameraImpactKey = null;

function shotInsideView(shot) {
  if (!view || !shot) return false;
  // 边缘留 120 世界像素余量：弹体刚从炮口出来、或即将飞出画面时都不算越界，
  // 免得镜头在视野边缘反复切换模式。
  const pad = 120;
  return shot.x >= view.worldLeft - pad && shot.x <= view.worldLeft + view.viewW + pad
    && shot.y >= view.worldTop - pad && shot.y <= view.worldTop + view.viewH + pad;
}

function effectiveCameraMode() {
  // Follow the shell while it flies; otherwise lock onto the actor whose turn
  // it is (game.turn is the authoritative index). The old 'both' midpoint
  // framing is gone because it never truly centred the shooter.
  if (!game) return 'player';
  // 连发中间不经过 resolve，直接由一发命中切到下一发飞行，因此落点归属
  // 靠坐标变化识别：新落点出现时记到当前 volley 名下。
  const impact = game.lastImpact;
  if (impact) {
    const key = `${Math.round(impact.x)},${Math.round(impact.y)}`;
    if (key !== cameraImpactKey) {
      cameraImpactKey = key;
      cameraImpactVolley = cameraLastVolley;
    }
  }
  if (game.phase === 'player') {
    cameraLastVolley = null;
    cameraImpactVolley = null;
    cameraFollowSlot = null;
    cameraImpactKey = null;
    return 'player';
  }
  if (game.phase === 'flight' && game.shot) {
    const volley = game.shot.volleyId ?? '';
    const slot = `${volley}:${game.shot.slot ?? ''}`;
    if (volley !== cameraLastVolley) {
      cameraLastVolley = volley;
      cameraImpactVolley = null;
      cameraFollowSlot = null;
    }
    // 同点连发：上一发落点属于本轮时，后续各发继续留在落点看完爆炸和挖坑。
    // 连发的出手动作不必把镜头拉回射手——两种位置通常同处一个视野，
    // 拉回去反而造成来回跳。弹体飞出画面才锁到 shot 跟它，本发不再改回。
    if (cameraImpactVolley === volley && game.lastImpact) {
      if (cameraFollowSlot === slot) return 'shot';
      if (shotInsideView(game.shot)) return 'impact';
      cameraFollowSlot = slot;
      return 'shot';
    }
    // The snapshot exposes the projectile only after the throw releases it.
    return 'shot';
  }
  if (game.phase === 'resolve' && game.lastImpact) {
    // SOURCE: SimpleBomb.moveTo 每帧重建 PhysicalObjFocusAnimation(_life=25)，
    // 命中后保持落点一段时间，让爆炸和坑洞播完再离开。
    cameraImpactVolley = cameraLastVolley;
    return 'impact';
  }
  // After the final impact nobody is "active" any more: frame both graves so
  // the death presentation stays on screen until the result leaves the gate.
  if (game.phase === 'over') return 'both';
  return 'player';
}

function trackDeathClocks(dt) {
  game.actors.forEach((actor, index) => {
    if (!actor) return;
    if (actor.alive === false) {
      const age = (deathClocks.get(index) ?? 0) + dt;
      deathClocks.set(index, age);
      actor.tombAge = age;
    } else if (deathClocks.has(index) || actor.tombAge) {
      deathClocks.delete(index);
      actor.tombAge = 0;
    }
  });
}

function clearBattleOutcome() {
  deathClocks.clear();
  outcomeAge = 0;
  pendingResult = null;
  hideBattleCue(els.battleOutcome);
  hideTurnFlash();
}

function preloadTurnCue() {
  if (turnCueBlob || turnCueRequest) return;
  turnCueRequest = fetch(BATTLE_CUE_ART.turn, { cache: 'force-cache' }).then(async (response) => {
    if (response.ok) turnCueBlob = await response.blob();
  }).catch(() => {}).finally(() => { turnCueRequest = null; });
}

function showBattleCue(el, name) {
  const url = BATTLE_CUE_ART[name];
  const blob = name === 'turn' ? turnCueBlob : null;
  // A fresh object URL restarts the cached turn animation. Result art loads on demand.
  el.querySelector('img').src = blob ? URL.createObjectURL(blob) : url;
  el.hidden = false;
}

function hideBattleCue(el) {
  const image = el.querySelector('img');
  const url = image.getAttribute('src');
  if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
  image.removeAttribute('src');
  el.hidden = true;
}

function advanceBattleOutcome(dt) {
  if (game.phase !== 'over' || outcomeAge === null) return;
  // A reconnect can deliver the terminal snapshot without its one-off event.
  if (!pendingResult) {
    if (game.winner !== 0 && game.winner !== 1) return;
    pendingResult = { winner: game.winner, round: game.round, stats: { ...game.stats } };
  }
  if (els.battleOutcome.hidden) {
    const win = pendingResult.winner === 0;
    els.battleOutcomeLabel.textContent = win ? '胜利' : '失败';
    els.battleOutcome.classList.toggle('is-loss', !win);
    hideTurnFlash();
    showBattleCue(els.battleOutcome, win ? 'win' : 'lose');
    sound.beginSettlement(win);
    // GameOverAction.execute plays 040 with either battle result.
    sound.play('battle-over');
    return;
  }
  outcomeAge += dt;
  if (outcomeAge < OUTCOME_HOLD_SECONDS) return;
  const result = pendingResult;
  outcomeAge = null;
  pendingResult = null;
  hideBattleCue(els.battleOutcome);
  showResult(result);
}

// ---- 帧内分段计时（性能日志 / 验收工具共用） --------------------------------
// 只看 rAF 间隔无法判断「谁慢」：输入处理、游戏更新、渲染、DOM 同步在同一帧
// 里。这里按阶段打点，保留最近 240 帧，`?perf=1` 时每 2 秒打一行汇总，
// 测试脚本也可以直接读 window.__GUNNY_PERF__.snapshot()。
const PERF_RING = 240;
const perfStats = {
  enabled: params.get('perf') === '1',
  index: 0,
  count: 0,
  dt: new Float32Array(PERF_RING),
  update: new Float32Array(PERF_RING),
  render: new Float32Array(PERF_RING),
  ui: new Float32Array(PERF_RING),
  net: new Float32Array(PERF_RING),
  total: new Float32Array(PERF_RING),
  lastLogAt: 0,
  dropped: 0,
};

function perfPush(dt, net, update, render, ui, total) {
  const i = perfStats.index;
  perfStats.dt[i] = dt * 1000;
  perfStats.net[i] = net;
  perfStats.update[i] = update;
  perfStats.render[i] = render;
  perfStats.ui[i] = ui;
  perfStats.total[i] = total;
  perfStats.index = (i + 1) % PERF_RING;
  perfStats.count = Math.min(PERF_RING, perfStats.count + 1);
}

function perfQuantiles(array, count) {
  if (!count) return null;
  const values = Array.from(array.subarray(0, count)).sort((a, b) => a - b);
  const at = (q) => Math.round(values[Math.min(count - 1, Math.floor(count * q))] * 100) / 100;
  return { p50: at(0.5), p95: at(0.95), max: at(1) };
}

function perfSnapshot() {
  const n = perfStats.count;
  return {
    frames: n,
    quality: { scale: renderQuality.scale, dpr: layout.dpr },
    dt: perfQuantiles(perfStats.dt, n),
    net: perfQuantiles(perfStats.net, n),
    update: perfQuantiles(perfStats.update, n),
    render: perfQuantiles(perfStats.render, n),
    ui: perfQuantiles(perfStats.ui, n),
    total: perfQuantiles(perfStats.total, n),
    longFrames: (() => {
      let long = 0;
      for (let i = 0; i < n; i += 1) if (perfStats.dt[i] > 50) long += 1;
      return long;
    })(),
  };
}

function perfReset() {
  perfStats.index = 0;
  perfStats.count = 0;
}

function perfLog(now) {
  if (!perfStats.enabled) return;
  if (now - perfStats.lastLogAt < 2000) return;
  perfStats.lastLogAt = now;
  const s = perfSnapshot();
  if (!s.frames) return;
  console.log('[perf] frames=%d dt p95=%sms | net %sms update %sms render %sms ui %sms | frame %sms (p95) long=%d',
    s.frames, s.dt?.p95, s.net?.p50, s.update?.p50, s.render?.p50, s.ui?.p50, s.total?.p95, s.longFrames);
}

window.__GUNNY_PERF__ = { snapshot: perfSnapshot, reset: perfReset };

let battleFrame = 0;
function frame(now) {
  if (!booted) return;
  // dt 上限 50ms（≈3 个 60fps 帧）：卡顿或切后台回来时丢掉多余时间，宁可动画
  // 慢一点，也不能用巨大的 dt 一帧补完积压动作（那正是「恢复后一口气演完」）。
  const rawDt = Math.max(0, (now - lastFrame) / 1000);
  const dt = Math.min(0.05, rawDt);
  lastFrame = now;
  if (document.hidden) {
    renderQuality.reset();
    battleFrame = requestAnimationFrame(frame);
    return;
  }
  const tFrame = performance.now();
  paused = scenePaused();
  // Modals use backdrop-filter over the canvas. Redrawing the battlefield at
  // 60/120 Hz behind a static blur burns the main thread and makes the overlay
  // itself feel sticky, so keep the frozen scene but refresh it at ~10 Hz.
  if (paused && now - lastPausedDraw < 100) {
    battleFrame = requestAnimationFrame(frame);
    return;
  }
  if (paused) {
    lastPausedDraw = now;
    renderQuality.reset();
  } else if (renderQuality.sample(rawDt * 1000)) {
    measureLayout();
  }

  if (!paused) {
    applyPlayerControls(dt);
    game.update(dt);
    // 事件回调（PvE 转场/结束）可能在 update 内同步释放场景；本帧余下部分
    // 必须立即让出，不能继续拿已经置空的 game/renderer 画一帧。
    if (!game || !renderer) {
      battleFrame = requestAnimationFrame(frame);
      return;
    }
    trackDeathClocks(dt);
    advanceBattleOutcome(dt);
  }
  if (!game || !renderer) {
    battleFrame = requestAnimationFrame(frame);
    return;
  }
  const tUpdate = performance.now();

  const cameraShot = game.shot
    ? { ...game.shot, x: game.shot.renderX ?? game.shot.x, y: game.shot.renderY ?? game.shot.y }
    : null;
  cameraMode = effectiveCameraMode();
  view = camera.update({
    width: layout.width,
    height: layout.height,
    mode: cameraMode,
    shot: cameraShot,
    actors: game.actors,
    activeIndex: game.turn,
    focusPoint: game.lastImpact || null,
    dt,
    reducedMotion,
  });
  renderer.draw(game, view, reducedMotion);
  // The minimap redraws cached layers plus several shadowBlur strokes; at
  // 120 Hz that is wasted work on a tiny widget. Cap it at ~30 Hz while the
  // main canvas keeps the full refresh rate. While dragging, redraw only the
  // frame layer on every frame so the viewport tracks the finger exactly.
  if (minimapDrag) {
    minimapAccum = 0;
    drawMinimapFast();
  } else {
    minimapAccum += dt;
    if (minimapAccum >= 1 / 30) {
      minimapAccum = 0;
      drawMinimap();
    }
  }
  const tRender = performance.now();
  syncUI();
  const tUi = performance.now();
  // net = 本帧消费网络快照/事件的耗时（update 内部打点），其余按阶段分开记。
  const netMs = game.netMs || 0;
  perfPush(rawDt, netMs, Math.max(0, (tUpdate - tFrame) - netMs), tRender - tUpdate, tUi - tRender, tUi - tFrame);
  perfLog(now);
  battleFrame = requestAnimationFrame(frame);
}

function setText(el, text) {
  if (el && el.textContent !== String(text)) el.textContent = String(text);
}

function clampPercent(value) {
  return Math.max(0, Math.min(100, value));
}

/** HUD 角度读数：保留 0.1°（−22.5° 要能到达并显示），负号用 −。 */
function formatAngle(value) {
  const rounded = Math.round(value * 10) / 10;
  return String(rounded).replace('-', '−');
}

function setHpNumber(el, hp, maxHp, label) {
  if (!el) return;
  setText(el, Math.round(hp));
  el.setAttribute('aria-label', `${label} ${Math.round(hp)} / ${maxHp}`);
}

function phaseLabel() {
  if (!game) return '装载中';
  if (game.phase === 'player') return game.charging ? '蓄力锁定' : '你的回合';
  if (game.phase === 'heal') return '治疗中';
  if (game.phase === 'skill_pick') return '';
  if (game.phase === 'enemy_move') return '电脑移动中';
  if (game.phase === 'enemy_think') return '电脑测算中';
  if (game.phase === 'enemy_aim') return '电脑瞄准中';
  if (game.phase === 'flight') {
    if (!game.shot) return game.turn === 0 ? '准备出手' : `${game.enemy?.name || ENEMY_NAME}准备出手`;
    const total = game.shots?.length || 1;
    const alive = game.shots?.filter((shot) => shot.alive).length || 1;
    return total > 1 ? `弹道飞行 ${alive}/${total}` : (game.shot?.owner === 0 ? '弹道飞行中' : '炮弹来袭');
  }
  if (game.phase === 'resolve') return '落点结算';
  if (game.phase === 'over') return `${game.winner === 0 ? PLAYER_NAME : game.enemy?.name || ENEMY_NAME}胜利`;
  return '准备中';
}

function angleNoteText(elevation, direction) {
  const angle = Math.round(elevation * 10);
  if (angle === 900) return '垂直向上';
  const side = direction > 0 ? '右' : '左';
  if (angle === 0) return `朝${side}`;
  return angle < 0 ? `朝${side}下` : `朝${side}上`;
}

const skillButtonState = new WeakMap();
function updateSkillButtons(phase) {
  const buffs = Array.isArray(game.selectedBuffs) ? game.selectedBuffs : [];
  for (const button of SKILL_BUTTONS) {
    const id = button.dataset.skill;
    if (!id) continue;
    const unlocked = !!game.pve || STARTING_SKILLS.includes(id) || game.draftInventory[id] > 0;
    const owned = (game.skillUses?.[id] ?? 0) > 0;
    const staged = game.selectedSkill === id || buffs.includes(id);
    const highlighted = staged;
    // 点亮后持续拥有：技能槽不因回合或出手而禁用；未点亮时仍可点击。
    const disabled = phase !== 'player' || !game.player?.alive || !owned || game.ballSkill === 'cure';
    const cost = BATTLE.skillDefs[id]?.staminaCost || 0;
    const unaffordable = Number.isFinite(game.stamina) && game.stamina < cost;
    const key = `${unlocked}/${owned}/${highlighted}/${disabled}/${unaffordable}`;
    if (skillButtonState.get(button) === key) continue;
    skillButtonState.set(button, key);
    button.hidden = !unlocked;
    button.disabled = disabled;
    button.classList.toggle('is-selected', highlighted);
    button.classList.remove('is-played');
    button.setAttribute('aria-pressed', String(highlighted));
    const badge = button.querySelector('.skill-badge');
    badge.hidden = true;
    badge.textContent = '';
    const label = highlighted ? '已点亮 · 再点取消' : '已拥有 · 点击点亮';
    // SOURCE: PropCell.info -> ToolPropInfo(showThew, valueType=Energy) ->
    // ToolPropTip.update() shows ItemTemplateInfo.Property4 on hover. The web
    // build has no hover on touch, so pin the real cost (the number the engine
    // actually deducts) on the cell and include it in the accessible label.
    const costEl = button.querySelector('.skill-cost');
    if (costEl) costEl.textContent = cost ? String(cost) : '';
    button.classList.toggle('is-unaffordable', unaffordable);
    button.title = cost
      ? `${skillName(id) || id} · 体力 ${cost} · ${label}`
      : `${skillName(id) || id} · ${label}`;
    button.setAttribute('aria-label', button.title);
  }
}

let powPulseAnimation = null;
let powPulseGlow = null;
function syncPowPulse(ready) {
  const button = els.pow;
  if (!button) return;
  if (!ready) {
    powPulseAnimation?.cancel();
    powPulseAnimation = null;
    powPulseGlow?.remove();
    powPulseGlow = null;
    button.style.removeProperty('animation');
    button.style.removeProperty('filter');
    return;
  }
  // Chrome Performance 同场景对照：滤镜/阴影动画会让手机 GPU 在 POW
  // 选中附近停顿约 300ms。保留金光脉冲，但静态阴影只绘制一次，动画仅
  // 改变独立光晕层的 opacity，由合成器插值，不再重绘按钮或做滤镜。
  button.style.animation = 'none';
  button.style.filter = 'none';
  if (powPulseAnimation || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const glow = document.createElement('span');
  glow.setAttribute('aria-hidden', 'true');
  Object.assign(glow.style, {
    position: 'absolute', inset: '-8px', borderRadius: '50%',
    boxShadow: '0 0 25px rgba(255, 214, 100, 0.82)',
    pointerEvents: 'none', opacity: '0.25',
  });
  button.append(glow);
  powPulseGlow = glow;
  powPulseAnimation = glow.animate([
    { opacity: 0.25, offset: 0 },
    { opacity: 0.9, offset: 0.5 },
    { opacity: 0.25, offset: 1 },
  ], { duration: 1800, iterations: Infinity, easing: 'ease-in-out' });
}

function updateDraftUI() {
  const draft = game.skillDraft;
  const justOpened = draft && els.skillDraft.hidden;
  els.skillDraft.hidden = !draft;
  if (draft) {
    const seconds = Math.ceil(draft.remaining);
    if (justOpened || uiCache.draftSecond !== seconds) {
      uiCache.draftSecond = seconds;
      const [tens, ones] = els.skillDraftTimer.children;
      tens.src = DRAFT_DIGITS[Math.floor(seconds / 10)];
      ones.src = DRAFT_DIGITS[seconds % 10];
      els.skillDraftTimer.setAttribute('aria-label', `剩余 ${seconds} 秒`);
      sound.playDraftCountdown(seconds);
    }
    if (justOpened) {
      els.skillDraftChoices.innerHTML = draft.choices.map((_, index) => `
        <div class="draft-slot">
          <button class="draft-card" type="button" data-draft-index="${index}">
            <img class="draft-icon" alt="" draggable="false">
            <strong></strong>
            <small class="draft-effect"></small>
            <small class="draft-cost" hidden></small>
          </button>
          <button class="draft-reroll" type="button" data-draft-index="${index}" data-draft-reroll>
            <span aria-hidden="true">↻</span>
          </button>
        </div>`).join('');
    }
    const used = draft.rerolled ?? [];
    const key = `${draft.index}|${draft.choices.join('|')}|${used.join('|')}|${game.draftSelecting}`;
    if (uiCache.draft !== key) {
      uiCache.draft = key;
      for (const [index, id] of draft.choices.entries()) {
        const def = DRAFT_SKILLS[id];
        const slot = els.skillDraftChoices.children[index];
        const card = slot.firstElementChild;
        const reroll = slot.lastElementChild;
        if (card.dataset.skillId !== id) {
          const hadCard = !!card.dataset.skillId;
          card.dataset.skillId = id;
          reroll.dataset.skillId = id;
          // PropCell.as resolves Template.Pic to Prop{Pic}Asset in corei.swf.
          card.querySelector('.draft-icon').src = `assets/skill-${def.templateId}.png?v=53`;
          setText(card.querySelector('strong'), def.label);
          setText(card.querySelector('.draft-effect'), def.description);
          const cost = card.querySelector('.draft-cost');
          cost.hidden = !def.staminaCost;
          setText(cost, `${def.staminaCost} 体力`);
          if (hadCard && !reducedMotion) {
            card.animate?.([{ opacity: .4, transform: 'scale(.97)' }, { opacity: 1, transform: 'none' }],
              { duration: 180, easing: 'ease-out' });
          }
        }
        card.disabled = game.draftSelecting;
        reroll.disabled = game.draftSelecting || !!used[index];
        reroll.title = used[index] ? `${def.label}，此卡位已刷新` : `刷新${def.label}，本轮一次`;
        reroll.setAttribute('aria-label', reroll.title);
      }
    }
    if (justOpened) {
      input?.cancelAll('skill-draft');
      els.skillDraftChoices.querySelector('.draft-card')?.focus({ preventScroll: true });
    }
  } else {
    uiCache.draft = '';
    if (uiCache.draftSecond !== null) {
      uiCache.draftSecond = null;
      sound.stopDraftCountdown();
    }
  }

  const items = Object.entries(game.draftInventory).filter(([id, count]) =>
    count > 0 && id !== 'carry' && !SKILL_SLOTS.includes(id) && Object.hasOwn(DRAFT_SKILLS, id));
  els.draftInventory.hidden = items.length === 0;
  const canUse = game.phase === 'player' && game.player?.alive;
  const key = `${canUse}|${items.map(([id, count]) => `${id}:${count}`).join('|')}`;
  if (uiCache.draftItems === key) return;
  uiCache.draftItems = key;
  els.draftInventoryItems.innerHTML = items.map(([id]) => {
    const def = DRAFT_SKILLS[id];
    return `<button type="button" data-draft-skill="${id}" title="${def.description}" ${canUse ? '' : 'disabled'}>
      ${def.label} · 已拥有 · ${def.staminaCost} 体力</button>`;
  }).join('');
}

function syncUI() {
  if (!game) return;
  const p = game.player;
  const e = game.enemy;
  const phase = game.phase;
  const wind = game.wind.value;
  const fillPct = game.force / PHYSICS.forceMax * 100;
  const pct = Math.round(fillPct);
  updateDraftUI();

  setText(els.enemyName, e.name);
  setText(els.enemyRole, game.pve ? e.subtitle || '副本' : '电脑');
  const icon = game.pve?.visual || (game.pve ? 'missing-pve' : 'duel');
  if (els.enemyPortrait.dataset.icon !== icon) {
    els.enemyPortrait.dataset.icon = icon;
    els.enemyPortrait.parentElement.style.display = icon === 'missing-pve' ? 'none' : '';
    if (icon !== 'missing-pve') {
      els.enemyPortrait.src = game.pve ? renderer.pveSprite(icon).toDataURL() : 'assets/ui/doubao-avatar.png';
    }
  }
  if (uiCache.hp[0] !== p.hp) {
    els.hpBar0.style.width = `${Math.max(0, p.hp / p.maxHp * 100)}%`;
    setHpNumber(els.hp0, p.hp, p.maxHp, p.name);
    els.playerCard.classList.toggle('is-defeated', !p.alive);
    if (uiCache.hp[0] != null) flashCard(els.playerCard);
    uiCache.hp[0] = p.hp;
  }
  if (uiCache.hp[1] !== e.hp) {
    els.hpBar1.style.width = `${Math.max(0, e.hp / e.maxHp * 100)}%`;
    setHpNumber(els.hp1, e.hp, e.maxHp, e.name);
    els.enemyCard.classList.toggle('is-defeated', !e.alive);
    if (uiCache.hp[1] != null) flashCard(els.enemyCard);
    uiCache.hp[1] = e.hp;
  }

  const facing = aimFacing(p, e);
  const rotation = aimDialRotation(game.angle, facing);
  if (uiCache.angle !== game.angle) {
    uiCache.angle = game.angle;
    setText(els.angle, formatAngle(game.angle));
  }
  if (uiCache.dialRotation !== rotation) {
    uiCache.dialRotation = rotation;
    els.joystick?.style.setProperty('--dial-rotation', `${rotation}deg`);
    els.joystick?.classList.toggle('is-coincident', lastDialRotation === rotation);
  }
  const dialRange = `${facing}|${game.angleMin}|${game.angleMax}`;
  if (uiCache.dialRange !== dialRange) {
    uiCache.dialRange = dialRange;
    // conic-gradient starts at the top, 90° before the pointer's base.
    const start = aimDialRotation(facing < 0 ? game.angleMin : game.angleMax, facing) + 90;
    els.joystick?.style.setProperty('--dial-from', `${start}deg`);
    els.joystick?.style.setProperty('--dial-span', `${game.angleMax - game.angleMin}deg`);
  }
  const note = angleNoteText(game.angle, facing);
  if (uiCache.note !== note) {
    uiCache.note = note;
    setText(els.angleNote, note);
  }

  if (uiCache.phase !== phase || uiCache.charging !== game.charging) {
    uiCache.phase = phase;
    uiCache.charging = game.charging;
    els.fire.classList.toggle('is-charging', game.charging);
    const disabledHold = phase !== 'player' || game.charging;
    for (const button of [els.left, els.right, els.up, els.down]) button.disabled = disabledHold;
    els.fire.disabled = phase !== 'player';
    els.turn.classList.toggle('enemy-turn', phase.startsWith('enemy') || (phase === 'flight' && game.shot?.owner === 1));
    els.fire.setAttribute('aria-label', phase === 'player' ? '按住蓄力，松手发射' : '等待轮到你行动');
  }

  const buttonFace = game.charging ? `${pct}%` : '发射';
  if (uiCache.fireLabel !== buttonFace) {
    uiCache.fireLabel = buttonFace;
    // textContent：蓄力时这里每帧都变，innerHTML 会触发一次 HTML 解析。
    els.fireLabel.textContent = buttonFace;
  }
  if (uiCache.round !== game.round) {
    uiCache.round = game.round;
    setText(els.round, `回合 ${String(game.round).padStart(2, '0')}`);
  }
  const turnText = phaseLabel();
  if (uiCache.turn !== turnText) {
    uiCache.turn = turnText;
    setText(els.turn, turnText);
    els.turn.parentElement.classList.toggle('is-drafting', phase === 'skill_pick');
  }
  if (uiCache.forcePct !== pct) {
    uiCache.forcePct = pct;
    setText(els.forcePct, pct);
    els.fire.style.setProperty('--charge', `${pct}%`);
    els.chargeTrack.setAttribute('aria-valuenow', String(pct));
  }
  // 填充与游标每帧按小数进度用 transform 驱动（不逐帧测量 DOM、不走布局）；
  // 轨道宽度只在布局变化时量一次（measureLayout）。
  if (uiCache.fillPct !== fillPct) {
    uiCache.fillPct = fillPct;
    els.chargeFill.style.transform = `scaleX(${fillPct / 100})`;
    els.chargeThumb.style.transform = `translate(${((fillPct / 100) * chargeTrackWidth).toFixed(1)}px, var(--charge-thumb-y, -50%))`;
  }
  const roundedForce = Math.round(game.force);
  setText(els.forceRaw, `力度 ${roundedForce} / ${PHYSICS.forceMax}`);

  // Recommendation exists only for the current aim state and only while both
  // movement and angle input are stationary (during charging the angle is
  // locked, so the cached value stays valid). On the static build the force
  // sweep runs in a Web Worker — requestRecommendation returns null while the
  // result is in flight instead of blocking this frame with a 100-trajectory
  // sweep. It is keyed on angle/wind/positions/terrain/skill/weapon, so a
  // result computed for a different angle is never displayed.
  const angleHeld = input?.getAimDirection?.() ?? 0;
  let recommendation = null;
  if (phase === 'player' && !p.walkDirection && !angleHeld) {
    recommendation = game.requestRecommendation();
  }

  const lastPct = game.lastPower != null ? Math.round(game.lastPower / PHYSICS.forceMax * 100) : null;
  const recPct = recommendation?.reachable ? recommendation.pct : null;
  const recRange = recommendation?.reachable ? recommendation.range : null;
  const effectHint = game.ballSkill === 'frost' ? '冻结' : e.frostTurns != null ? '解冻' : '';
  const digShots = recommendation?.shotsToHit > 1 ? recommendation.shotsToHit : 0;
  const recKey = recommendation?.reachable
    ? `${recPct}|${recommendation.hitType}|${recRange?.minPct}|${recRange?.maxPct}|${digShots}`
    : (recommendation ? 'unreachable' : 'none');
  if (uiCache.recommendKey !== recKey) {
    uiCache.recommendKey = recKey;
    els.recommendMarker.hidden = recPct == null;
    els.recommendBand.hidden = !recRange || recRange.minPct >= recRange.maxPct;
    els.chargeTrack.classList.toggle('is-dig', digShots > 0);
    if (recPct != null) {
      els.chargeTrack.style.setProperty('--recommend', `${recPct}%`);
      const hint = digShots ? `同角度和力度预计第 ${digShots} 发命中` : '当前地形可命中';
      els.recommendMarker.setAttribute('title', `推荐力度 ${recPct}% · ${hint}`);
    }
    if (recRange) {
      els.chargeTrack.style.setProperty('--recommend-start', `${recRange.minPct}%`);
      els.chargeTrack.style.setProperty('--recommend-end', `${recRange.maxPct}%`);
    }
  }
  if (uiCache.lastPower !== game.lastPower) {
    uiCache.lastPower = game.lastPower;
    const hasLast = BATTLE.showLastPowerMarker && lastPct != null;
    els.lastPowerMarker.hidden = !hasLast;
    if (hasLast) {
      els.chargeTrack.style.setProperty('--last', `${lastPct}%`);
      els.lastPowerMarker.setAttribute('title', `上一发实际力度 ${lastPct}%`);
    }
  }
  const recLabel = recPct == null
    ? '推荐 —'
    : `推荐 ${recPct}% · ${digShots ? '打穿' : effectHint || (recommendation.hitType === 'splash' ? '溅射' : '直击')}`;
  setText(els.recommendText, recLabel);
  setText(els.lastPowerText, `上一发 ${lastPct ?? '—'}`);
  els.powerText.classList.toggle('unreachable', phase === 'player' && recommendation && !recommendation.reachable);

  let aimMessage = '等待对手';
  let aimBad = false;
  if (phase === 'player') {
    if (game.ballSkill === 'cure') aimMessage = '治疗弹 · 轻蓄力打向自己脚边';
    else if (game.carryArmed) aimMessage = '传送弹 · 以落点为准';
    else if (p.walkDirection || p.falling || e.falling) aimMessage = '移动中 · 停稳后计算';
    else if (angleHeld) aimMessage = '调角中 · 停稳后计算';
    else if (digShots) aimMessage = `打穿预估 · 第 ${digShots} 发`;
    else if (recommendation?.reachable) aimMessage = `预测${effectHint || (recommendation.hitType === 'direct' ? '直击' : '溅射')}`;
    else if (recommendation) {
      aimMessage = '当前角度无可命中力度';
      aimBad = true;
    } else if (!game.recommendationAvailable()) {
      aimMessage = '推荐不可用';
    } else if (game.recommendationPending()) {
      aimMessage = '推荐计算中…';
    }
  } else if (phase === 'flight') {
    aimMessage = game.shot ? '飞行中 · 镜头跟随' : '准备出手';
  } else if (phase === 'resolve') {
    aimMessage = '落点结算中';
  } else if (phase.startsWith('enemy')) {
    aimMessage = '电脑行动中';
  } else if (phase === 'over') {
    aimMessage = '本局结束';
  } else if (phase === 'heal') {
    aimMessage = '治疗结算中';
  }
  if (uiCache.aimStatus !== aimMessage || uiCache.aimBad !== aimBad) {
    uiCache.aimStatus = aimMessage;
    uiCache.aimBad = aimBad;
    setText(els.aimStatus, aimMessage);
    els.aimStatus.classList.toggle('unreachable', aimBad);
  }

  const healCount = Math.max(0, game.healsRemaining);
  if (uiCache.healCount !== healCount) {
    uiCache.healCount = healCount;
    setText(els.healCount, String(healCount));
  }
  const deputy = game.deputyWeapon;
  const deputyArmed = game.ballSkill === 'cure';
  const healDisabled = !game.canHeal();
  let healLabel = '';
  if (deputy) {
    let hint = `消耗 ${deputy.staminaCost} 体力装填，落点附近最多恢复 ${deputy.healAmount} 生命`;
    if (deputyArmed) hint = '已装填，轻蓄力打向自己脚边';
    else if (!healCount) hint = '本张地图的治疗次数已用完';
    else if (game.stamina < deputy.staminaCost) hint = `需要 ${deputy.staminaCost} 体力`;
    else if (healDisabled) hint = '等到自己的回合，且未选择其他特殊弹体时使用';
    healLabel = `${deputy.label}（H） · ${hint}`;
  }
  if (uiCache.healLabel !== healLabel) {
    uiCache.healLabel = healLabel;
    els.heal.hidden = !deputy;
    els.heal.disabled = healDisabled;
    els.heal.classList.toggle('is-armed', deputyArmed);
    els.heal.setAttribute('aria-pressed', String(deputyArmed));
    els.heal.setAttribute('aria-label', healLabel);
    els.heal.title = healLabel;
  }
  updateSkillButtons(phase);

  const powReady = game.energy >= BATTLE.energyMax;
  const powPct = Math.round(game.energy);
  const powDisabled = phase !== 'player' || !p.alive || !!game.ballSkill || (!powReady && !game.powSelected);
  if (uiCache.powPct !== powPct) {
    uiCache.powPct = powPct;
    setText(els.powPct, `${powPct}%`);
    els.pow.style.setProperty('--pow', `${powPct}%`);
  }
  if (uiCache.powSelected !== game.powSelected || uiCache.disabled !== powDisabled) {
    uiCache.powSelected = game.powSelected;
    uiCache.disabled = powDisabled;
    els.pow.disabled = powDisabled;
    els.pow.classList.toggle('is-ready', powReady);
    els.pow.classList.toggle('is-selected', game.powSelected);
    els.pow.setAttribute('aria-pressed', String(game.powSelected));
    syncPowPulse(powReady);
    els.pow.setAttribute('aria-label', powReady || game.powSelected
      ? `POW 已充能 ${powPct}%，${game.powSelected ? '已选中，用蓝色主键发射' : '点击选择，不直接发射'}`
      : `POW 大招未充能，当前 ${powPct}%`);
  }

  // 飞行（传送弹）按钮：每回合一次，选中后下一发为纸飞机传送弹。
  if (els.carryButton) {
    const armed = !!game.carryArmed;
    // SOURCE: LocalPlayer.useFlyImp() sets flyEnabled=false right after the
    // plane is armed — the F slot locks, it is not a cancel toggle. Mirror
    // that by disabling the cell once armed, so a second tap cannot unselect.
    const canCarry = game.canCarry && phase === 'player' && p.alive && !game.ballSkill && !game.guided && !armed;
    const carryKey = `${!!game.pve}|${game.canCarry}|${armed}|${canCarry}`;
    if (uiCache.carry !== carryKey) {
      uiCache.carry = carryKey;
      els.carryButton.hidden = !game.pve && !game.canCarry && !armed;
      els.carryButton.classList.toggle('is-armed', armed);
      els.carryButton.setAttribute('aria-pressed', String(armed));
      els.carryButton.disabled = !canCarry;
      els.carryButton.title = armed
        ? '飞行已选中：下一发为传送弹，落在哪里你就飞到哪里'
        : canCarry
          ? (game.pve ? '飞行（F）· 本回合可传送到落点' : '飞行（F）· 消耗一张飞机卡传送到落点')
          : '当前无法准备传送弹';
      els.carryButton.setAttribute('aria-label', els.carryButton.title);
    }
  }

  const staminaNow = Number.isFinite(game.stamina) ? Math.round(game.stamina) : null;
  if (staminaNow != null && uiCache.stamina !== staminaNow) {
    uiCache.stamina = staminaNow;
    // Read as current / max so the fixed 2000 pool is explicit.
    setText(els.statStamina, `${staminaNow}/${BATTLE.staminaMax}`);
    if (els.statStamina) {
      const pct = Math.max(0, Math.min(100, game.stamina / BATTLE.staminaMax * 100));
      els.statStamina.style.setProperty('--stamina-pct', `${pct}%`);
    }
  }
  if (uiCache.energy !== Math.round(game.energy)) {
    uiCache.energy = Math.round(game.energy);
    setText(els.statEnergy, Math.round(game.energy));
  }
  const weaponDef = game.weapons?.find((w) => w.id === game.weapon);
  if (uiCache.weapon !== game.weapon) {
    uiCache.weapon = game.weapon;
    setText(els.statWeapon, weaponDef?.label || '司马砸缸');
  }
  const weaponLocked = (game.stats?.playerShots ?? 0) > 0;
  if (uiCache.weaponLocked !== weaponLocked) {
    uiCache.weaponLocked = weaponLocked;
    els.weaponButton.disabled = weaponLocked;
    els.weaponButton.title = weaponLocked ? '战斗开始后不能换武器' : '更换主武器（开局）';
  }
  setText(els.statHp, Math.round(p.hp));

  if (uiCache.previousWind !== game.previousWind) {
    const previous = game.previousWind;
    uiCache.previousWind = previous;
    els.previousWind.hidden = previous == null;
    if (previous != null) {
      const reading = Math.abs(previous) < 0.05 ? '无风' : `${previous > 0 ? '→' : '←'} ${Math.abs(previous).toFixed(1)}`;
      setText(els.previousWind, `上回合 ${reading}`);
    }
  }
  if (uiCache.wind !== wind) {
    uiCache.wind = wind;
    const abs = Math.abs(wind);
    setText(els.windValue, abs.toFixed(1));
    setText(els.windArrow, abs < 0.05 ? '·' : wind > 0 ? '→' : '←');
    els.windArrow.classList.toggle('no-wind', abs < 0.05);
    const lit = Math.min(4, Math.ceil(abs));
    WIND_BARS.forEach((bar, i) => bar.classList.toggle('lit', i < lit));
    setText(els.windDir, abs < 0.05 ? '无风' : wind > 0 ? '向右' : '向左');
  }

  const metrics = game.metrics();
  const distance = metrics.horizontal.toFixed(0);
  if (uiCache.distance !== distance) {
    uiCache.distance = distance;
    setText(els.minimapDistance, `${distance}m`);
  }
  const elevation = metrics.elevation;
  const elevNote = Math.abs(elevation) < 0.05 ? '等高' : elevation > 0 ? '对手在上' : '对手在下';
  if (uiCache.elevation !== elevNote) {
    uiCache.elevation = elevNote;
    setText(els.elevationNote, elevNote);
  }
  setText(els.lastShot, game.lastPlayerSummary);

  if (game.showCountdown && phase === 'player') {
    els.countdown.hidden = false;
    const seconds = Math.max(0, Math.ceil(game.countdown));
    setText(els.countdown, seconds > 0 ? `${seconds}s` : '超时');
    els.countdown.classList.toggle('expired', seconds <= 0);
    els.countdown.classList.toggle('is-urgent', seconds > 0 && seconds <= 10);
    if (seconds !== uiCache.countdownSecond) {
      const previous = uiCache.countdownSecond;
      uiCache.countdownSecond = seconds;
      // 067 / 014 是原版 CardCountDown.as 的倒计时采样（见 docs/AUDIO_EVIDENCE.md）。
      // 这里复用为出手倒计时：最后 10 秒每秒一次 014 滴答，60 秒全程不吵。
      if (seconds > 0 && seconds <= 10 && previous != null && previous > seconds) sound.play('014');
    }
  } else {
    els.countdown.hidden = true;
    els.countdown.classList.remove('is-urgent');
    uiCache.countdownSecond = null;
  }

  const panning = camera?.hasManualPan() || false;
  if (uiCache.manualPan !== panning) {
    uiCache.manualPan = panning;
    els.recenter.classList.toggle('is-active', panning);
    els.recenter.textContent = panning ? '回战场 •' : '回战场';
  }
}

function flashCard(card) {
  if (!card) return;
  card.classList.remove('hit');
  void card.offsetWidth;
  card.classList.add('hit');
  window.setTimeout(() => card.classList.remove('hit'), 380);
}

function showToast(text, { alert = false, duration = 3200 } = {}) {
  if (!text) return;
  clearTimeout(toastTimer);
  els.toast.textContent = text;
  els.toast.classList.toggle('alert', alert);
  els.toast.classList.remove('is-quiet');
  toastTimer = window.setTimeout(() => els.toast.classList.add('is-quiet'), duration);
}

function showDisplayTip(title, text, { duration = 9000 } = {}) {
  if (!text) return;
  clearTimeout(displayTipTimer);
  els.displayTipTitle.textContent = title || '全屏提示';
  els.displayTipText.textContent = text;
  els.displayTip.hidden = false;
  displayTipTimer = window.setTimeout(hideDisplayTip, duration);
}

function hideDisplayTip() {
  clearTimeout(displayTipTimer);
  els.displayTip.hidden = true;
}

function hideTurnFlash() {
  clearTimeout(flashTimer);
  hideBattleCue(els.turnFlash);
}

function showTurnFlash(turn) {
  hideTurnFlash();
  // ChangePlayerAction.executeImp creates TurnAsset for the local turn.
  if (turn !== 0) return;
  showBattleCue(els.turnFlash, 'turn');
  flashTimer = window.setTimeout(hideTurnFlash, TURN_FLASH_MS);
}

function skillName(skill) {
  return (BATTLE.skillDefs[skill] || DRAFT_SKILLS[skill])?.label || '';
}

function handleEvent(type, data = {}) {
  if (type === 'toast') {
    showToast(data.text || '', { duration: 4200, alert: !!data.alert });
  } else if (type === 'sound') {
    sound.play(data.name, data.weapon, false, !!data.pow, !!data.carry, data.ballSkill === 'cure');
  } else if (type === 'charge-lost') {
    // 权威端已结束这次蓄力（例如力度回落到 0 跳回合）：清掉按键与动画状态。
    input?.cancelAll('charge-lost');
  } else if (type === 'pve_attack') {
    showToast(data.telegraph || '首领准备出手', {
      alert: ['kill', 'critical', 'pulse'].includes(data.kind),
      duration: Math.max(1200, (data.windupMs || 1000) + 250),
    });
    if (navigator.vibrate && data.kind === 'kill') navigator.vibrate(30);
  } else if (type === 'pve_phase') {
    showToast(`${data.subtitle || '下一阶段'} · ${data.name} 登场`, { alert: true, duration: 2800 });
  } else if (type === 'pve_stage' || type === 'pve_stage_error') {
    if (type === 'pve_stage') showToast('关卡通过，正在前往下一关', { duration: 2200 });
    // 转场会释放当前 renderer/game；必须等本帧绘制结束后再执行，否则
    // frame() 下半段会读到刚被清空的 game/view。
    const currentGame = game;
    window.setTimeout(() => {
      if (game === currentGame) window.__GUNNY_SERVER_UI__?.onPveStage?.(data, type === 'pve_stage_error');
    }, 0);
  } else if (type === 'reset') {
    clearBattleOutcome();
    lastTurnKey = '';
    lastDialRotation = null;
    els.joystick?.classList.remove('has-last-angle', 'is-coincident');
    clearTimeout(countdownIntroTimer);
    camera?.reset();
    camera?.clearPan();
    input?.cancelAll('reset');
  } else if (type === 'turn') {
    const key = `${data.turn}:${data.round}`;
    if (key !== lastTurnKey) {
      lastTurnKey = key;
      clearTimeout(countdownIntroTimer);
      input?.cancelAll('turn-change');
      camera?.clearPan();
      showTurnFlash(data.turn);
      if (game) {
        const windText = `${Math.abs(game.wind.value).toFixed(1)} · ${game.wind.value > 0 ? '向右' : game.wind.value < 0 ? '向左' : '无风'}`;
        showToast(data.turn === 0
          ? `第 ${data.round} 回合 · 风力 ${windText} · 推荐力度按当前角度计算`
          : `电脑回合 · 风力 ${windText}`, { duration: 2600 });
      }
      sound.play(data.turn === 0 ? 'turn-self' : 'turn-enemy');
      // 067 是原版倒计时起始提示，错开 016 回合音，避免两个采样叠在一起。
      if (data.turn === 0 && game?.showCountdown) {
        countdownIntroTimer = window.setTimeout(() => {
          if (game?.phase === 'player' && game.showCountdown) sound.play('067');
        }, 900);
      }
    }
  } else if (type === 'heal') {
    const turn = data.consumesTurn === false ? '' : '，本回合行动已消耗';
    const name = data.deputyWeaponId && game?.deputyWeapon?.id === data.deputyWeaponId
      ? game.deputyWeapon.label : '自我治疗';
    showToast(`${name} +${data.amount} · ${data.hp} / ${data.maxHp}${turn}`, { duration: 2600 });
    if (navigator.vibrate) navigator.vibrate(24);
  } else if (type === 'fire') {
    if (data.owner === 0) {
      if (!data.followup && els.joystick) {
        const facing = data.direction ?? aimFacing(game?.player, game?.enemy);
        const elevation = Number.isFinite(data.angle) ? data.angle : (game?.angle ?? 0);
        lastDialRotation = aimDialRotation(elevation, facing);
        els.joystick.style.setProperty('--dial-last-rotation', `${lastDialRotation}deg`);
        els.joystick.classList.add('has-last-angle');
        els.joystick.classList.toggle('is-coincident', lastDialRotation === uiCache.dialRotation);
      }
      const weaponLabel = data.ballSkill === 'cure' ? game?.deputyWeapon?.label
        : game?.weapons?.find((w) => w.id === data.weapon)?.label;
      const followup = data.followup
        ? ` · 同轨迹追加 ${Math.min((data.shell || 0) + 1, data.shells || 1)}/${data.shells || 1}`
        : '';
      const extra = !data.followup && data.shells > 1
        ? ` · ${skillName(data.skill)} 共 ${data.shells} 发`
        : '';
      showToast(`${weaponLabel ? `${weaponLabel} · ` : ''}准备出手${followup}${extra}`, { duration: 1900 });
    } else {
      showToast(`${game?.enemy?.name || ENEMY_NAME}准备出手`, { duration: 1800 });
    }
  } else if (type === 'skill-select') {
    const active = [data.skill, ...(data.buffs || [])].filter(Boolean);
    showToast(active.length
      ? `已选 ${active.map(skillName).join(' + ')} · 下一发生效，仍用蓝色主键发射`
      : '已取消技能选择', { duration: 2200 });
    // Sound is played immediately in useSkillSlot() to match original click timing.
  } else if (type === 'weapon-select') {
    showToast(`主武器：${data.label || data.weapon} · 角度 ${data.angleMin}°–${data.angleMax}°`, { duration: 2600 });
    sound.play('select');
  } else if (type === 'pow-select') {
    showToast(data.selected ? 'POW 已选中 · 下一发增强，仍用蓝色主键发射' : '已取消 POW', { duration: 2200 });
    // Sound plays in usePowShortcut() at click time (original UI-click timing).
  } else if (type === 'impact') {
    if (data.ballSkill === 'cure') {
      if (!data.healed) showToast(data.type === 'out' ? '治疗弹飞出了战场' : '治疗弹 · 无生命回复', { duration: 1800 });
    } else if (data.status) {
      showToast(data.status === 'frozen' ? (data.owner === 0 ? '冰弹命中 · 对手冻结两回合' : '你被冰弹冻结两回合')
        : '命中 · 冰冻已解除', { duration: 2200 });
    } else if (data.damage > 0) {
      const kind = data.type === 'actor' ? '直击' : '溅射';
      const text = data.owner === 0 ? `${kind}对手` : `你受到${kind}`;
      showToast(`${text} · −${data.damage} HP${data.noHole ? ' · 免坑生效' : ''}`, { alert: data.owner === 1, duration: 2200 });
      if (data.owner === 1 && navigator.vibrate) navigator.vibrate(40);
    } else if (data.type === 'out' && data.shells <= 1) {
      showToast('炮弹飞出了战场', { duration: 1800 });
    } else if (data.type === 'ground' && data.shells <= 1) {
      showToast('炮弹落地，未命中', { duration: 1700 });
    }
  } else if (type === 'fallout') {
    showToast(data.actor === 0 ? '你坠落阵亡' : '对手坠落阵亡', { alert: data.actor === 0, duration: 2200 });
  } else if (type === 'volley-resolve') {
    if (data.shots > 1 && data.pendingWinner == null && !data.status) {
      const result = data.damage > 0 ? `累计 ${data.damage} 伤害` : '未命中';
      showToast(`${data.shots} 发结算 · ${result}`, { duration: 2000 });
    }
  } else if (type === 'gameover') {
    if (outcomeAge !== null) pendingResult ??= data;
  } else if (type === 'translate') {
    // SOURCE: ActionType.TRANSLATE -> Living.transmit(). The carry ball moved
    // its owner to the landing point; flash a teleport ring at the new spot.
    if (game && Number.isFinite(data.x)) {
      game.spawnTranslateEffect?.(data.x, data.y, data.actor);
      if (data.actor === 0) showToast('传送成功 · 你已飞到炮弹落点', { duration: 2200 });
    }
  } else if (type === 'carry') {
    // Arming state comes through snapshots too; nothing extra needed here.
  }
}

function openHelp() {
  input?.cancelAll('help');
  game?.cancelCharge();
  modalMode = 'help';
  els.modal.classList.remove('is-result');
  els.modalTitle.textContent = '看清战场，再算风';
  const weaponDef = game?.weapons?.find((w) => w.id === game.weapon);
  const weaponLabel = weaponDef?.label || '司马砸缸';
  const weaponRange = `${weaponDef?.angleMin ?? CONTROLS.angleMin}°–${weaponDef?.angleMax ?? CONTROLS.angleMax}°`;
  const displayHelp = isStandalone
    ? '当前已从主屏幕打开，没有浏览器地址栏；横屏即可获得完整画面。'
    : isIPhone
      ? 'iPhone 浏览器不能由网页隐藏地址栏。用 Safari 打开本页，点“分享 → 添加到主屏幕”，再从主屏幕图标打开，即可全屏；在浏览器内横屏也能正常游玩。'
      : '点右上角全屏按钮可进入系统全屏；若浏览器拒绝，横屏并隐藏地址栏后仍可完整操作。';
  els.modalBody.innerHTML = `
    <p class="intro-strip"><span class="chip"><em>1</em>移动</span><span class="chip"><em>2</em>调角</span><span class="chip"><em>3</em>蓄力</span><span class="chip"><em>4</em>松手</span></p>
    <p><strong>本地存档：</strong>金币 <b id="saveCoinsInHelp">0</b> · 玄武石 <b id="saveStonesInHelp">0</b> · 已记录战绩 <b id="saveClaimsInHelp">0</b> 场。战后翻牌奖励领取后写入浏览器 localStorage（键 <code>gunny-wind-arena.profile.v1</code>，含版本号），刷新或重新部署后自动恢复；同一场战斗只能领取一次，存档损坏时会自动重建。 <button id="resetSaveBtn" class="link-button" type="button">重置本地存档</button></p>

    <dl class="help-grid">
      <dt>镜头</dt><dd>回合视角跟随当前出手角色并保持居中，比例比旧版更远：桌面与手机横屏都能看到约 1450 世界像素宽（约地图的四分之三）的地形。镜头平滑跟随移动与飞行，小地图显示双方和视野框；拖动小地图只移动镜头，点“回战场”立即回到自动构图。</dd>
      <dt>飞行</dt><dd>炮弹出手后镜头跟随炮弹，允许飞入天空，双方可能暂时离屏。小地图、风向、力度尺、转盘、技能和发射键始终固定在屏幕原位；飞行中不能再次发射。最后一发爆炸并结算后，镜头平滑回到下一回合双方视角，不会在飞行中反复缩放。</dd>
      <dt>移动</dt><dd>按住左下转盘左右键，或键盘 A / D、← / →。角色在 ${WORLD.width} px 的亚特兰蒂斯地图上真实行走；本版本体力无限，移动不会耗尽体力。陡坎会挡住，脚下被炸空会受重力下落。</dd>
      <dt>角度</dt><dd>按住转盘上下键，或 W / S、↑ / ↓；桌面也可在中心角度数字上上下拖动。当前武器 <strong>${weaponLabel}</strong> 的范围是 ${weaponRange}。角色旁只显示一小段方向虚线与角度扇形，不预测整条弹道。</dd>
      <dt>力度</dt><dd>按住右下蓝色主键或空格蓄力，松手发射。满格后回弹，回到零时跳过本回合。蓄力时可以出牌。蓝色三角表示当前地形可命中。白色三角表示保持角度和力度挖穿后预计可命中。白色竖线是上一发实际力度。</dd>
      <dt>战斗道具</dt><dd>前五个回合，双方各行动一次后可选一张技能牌。开局可用 5～8 号增伤技能，分别增加 40%、30%、20%、10% 伤害。选牌可解锁 1 号攻击 +2、2 号三向散射、3 号攻击 +1 和 4 号增伤 50%。已解锁的编号技能每回合各有 ${SKILL_USES_PER_ROUND} 次，增伤可以叠加。飞机卡选中后点击飞行或按 F，下一发会变成传送弹。其余道具卡在选中时生效，暂时用不了的会留在战斗界面供之后点按。</dd>
      <dt>武器</dt><dd>开局只在<b>司马砸缸</b>与<b>极·黑白家电</b>之间切换；第一发炮弹出手后锁定，重开后可再选。两把武器的角度、武器外观、飞行炮弹、必杀炮弹、爆炸与音效均按原版 XML/SWF 对应资源接入。</dd>
      <dt>POW</dt><dd>POW 对应 R 键，也只负责选择（再按一次取消），不会自动开炮。能量满 ${BATTLE.energyMax}% 才亮；不足时按 R 会提示能量不足并保留当前技能。选中后蓝色主键发射，伤害、爆炸半径与弹坑更大。</dd>
      ${game?.deputyWeapon ? `<dt>守护天使</dt><dd>在自己的回合点心形按钮或按 H，消耗 ${game.deputyWeapon.staminaCost} 体力装填治疗弹。轻蓄力打向自己脚边，落点附近最多恢复 ${game.deputyWeapon.healAmount} 生命。每张战斗地图可用 ${game.deputyWeapon.usesPerMap} 次。</dd>` : ''}
      <dt>标记</dt><dd>你出手后，地图上以世界坐标标出上一发的站位“起”和实际落点“落”；镜头移动不会让标记漂移。电脑的落点不会覆盖你的记录。</dd>
      <dt>倒计时</dt><dd>默认开启 60 秒出手倒计时，右上时钟按钮可关闭；最后 10 秒播放原版倒计时采样，到时只提示，不替你自动出手。</dd>
      <dt>全屏</dt><dd>${displayHelp}</dd>
      <dt>音效</dt><dd>每次打开页面默认静音。点击战斗界面右上角的喇叭开启背景音乐和音效，再点一次即可静音。静音、解锁失败或素材加载失败都不会阻断蓄力与开炮。开炮与爆炸按 <code>BombConfig.xml</code>/<code>BallList.xml</code> 的 Common 弹体逐武器取原版音。司马砸缸用 116/107，极·黑白家电用 110/100。道具/POW 039、阵亡 042、选道具 008、回合 016/038、胜负 063/064 同样来自 <code>audio.swf</code> 离线提取。受击反馈由爆炸声承担。完整映射见 <a href="docs/AUDIO_MAPPING.md" target="_blank" rel="noopener"><code>docs/AUDIO_MAPPING.md</code></a>。</dd>
    </dl>
    <p><strong>物理来源：</strong> 重力、空气阻力与风力来自 <code>BombObject.UpdateAGW()</code> 与 <code>EulerVector.ComputeOneEulerStep()</code>；开炮速度使用 <code>Living.ShootImp()</code>；风每回合按 <code>BaseGame.GetNextWind()</code> 变化。</p>
    <p><strong>音效来源：</strong> 原版 <code>SoundManager.as</code> 的 SoundID 经 <code>audio.swf</code> 离线解码为 MP3，不运行 Flash；触发点按 <code>ShootBombAction.executeImp()</code>、<code>SimpleBomb.bomb()</code>、<code>doUseItemAnimation()</code> 与 <code>die()</code> 对齐。</p>
    <p class="source-note">原仓库：<a href="${SOURCE_REPO}" target="_blank" rel="noopener">github.com/phucdz2kk4/Gunny</a> · 提交 <code>${SOURCE_COMMIT.slice(0, 7)}</code><br>地图 1156（亚特兰蒂斯）、13 件原版经典武器素材、角色素材与单机规则保持不变；手机 HUD、双方广角构图、多弹技能、推荐力度与音效为网页新增实现。</p>
  `;
  const profile = loadSave();
  const saveCoins = document.getElementById('saveCoinsInHelp');
  const saveStones = document.getElementById('saveStonesInHelp');
  const saveClaims = document.getElementById('saveClaimsInHelp');
  if (saveCoins) saveCoins.textContent = String(profile.coins);
  if (saveStones) saveStones.textContent = String(profile.stones);
  if (saveClaims) saveClaims.textContent = String(profile.claims.length);
  const resetBtn = document.getElementById('resetSaveBtn');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      if (!window.confirm('确定清空本地存档？金币、玄武石与领奖记录都会删除，且无法恢复。')) return;
      const fresh = resetSave();
      paintWallet();
      if (saveCoins) saveCoins.textContent = String(fresh.coins);
      if (saveStones) saveStones.textContent = String(fresh.stones);
      if (saveClaims) saveClaims.textContent = '0';
      showToast('本地存档已重置', { duration: 2200 });
    });
  }
  els.modalAction.textContent = '回到对战';
  els.modal.hidden = false;
  els.modalClose.hidden = false;
  lastFrame = performance.now();
}

// SOURCE: GameView.__gameOver -> GameOverAction -> ExpView.showCard() ->
// TakeOutCardController.tryShowCard() -> SmallCardsView. The original lays out
// _cardCnt = 9 face-down cards in _cardColumns = 3 columns, ticks a
// CardCountDown of _countDownTime = 5 seconds and, on expiry, disables every
// card and reveals the remaining ones. Only GetCardCount picks are allowed.
//
// Payout: the original credits items through the account DB. This static build
// pays 金币 / 玄武石 and writes the claim into the local profile (save.js),
// keyed by matchId, so one battle can only ever be paid once.
const REWARD_TABLE = {
  win: { picks: 3, coins: [80, 260], stones: [1, 4] },
  lose: { picks: 2, coins: [30, 90], stones: [1, 2] },
};

function rollRewards(win) {
  const spec = win ? REWARD_TABLE.win : REWARD_TABLE.lose;
  const rand = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
  const cards = [];
  for (let i = 0; i < 9; i += 1) {
    // About one card in three is 玄武石; the rest pay 金币.
    if (Math.random() < 0.34) cards.push({ kind: 'stone', amount: rand(spec.stones[0], spec.stones[1]) });
    else cards.push({ kind: 'coin', amount: rand(spec.coins[0], spec.coins[1]) });
  }
  return cards;
}

function rewardLabel(kind) {
  return kind === 'stone' ? '玄武石' : '金币';
}

function rewardIcon(kind) {
  return kind === 'stone' ? 'assets/ui/icon-stones.png?v=53' : 'assets/ui/icon-gold.png?v=53';
}

/** Repaint the always-on wallet chips (top-left under the minimap). */
function paintWallet() {
  // 服务端版：钱包数值来自 SQLite，由统一数据接口提供；站点版仍读 localStorage。
  if (dataApi.isServer()) {
    const wallet = dataApi.getCachedWallet();
    const coins = Number(wallet?.coins ?? 0);
    const stones = (wallet?.items || []).reduce((sum, i) => sum + Number(i.quantity || 0), 0);
    const coinsEl = document.getElementById('walletCoins');
    const stonesEl = document.getElementById('walletStones');
    if (coinsEl) coinsEl.textContent = formatAmount(coins);
    if (stonesEl) stonesEl.textContent = formatAmount(stones);
    document.getElementById('walletCoinsChip')?.setAttribute('aria-label', `金币 ${coins}`);
    document.getElementById('walletStonesChip')?.setAttribute('aria-label', `玄武石 ${stones}`);
    return { coins, stones };
  }
  const save = loadSave();
  const coins = document.getElementById('walletCoins');
  const stones = document.getElementById('walletStones');
  if (coins) coins.textContent = formatAmount(save.coins);
  if (stones) stones.textContent = formatAmount(save.stones);
  const coinsChip = document.getElementById('walletCoinsChip');
  const stonesChip = document.getElementById('walletStonesChip');
  if (coinsChip) coinsChip.setAttribute('aria-label', `金币 ${save.coins}`);
  if (stonesChip) stonesChip.setAttribute('aria-label', `玄武石 ${save.stones}`);
  return save;
}

function setupResultCards(win, resultData = {}) {
  // 服务端版：同一套原版九宫格 DOM/素材，但卡片内容与发奖全部来自服务端事务。
  const serverUi = window.__GUNNY_SERVER_UI__;
  if (dataApi.isServer() && serverUi?.renderServerCards) {
    return serverUi.renderServerCards({ win, resultData, sound, showToast });
  }
  const row = document.getElementById('cardsRow');
  const timer = document.getElementById('cardsCountdown');
  const claimBtn = document.getElementById('claimReward');
  const sumEl = document.getElementById('rewardSum');
  const balanceEl = document.getElementById('rewardBalance');
  if (!row) return;
  window.clearInterval(resultCardTimer);
  const CARD_COLUMNS = 3;
  const COUNTDOWN = 5;
  const MAX_PICKS = (win ? REWARD_TABLE.win : REWARD_TABLE.lose).picks;
  const previous = loadSave().claims.find((entry) => entry.id === matchId);
  if (previous) {
    if (timer) timer.textContent = '本局奖励已领取';
    if (sumEl) sumEl.textContent = `已领取 · 金币 +${previous.coins} · 玄武石 +${previous.stones}`;
    if (claimBtn) claimBtn.textContent = '本局奖励已领取';
    $('resultReplay').disabled = false;
    return;
  }
  const rewards = rollRewards(win);
  row.style.setProperty('--card-columns', String(CARD_COLUMNS));
  row.innerHTML = rewards.map((prize, i) => `
    <button class="result-card" type="button" data-card="${i}" data-kind="${prize.kind}" data-amount="${prize.amount}" aria-label="第 ${i + 1} 张卡，点击翻开">
      <span class="card-inner">
        <span class="card-back"><img src="assets/ui/card-back.png?v=53" alt="" draggable="false"></span>
        <span class="card-flip" aria-hidden="true"></span>
        <span class="card-face">
          <img class="card-face-bg" src="assets/ui/card-face.png?v=53" alt="" draggable="false">
          <img class="card-frame" src="assets/ui/card-selected.png?v=53" alt="" draggable="false">
          ${prize.kind === 'coin'
            ? '<img class="card-gold-label" src="assets/ui/card-gold-label.png?v=53" alt="Gold" draggable="false">'
            : ''}
          <img class="card-icon" src="${prize.kind === 'coin' ? 'assets/ui/card-gold.png?v=53' : rewardIcon(prize.kind)}" alt="" draggable="false">
          <b>+${prize.amount}</b><small>${rewardLabel(prize.kind)}</small>
        </span>
      </span>
    </button>
  `).join('');
  const cards = [...row.querySelectorAll('.result-card')];
  const picked = new Set();
  const tally = { coins: 0, stones: 0 };
  const deadline = performance.now() + COUNTDOWN * 1000;
  let remaining = COUNTDOWN;
  let finished = false;
  let claimed = false;

  const refreshClaim = () => {
    if (!claimBtn) return;
    if (claimed) {
      $('resultReplay').disabled = false;
      claimBtn.disabled = true;
      claimBtn.textContent = '本局奖励已领取';
      claimBtn.classList.add('is-claimed');
      return;
    }
    const ready = finished && picked.size > 0;
    claimBtn.disabled = !ready;
    claimBtn.textContent = ready
      ? `领取 ${tally.coins} 金币 · ${tally.stones} 玄武石`
      : finished ? '本局未选卡牌' : `再翻 ${MAX_PICKS - picked.size} 张可领取`;
    if (finished && picked.size === 0) $('resultReplay').disabled = false;
  };
  const refreshSum = () => {
    if (sumEl) {
      sumEl.textContent = `已翻开 ${picked.size}/${MAX_PICKS} · 金币 +${tally.coins} · 玄武石 +${tally.stones}`;
    }
    refreshClaim();
  };
  const reveal = (card, selected) => {
    if (card.classList.contains('is-flipped')) return false;
    card.classList.add('is-flipped', selected ? 'is-picked' : 'is-preview');
    card.disabled = true;
    card.setAttribute('aria-label', `${selected ? '奖励牌' : '预览'} · ${rewardLabel(card.dataset.kind)} +${card.dataset.amount}`);
    // SOURCE LuckyCard.play(): the card flip itself plays 048.
    if (selected) sound.play('048');
    return true;
  };
  const bank = (card) => {
    const amount = Number(card.dataset.amount) || 0;
    if (card.dataset.kind === 'stone') tally.stones += amount;
    else tally.coins += amount;
  };
  const finish = (auto) => {
    if (finished) return;
    finished = true;
    window.clearInterval(resultCardTimer);
    cards.forEach((card) => reveal(card, false));
    if (timer) timer.textContent = auto ? '时间到 · 剩余牌面已揭晓' : '剩余牌面已揭晓';
    refreshSum();
    if (win && picked.size === MAX_PICKS) enableBonusDraw($('bonusDraw'), matchId);
    showToast(picked.size ? '牌面已揭晓，可领取选中卡牌的奖励' : '翻牌时间到', { duration: 2400 });
  };
  if (timer) timer.textContent = `翻牌倒计时 ${remaining}s`;
  refreshSum();
  // SOURCE CardCountDown.as: 067 起始提示 + 014 每秒滴答。
  sound.play('067');
  resultCardTimer = window.setInterval(() => {
    remaining = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    if (timer) timer.textContent = `翻牌倒计时 ${Math.max(0, remaining)}s`;
    if (remaining > 0) sound.play('014');
    if (remaining <= 0) finish(true);
  }, 1000);
  if (claimBtn) {
    claimBtn.addEventListener('click', () => {
      if (claimed || !finished || picked.size === 0) return;
      const result = claimReward(matchId, tally.coins, tally.stones);
      if (!result.ok) {
        showToast(result.reason === 'already-claimed' ? '本局奖励已领取过' : '本地存档不可用，奖励未写入', { alert: true });
        if (result.reason === 'already-claimed') {
          claimed = true;
          refreshClaim();
        }
        return;
      }
      claimed = true;
      sound.play('win');
      const save = paintWallet();
      if (balanceEl) balanceEl.textContent = `存档余额：金币 ${save.coins} · 玄武石 ${save.stones}`;
      refreshClaim();
      showToast(`已入账：金币 +${tally.coins} · 玄武石 +${tally.stones}`, { duration: 2600 });
    });
  }
  row.addEventListener('click', (event) => {
    const card = event.target.closest('.result-card');
    if (!card || card.disabled || finished || claimed || picked.size >= MAX_PICKS) return;
    if (performance.now() >= deadline) {
      finish(true);
      return;
    }
    // SOURCE LuckyCard.__onClick(): the click plays 008 before the flip.
    sound.play('008');
    if (!reveal(card, true)) return;
    picked.add(Number(card.dataset.card));
    bank(card);
    refreshSum();
    if (picked.size === MAX_PICKS) finish(false);
  });
}

function showResult(data) {
  input?.cancelAll('result');
  modalMode = 'result';
  if (dataApi.isServer() && !data.battleId) {
    data = { ...data, battleId: window.__GUNNY_SERVER_UI__?.currentBattleId };
  }
  const win = data.winner === 0;
  sound.beginSettlement(win);
  const save = paintWallet();
  // ExpView uses 063/064 on settlement, after the battle scene cue.
  sound.play(win ? 'win' : 'lose');
  const accuracy = data.stats.playerShots ? Math.round(data.stats.playerHits / data.stats.playerShots * 100) : 0;
  els.modal.classList.add('is-result');
  els.modalTitle.textContent = win ? '漂亮的一击，你赢了！' : `${game?.enemy?.name || ENEMY_NAME}笑到了最后`;
  els.modalBody.innerHTML = `
    <div class="settle-frame">
      <header class="settle-head">
        <div class="settle-head-text">
          <h2>游戏结算</h2>
          <p>${win || data.restoreReward ? '点选卡牌领取本局奖励' : '再次挑战或返回房间'}</p>
        </div>
        <span class="settle-outcome ${win ? 'is-win' : 'is-lose'}">${win ? '胜利' : '惜败'}</span>
      </header>

      <div class="settle-main">
        <section class="settle-left" aria-label="战绩">
          <div class="settle-hero">
            <img class="hero-light" src="assets/ui/character-light.png?v=53" alt="" draggable="false">
            <img class="hero-figure" src="${skinAssets(activeSkinId).room}" alt="" draggable="false">
          </div>
          <div class="settle-team">
            <div class="team-title">对战记录</div>
            <div class="team-table">
              <div class="team-row team-head"><span>角色</span><span>发射</span><span>命中</span></div>
              <div class="team-row"><span>你</span><span>${data.stats.playerShots}</span><span>${data.stats.playerHits}</span></div>
              <div class="team-row"><span>电脑</span><span>${data.stats.enemyShots}</span><span>${data.stats.enemyHits}</span></div>
            </div>
          </div>
          <div class="result-score">
            <div class="result-stat"><b>${data.round}</b><span>回合</span></div>
            <div class="result-stat"><b>${data.stats.playerShots}</b><span>炮弹</span></div>
            <div class="result-stat"><b>${data.stats.playerHits}</b><span>命中</span></div>
            <div class="result-stat"><b>${accuracy}%</b><span>命中率</span></div>
            <div class="result-stat"><b>${data.stats.playerDamageDealt}</b><span>伤害</span></div>
          </div>
        </section>

        <section class="settle-right" aria-label="战后翻牌">
          <div class="result-cards">
            <p class="cards-title">${win ? '胜利翻牌 · 点击卡片抽取战利品' : '安慰翻牌 · 点击卡片查看'}<span class="cards-countdown" id="cardsCountdown"></span></p>
            <div class="cards-row" id="cardsRow"></div>
            <div class="reward-claim">
              <p class="reward-sum" id="rewardSum"></p>
              <p class="reward-balance" id="rewardBalance">存档余额：金币 ${save.coins} · 玄武石 ${save.stones}</p>
              <button class="reward-claim-btn" id="claimReward" type="button" disabled>翻牌后可领取</button>
              <button class="reward-claim-btn" id="bonusDraw" type="button" hidden>额外抽卡</button>
            </div>
          </div>
        </section>
      </div>

      <button id="resultReplay" class="reward-claim-btn" type="button" ${win || data.restoreReward ? 'disabled' : ''}>再战一局</button>
      <footer class="settle-ruler" aria-hidden="true">
        ${Array.from({ length: 10 }, (_, i) => `<span>${i + 1}</span>`).join('')}
      </footer>
    </div>
  `;
  $('resultReplay').onclick = restartMatch;
  if (win || data.restoreReward) setupResultCards(win, data);
  else els.modalBody.querySelector('.settle-right').remove();
  els.modalAction.textContent = '返回房间';
  els.modalClose.hidden = true;
  els.modal.hidden = false;
  lastFrame = performance.now();
}

function closeModal() {
  if (modalMode === 'result') return;
  els.modal.hidden = true;
  if (document.activeElement instanceof HTMLElement && els.modal.contains(document.activeElement)) {
    document.activeElement.blur();
  } else if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
    document.activeElement.blur();
  }
  lastFrame = performance.now();
}

/* ---------- 暂停 / 继续 / 结束本局 ----------
 * SOURCE: 原版 GameViewBase.__onKeyDown() 收到 ESC 会打开系统菜单并冻结战场
 * （GameViewBase.setPause / __setGamePause），倒计时与 AI 都在服务端 tick 里停住。
 * 网页版没有系统菜单，只保留暂停菜单的三件事：冻结、继续、结束本局回房。
 * 冻结本身走 scenePaused()：帧循环里 paused 时不调 game.update，飞行中的炮弹
 * 与倒计时都停在原地；继续后从同一位置接着走，不需要快照回滚。
 */
function syncPauseButton() {
  if (!els.pause) return;
  const open = !!els.pauseMenu && !els.pauseMenu.hidden;
  els.pause.setAttribute('aria-pressed', String(open));
  els.pause.setAttribute('aria-label', open ? '继续战斗' : '暂停战斗');
  els.pause.classList.toggle('is-active', open);
}

/** 服务端权威：暂停必须写进服务端会话，否则倒计时与机器人在后台照跑。 */
function pushPauseToAuthority(pausedNow) {
  game?.setServerPaused(pausedNow);
}

function openPauseMenu() {
  if (!els.pauseMenu || !els.pauseMenu.hidden) return false;
  if (!game || !booted) return false;
  if (game.phase === 'over' || game.skillDraft || !els.modal.hidden || !els.weaponPicker.hidden) return false;
  // 松手取消蓄力：暂停不该把正在进行的一发打出去（input.cancelAll 会触发
  // onAbort → cancelPlayerCharge）。
  input?.cancelAll('pause');
  pushPauseToAuthority(true);
  els.pauseMenu.hidden = false;
  syncPauseButton();
  paused = scenePaused();
  lastFrame = performance.now();
  els.pauseResume?.focus?.({ preventScroll: true });
  return true;
}

function resumeFromPause() {
  if (!els.pauseMenu || els.pauseMenu.hidden) return false;
  els.pauseMenu.hidden = true;
  pushPauseToAuthority(false);
  syncPauseButton();
  paused = scenePaused();
  lastFrame = performance.now();
  if (document.activeElement instanceof HTMLElement && els.pauseMenu.contains(document.activeElement)) {
    document.activeElement.blur();
  }
  return true;
}

function togglePauseMenu() {
  return els.pauseMenu && !els.pauseMenu.hidden ? resumeFromPause() : openPauseMenu();
}

/** 释放本局：站点版把引擎、地图、渲染器全部丢掉，回到选图入口（离线没有房间）。 */
function releaseBattle(reason = 'leave') {
  battleLoad?.abort();
  battleLoad = null;
  booted = false;
  cancelAnimationFrame(battleFrame);
  input?.cancelAll(reason);
  clearBattleOutcome();
  clearTimeout(countdownIntroTimer);
  lastTurnKey = '';
  syncPowPulse(false);
  window.clearInterval(resultCardTimer);
  resultCardTimer = 0;
  if (game) {
    game.shots = [];
    game.shot = null;
    const fx = game.effects;
    if (fx) {
      fx.particles.length = 0; fx.floats.length = 0; fx.muzzle.length = 0;
      fx.heal.length = 0; fx.booms.length = 0; fx.teleports.length = 0;
      fx.shake = 0; fx.flash = 0;
    }
    game.dispose();
  }
  if (dataApi.isServer()) window.__GUNNY_SEARCH__?.dispose?.();
  renderer?.dispose();
  terrain?.dispose();
  if (minimapBase) minimapBase.width = minimapBase.height = 1;
  if (reason !== 'stage-change') {
    sound.leaveBattle();
    sound.exitBattleLoading();
    battleMedia?.dispose();
    battleMedia = null;
    setBattleHud(false);
    els.playerPortrait.onerror = null;
    els.playerPortrait.removeAttribute('src');
    hideLoadingScreen();
  }
  els.enemyPortrait.removeAttribute('src');
  delete els.enemyPortrait.dataset.icon;
  if (reason !== 'load-error') battleRetry = null;
  els.modal.classList.remove('is-result');
  els.modal.hidden = true;
  els.modalBody.replaceChildren();
  els.pauseMenu.hidden = true;
  els.weaponPicker.hidden = true;
  els.weaponGrid.replaceChildren();
  els.skillDraft.hidden = true;
  els.skillDraftChoices.replaceChildren();
  for (const digit of els.skillDraftTimer.children) digit.removeAttribute('src');
  els.draftInventory.hidden = true;
  sound.stopDraftCountdown();
  uiCache.draft = '';
  uiCache.draftSecond = null;
  uiCache.draftItems = '';
  modalMode = 'help';
  syncPauseButton();
  game = null;
  pveContext = null;
  terrain = null;
  renderer = null;
  camera = null;
  view = null;
  cameraMode = null;
  lastDialRotation = null;
  els.joystick?.classList.remove('has-last-angle', 'is-coincident');
  minimapBase = null;
  battleActive = false;
  battleEntering = false;
  paused = true;
}

function quitBattleFromPause() {
  return window.__GUNNY_SERVER_UI__.returnToRoom();
}

function restartMatch() {
  return window.__GUNNY_SERVER_UI__.returnToRoom({ replay: true });
}

function isFullscreenActive() {
  return !!(document.fullscreenElement || document.webkitFullscreenElement);
}

function updateFullscreenUI() {
  const active = isFullscreenActive();
  document.documentElement.classList.toggle('is-fullscreen', active);
  // A home-screen launch already has no browser chrome, so a fullscreen
  // control would be misleading. On an iPhone browser the control becomes a
  // help entry instead of a button that is guaranteed to fail.
  els.fullscreen.hidden = isStandalone;
  const explain = isIPhone && !isStandalone;
  els.fullscreen.setAttribute('aria-label', explain ? '查看 iPhone 全屏说明' : (active ? '退出全屏' : '进入全屏'));
  els.fullscreen.title = explain ? '如何全屏' : (active ? '退出全屏' : '全屏');
}

async function toggleFullscreen() {
  input?.cancelAll('fullscreen');
  if (isFullscreenActive()) {
    try {
      if (document.exitFullscreen) await document.exitFullscreen();
      else document.webkitExitFullscreen?.();
    } catch { /* already exited */ }
    try { screen.orientation?.unlock?.(); } catch { /* optional */ }
    updateFullscreenUI();
    scheduleLayout();
    return;
  }

  const portrait = window.innerHeight > window.innerWidth;
  if (isIPhone && !isStandalone) {
    // iOS Safari does not expose the Fullscreen API to web pages. Do not dim
    // or cover the game with a red error: show a short, closeable instruction
    // card under the top HUD instead.
    if (portrait) {
      portraitDismissed = false;
      syncOrientationNotice();
    }
    showDisplayTip('iPhone 全屏说明', portrait
      ? '先把手机横过来，游戏会自动铺满可用区域。要隐藏浏览器地址栏，请用 Safari 打开本页，点“分享 → 添加到主屏幕”，再从主屏幕图标打开。'
      : '浏览器地址栏无法由网页隐藏。用 Safari 打开本页，点“分享 → 添加到主屏幕”，再从主屏幕图标打开，就能获得无地址栏的全屏画面。',
    { duration: 12000 });
    scheduleLayout();
    return;
  }

  if (isStandalone) {
    showDisplayTip('已经全屏打开', '当前从主屏幕启动，没有浏览器地址栏；横屏即可开始。', { duration: 5000 });
    return;
  }

  const root = document.documentElement;
  let supported = true;
  try {
    if (root.requestFullscreen) await root.requestFullscreen({ navigationUI: 'hide' });
    else if (root.webkitRequestFullscreen) root.webkitRequestFullscreen();
    else if (root.webkitRequestFullScreen) root.webkitRequestFullScreen();
    else supported = false;
  } catch {
    supported = false;
  }
  if (!supported || !isFullscreenActive()) {
    showDisplayTip('无法自动全屏', portrait
      ? '当前浏览器不允许网页全屏。先横屏即可继续游玩；也可以把页面添加到主屏幕后打开。'
      : '当前浏览器不允许网页全屏。横屏浏览器内仍可完整操作；想隐藏地址栏可把页面添加到主屏幕。',
    { duration: 10000 });
    scheduleLayout();
    return;
  }
  try { await screen.orientation?.lock?.('landscape'); } catch { /* optional */ }
  updateFullscreenUI();
  showToast('已进入全屏', { duration: 1800 });
  scheduleLayout();
  window.setTimeout(scheduleLayout, 260);
}

function syncOrientationNotice() {
  const portrait = window.innerHeight > window.innerWidth;
  const narrowPortrait = portrait && window.innerWidth < 950;
  const show = narrowPortrait && !portraitDismissed;
  els.rotateNotice.hidden = !show;
  els.rotateFull.hidden = isStandalone;
  els.rotateFull.textContent = isIPhone && !isStandalone ? '如何全屏' : '进入全屏横屏';
  els.portraitHint.hidden = !(narrowPortrait && portraitDismissed);
  document.documentElement.classList.toggle('portrait-preview', narrowPortrait);
  if (show) {
    input?.cancelAll('orientation');
    game?.cancelCharge();
  }
  paused = scenePaused();
  lastFrame = performance.now();
}

function syncSoundButton() {
  els.sound.setAttribute('aria-pressed', String(sound.enabled));
  els.sound.setAttribute('aria-label', sound.enabled ? '关闭音效' : '开启音效');
  els.sound.title = sound.enabled ? '音效已开' : '音效已关';
}

function unlockSound() {
  if (sound.userMuted) return;
  // Fire-and-forget: decode/fetch failure must never block charging or firing.
  void sound.unlock().then((ok) => {
    if (!ok) return;
    syncSoundButton();
    if (game?.charging && !sound.chargeLoop) sound.startChargeLoop();
  });
}

/** 蓄力中也允许的操作（1～8 号技能、POW）：只准备本次松手要用的攻击。 */
function canStageAttack() {
  return !!game
    && !paused
    && game.phase === 'player'
    && !!game.player?.alive
    && els.modal.hidden
    && els.rotateNotice.hidden
    && els.weaponPicker.hidden;
}

function buildWeaponPicker() {
  if (!game?.weapons?.length) return;
  // 武器全名是「极·黑白家电（普通形态）」这种 12 个字的组合，113px 的卡片一行
  // 放不下（实测标签 173px，压到隔壁卡片上）。中文括号处断行最自然：
  // 主名一行、形态一行，刚好落在卡片宽度内，也不再和相邻卡片重叠。
  const splitLabel = (label) => {
    const text = String(label || '');
    const m = /^(.+?)（(.+)）$/.exec(text);
    return m ? { name: m[1], form: `（${m[2]}）` } : { name: text, form: '' };
  };
  els.weaponGrid.innerHTML = game.weapons.map((weapon) => {
    const { name, form } = splitLabel(weapon.label);
    return `
    <button class="weapon-option" type="button" role="radio" data-weapon="${weapon.id}" aria-checked="false" aria-label="${weapon.label}">
      <img src="assets/${weapon.weaponSprite}.png?v=${weapon.id === 'stelevision-3' ? 39 : 37}" alt="">
      <strong class="weapon-name">${name}</strong>
      ${form ? `<small class="weapon-form">${form}</small>` : ''}
      <em>${weapon.angleMin}°–${weapon.angleMax}°</em>
      <small>${weapon.trait || '经典武器'}</small>
    </button>
  `;
  }).join('');
}

function paintWeaponPicker() {
  if (!game?.weapons?.length) return;
  const fallback = game.weapons.find((weapon) => weapon.id === game.weapon) || game.weapons[0];
  if (!game.weapons.some((weapon) => weapon.id === selectedWeaponId)) selectedWeaponId = fallback.id;
  for (const option of els.weaponGrid.querySelectorAll('.weapon-option')) {
    const active = option.dataset.weapon === selectedWeaponId;
    option.classList.toggle('is-selected', active);
    option.setAttribute('aria-checked', String(active));
  }
  const chosen = game.weapons.find((weapon) => weapon.id === selectedWeaponId) || fallback;
  els.weaponSource.textContent = `${chosen.label} · ${chosen.trait || '经典武器'} · 角度 ${chosen.angleMin}°–${chosen.angleMax}°`;
}

function openWeaponPicker({ force = false } = {}) {
  if (!game) return false;
  if (!force && (game.stats?.playerShots ?? 0) > 0) {
    showToast('第一发炮弹已出手，本局武器已锁定；重开后可再选', { alert: true, duration: 2600 });
    return false;
  }
  buildWeaponPicker();
  selectedWeaponId = game.weapon || selectedWeaponId;
  paintWeaponPicker();
  els.weaponPicker.hidden = false;
  input?.cancelAll('weapon-picker');
  paused = true;
  return true;
}

function closeWeaponPicker() {
  els.weaponPicker.hidden = true;
  paused = scenePaused();
  lastFrame = performance.now();
}

function confirmWeaponChoice() {
  if (!game) return false;
  const ok = game.selectWeapon(selectedWeaponId);
  closeWeaponPicker();
  if (!ok) {
    showToast('武器选择失败，请重试', { alert: true, duration: 2200 });
    return false;
  }
  const label = game.weapons?.find((weapon) => weapon.id === selectedWeaponId)?.label || selectedWeaponId;
  showToast(`主武器：${label} · 开局角度已按该武器设置`, { duration: 2600 });
  return true;
}

function useSkillSlot(index) {
  unlockSound();
  const id = SKILL_SLOTS[index];
  // 按住发射时也可出牌：不取消蓄力、不改角度与力度，松手时一并结算。
  if (!id || !canStageAttack() || game.ballSkill === 'cure') return false;
  const success = game.toggleSkill(id);
  if (success) {
    lastFrame = performance.now();
    // SOURCE: RightPropBar.__itemClicked() plays SoundManager.instance.play("008")
    // before useProp(), so the click feedback is immediate rather than after the
    // engine echo. We mirror that timing here.
    sound.play('skill-select');
    // LocalPlayer.usePropAtLive() -> GamePlayer.__usingItem()
    // -> doUseItemAnimation(): 技能卡在选中成功时即生效，039 紧随其后；
    // skill-select 引擎回声只更新 UI，不能再播一次。
    sound.play('skill-use');
  }
  return success;
}

function useHeal() {
  unlockSound();
  return canStageAttack() && game.healPlayer();
}

function usePowShortcut() {
  unlockSound();
  if (!canStageAttack()) return false;
  if (game.energy < BATTLE.energyMax) {
    showToast('能量不足：POW 尚未充能', { alert: true, duration: 2000 });
    return false;
  }
  // R shares the POW button's toggle semantics: selected again = cancel.
  const success = game.togglePow();
  if (success) {
    lastFrame = performance.now();
    // SOURCE: every battle UI click (RightPropBar / WeaponPropBar /
    // PropShortCutView / SoulPropBar) calls SoundManager.instance.play("008")
    // before useProp — so POW selection plays 008 immediately, not on echo.
    sound.play('pow-select');
    // Player.isSpecialSkill=true -> GamePlayer.__usingSpecialKill()
    // -> doUseItemAnimation()：039 在 POW 选中时播放，不在开炮时再响。
    // 取消选中不进入这个生效分支。
    if (game.powSelected) sound.play('pow');
  }
  return success;
}

// SOURCE: WeaponPropCell("f") — F triggers the 10016 fly prop like the
// original bottom prop bar.
function useCarryShortcut() {
  unlockSound();
  if (!canStageAttack()) return false;
  if (!game.canCarry) {
    showToast(game.pve ? '本回合的飞机已用完' : '在技能选择中获得飞机后可使用', { alert: true, duration: 2000 });
    return false;
  }
  if (game.toggleCarry()) {
    // SOURCE: WeaponPropBar.__itemClicked() 播放 008，再调用 _self.useFly()。
    sound.play('select');
    // SOURCE: useFlyImp() -> useItem(10016) -> GamePlayer.doUseItemAnimation() 播 039。
    // 取消选中不进入这个生效分支，和原版一致。
    if (game.carryArmed) sound.play('carry');
    showToast(game.carryArmed
      ? '飞行已就绪：下一发是传送弹，落到哪里你就飞到哪里'
      : '已取消飞行', { duration: 2200 });
    lastFrame = performance.now();
    return true;
  }
  return false;
}

// 发射的一次性锁：松手后 0.5s 内不再接受新的蓄力，防止卡顿后连点把同一发
// 变成多次提交（服务端也会拒，但客户端不该把无效操作发出去）。
let fireLockUntil = 0;

function beginPlayerCharge() {
  unlockSound();
  if (!game || game.phase !== 'player') return false;
  if (game.charging) return false;
  if (performance.now() < fireLockUntil) return false;
  if (input?.isMovementHeld()) {
    showToast('先松开移动键，再按住发射蓄力', { alert: true, duration: 2000 });
    return false;
  }
  if (!game.startCharge()) return false;
  sound.startChargeLoop();
  lastFrame = performance.now();
  return true;
}

function releasePlayerCharge() {
  if (!game?.charging) return false;
  const success = game.releaseCharge();
  if (success) {
    fireLockUntil = performance.now() + 500;
    input?.cancelAll('shot');
  }
  // 松手：SOURCE EnergyView.as:222–226 stop("020") + play("019")——持续音停止、
  // 原版 019 确认声播一次；炮弹出膛仍由 fire 事件播放武器专属音效。
  sound.stopChargeLoop();
  if (success) sound.play('charge-release');
  lastFrame = performance.now();
  return success;
}

function cancelPlayerCharge() {
  game?.cancelCharge();
  // 取消 / 失焦 / 切后台 / 回合结束都清理蓄力音源。
  sound.stopChargeLoop();
  lastFrame = performance.now();
}

function setupInput() {
  input = new InputController({
    root: els.app,
    fireButton: els.fire,
    moveButtons: [els.left, els.right],
    aimButtons: [els.up, els.down],
    angleScrubSurface: document.querySelector('.joy-center'),
    canAcceptInput: () => !!game && !paused && game.phase === 'player'
      && els.modal.hidden && els.rotateNotice.hidden && els.weaponPicker.hidden
      && (!els.pauseMenu || els.pauseMenu.hidden),
    onChargeStart: beginPlayerCharge,
    onChargeRelease: releasePlayerCharge,
    onChargeCancel: cancelPlayerCharge,
    onSkillSlot: useSkillSlot,
    onPowShortcut: usePowShortcut,
    onCarryShortcut: useCarryShortcut,
    onHealShortcut: useHeal,
    onUserGesture: unlockSound,
    // 调角连点已改为「input 排队 + 帧循环每帧限量消费」（见 applyPlayerControls），
    // 这里不再直接改角度，否则卡顿恢复后仍会一次性补跳。
    onAngleTap: () => {},
    onAngleScrub: (pixels) => {
      if (!game || paused || game.phase !== 'player' || game.charging) return;
      game.setAngle(pixels * CONTROLS.angleDragPerPixel);
    },
    onAbort: cancelPlayerCharge,
  });
  input.bind();
}

function minimapLayout() {
  const scale = MINIMAP_HEIGHT / WORLD.height;
  const mapW = WORLD.width * scale;
  return {
    scale,
    mapW,
    mapH: MINIMAP_HEIGHT,
    ox: (MINIMAP_WIDTH - mapW) / 2,
    oy: 0,
  };
}

function buildMinimapBase(back, fore) {
  const canvas = document.createElement('canvas');
  canvas.width = MINIMAP_WIDTH;
  canvas.height = MINIMAP_HEIGHT;
  const ctx = canvas.getContext('2d');
  const { scale, mapW, mapH, ox, oy } = minimapLayout();
  const tileW = back.naturalWidth || back.width;
  const tileH = back.naturalHeight || back.height;

  ctx.fillStyle = '#082e3d';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, oy, mapW, mapH);
  ctx.clip();
  const tileCount = Math.ceil(WORLD.width / tileW);
  for (let i = 0; i < tileCount; i += 1) {
    const x = i * tileW;
    ctx.save();
    if (i % 2 === 1) {
      ctx.translate(ox + (x + tileW) * scale, oy);
      ctx.scale(-1, 1);
    } else {
      ctx.translate(ox + x * scale, oy);
    }
    ctx.drawImage(back, 0, 0, tileW, tileH, 0, 0, tileW * scale, mapH);
    ctx.restore();
  }
  if (fore) {
    const foreW = fore.naturalWidth || fore.width;
    const foreH = fore.naturalHeight || fore.height;
    ctx.globalAlpha = 0.9;
    if (WORLD.width <= WORLD.sourceWidth) {
      ctx.drawImage(fore, 0, 0, foreW, foreH, ox, oy, mapW, mapH);
    } else {
      const halfW = mapW / 2;
      ctx.drawImage(fore, 0, 0, foreW, foreH, ox, oy, halfW, mapH);
      ctx.save();
      ctx.translate(ox + mapW, oy);
      ctx.scale(-1, 1);
      ctx.drawImage(fore, 0, 0, foreW, foreH, 0, 0, halfW, mapH);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  const shade = ctx.createLinearGradient(0, oy, 0, oy + mapH);
  shade.addColorStop(0, 'rgba(3,20,29,0.08)');
  shade.addColorStop(1, 'rgba(2,16,23,0.34)');
  ctx.fillStyle = shade;
  ctx.fillRect(ox, oy, mapW, mapH);
  // Thin map edge, baked into the cached layer so drag redraws stay cheap.
  ctx.strokeStyle = 'rgba(170, 231, 243, 0.18)';
  ctx.lineWidth = 1;
  ctx.strokeRect(ox + 0.5, oy + 0.5, mapW - 1, mapH - 1);
  return canvas;
}

/**
 * Draw the camera viewport frame. The frame is the viewport rectangle projected
 * with the same uniform scale as the map, so its width/height ratio equals the
 * main canvas viewport ratio at every zoom and after every resize.
 */
function drawMinimapFrame(ctx, geom, withShadow) {
  if (!view) return;
  const { scale, ox, oy } = geom;
  const rawW = view.viewW * scale;
  const rawH = view.viewH * scale;
  const grow = Math.max(1, MINIMAP_MIN_FRAME / Math.max(0.001, rawW), MINIMAP_MIN_FRAME / Math.max(0.001, rawH));
  const w = rawW * grow;
  const h = rawH * grow;
  const cx = ox + (view.worldLeft + view.viewW / 2) * scale;
  const cy = oy + (view.worldTop + view.viewH / 2) * scale;
  ctx.save();
  ctx.strokeStyle = 'rgba(244, 254, 255, 0.94)';
  ctx.lineWidth = 1.6;
  if (withShadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 3;
  }
  ctx.strokeRect(cx - w / 2 + 0.8, cy - h / 2 + 0.8, Math.max(1, w - 1.6), Math.max(1, h - 1.6));
  ctx.restore();
}

function drawMinimapActors(ctx, geom) {
  const { scale, ox, oy } = geom;
  for (const actor of game.actors) {
    if (!actor?.alive) continue;
    const x = ox + (actor.renderX ?? actor.x) * scale;
    const y = oy + (actor.renderY ?? actor.y) * scale;
    ctx.save();
    ctx.fillStyle = actor.index === 0 ? '#56e0d2' : '#ffad66';
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.arc(x, y, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  if (game.shot) {
    const x = ox + (game.shot.renderX ?? game.shot.x) * scale;
    const y = oy + (game.shot.renderY ?? game.shot.y) * scale;
    ctx.save();
    ctx.fillStyle = '#ffe07b';
    ctx.shadowColor = '#ffe07b';
    ctx.shadowBlur = 7;
    ctx.beginPath();
    ctx.arc(x, y, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/** Full minimap redraw: cached scene + dots + shadowed frame (~30 Hz). */
function drawMinimap() {
  if (!minimapBase || !game || !view) return;
  const ctx = els.minimap.getContext('2d');
  const geom = minimapLayout();
  ctx.clearRect(0, 0, MINIMAP_WIDTH, MINIMAP_HEIGHT);
  ctx.drawImage(minimapBase, 0, 0);
  drawMinimapActors(ctx, geom);
  drawMinimapFrame(ctx, geom, true);
}

/**
 * Drag redraw: only the cached scene plus the viewport frame, skipping the
 * glow/shadow strokes and the actor decorations. This runs every animation
 * frame while a pointer is held so the frame tracks the finger 1:1.
 */
function drawMinimapFast() {
  if (!minimapBase || !game || !view) return;
  const ctx = els.minimap.getContext('2d');
  const geom = minimapLayout();
  ctx.clearRect(0, 0, MINIMAP_WIDTH, MINIMAP_HEIGHT);
  ctx.drawImage(minimapBase, 0, 0);
  drawMinimapFrame(ctx, geom, false);
}

function setupMinimap() {
  const wrap = els.minimapWrap;
  const localPoint = (event) => {
    const rect = wrap.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / rect.width * MINIMAP_WIDTH,
      y: (event.clientY - rect.top) / rect.height * MINIMAP_HEIGHT,
    };
  };
  wrap.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (!game || game.phase === 'flight') return;
    event.preventDefault();
    const p = localPoint(event);
    minimapDrag = { id: event.pointerId, lastX: p.x, lastY: p.y };
    // Snap camera writes while the pointer is held; see Camera.beginDrag().
    camera?.beginDrag();
    wrap.classList.add('dragging');
    try { wrap.setPointerCapture(event.pointerId); } catch { /* no-op */ }
  });
  wrap.addEventListener('pointermove', (event) => {
    if (!minimapDrag || event.pointerId !== minimapDrag.id) return;
    event.preventDefault();
    const p = localPoint(event);
    const dx = p.x - minimapDrag.lastX;
    const dy = p.y - minimapDrag.lastY;
    minimapDrag.lastX = p.x;
    minimapDrag.lastY = p.y;
    // Uniform world scale: the same pixels-per-world-unit in both axes.
    const { scale } = minimapLayout();
    camera?.panBy(-dx / scale, -dy / scale);
    lastFrame = performance.now();
  });
  const end = (event) => {
    if (!minimapDrag || event.pointerId !== minimapDrag.id) return;
    minimapDrag = null;
    camera?.endDrag();
    wrap.classList.remove('dragging');
    // Restore the glow decorations once the finger is up.
    drawMinimap();
  };
  wrap.addEventListener('pointerup', end);
  wrap.addEventListener('pointercancel', end);
  wrap.addEventListener('lostpointercapture', end);
  els.recenter.addEventListener('click', () => {
    camera?.clearPan();
    els.recenter.blur();
    lastFrame = performance.now();
    showToast('镜头已回到战场', { duration: 1400 });
  });
}

function setupEvents() {
  els.skillDraftChoices.addEventListener('click', (event) => {
    const button = event.target.closest('[data-draft-index]');
    if (!button || button.disabled) return;
    const reroll = button.hasAttribute('data-draft-reroll');
    if (game?.submitDraftChoice({ index: Number(button.dataset.draftIndex), skill: button.dataset.skillId, reroll })) {
      sound.play('008');
    }
  });
  els.draftInventoryItems.addEventListener('click', (event) => {
    const button = event.target.closest('[data-draft-skill]');
    if (!button || !canStageAttack() || !game.useDraftSkill(button.dataset.draftSkill)) return;
    sound.play('select');
  });
  els.help.addEventListener('click', openHelp);
  els.heal.addEventListener('click', (event) => {
    if (event.detail === 0) return;
    useHeal();
    if (document.activeElement === els.heal) els.heal.blur();
  });
  for (const button of document.querySelectorAll('.skill-button[data-skill]')) {
    button.addEventListener('click', () => {
      const id = button.dataset.skill;
      const success = useSkillSlot(SKILL_SLOTS.indexOf(id));
      if (document.activeElement === button) button.blur();
      if (success) lastFrame = performance.now();
    });
  }
  els.weaponButton.addEventListener('click', (event) => {
    if (event.detail === 0) return;
    openWeaponPicker();
    els.weaponButton.blur();
  });
  const armCarryButton = () => {
    if (!game || game.carryArmed || els.carryButton.disabled) return;
    // 和 F 键共用同一条路径：008 按键音 + 039 道具生效音，避免两条入口漂移。
    useCarryShortcut();
    els.carryButton.blur();
  };
  els.carryButton?.addEventListener('click', armCarryButton);
  els.carryButton?.addEventListener('pointerup', (event) => {
    // 蓄力时第二根手指的点按可能没有合成 click。
    if (event.pointerType === 'touch' && !event.isPrimary
      && els.carryButton.contains(document.elementFromPoint(event.clientX, event.clientY))) armCarryButton();
  });
  els.weaponConfirm.addEventListener('click', () => confirmWeaponChoice());
  els.weaponGrid.addEventListener('click', (event) => {
    const option = event.target.closest('.weapon-option');
    if (!option) return;
    selectedWeaponId = option.dataset.weapon;
    paintWeaponPicker();
  });
  els.pow.addEventListener('click', (event) => {
    if (event.detail === 0) return;
    usePowShortcut();
    if (document.activeElement === els.pow) els.pow.blur();
  });
  els.restart.addEventListener('click', () => { restartMatch(); els.restart.blur(); });
  els.pause?.addEventListener('click', () => { togglePauseMenu(); els.pause.blur(); });
  els.pauseResume?.addEventListener('click', () => { resumeFromPause(); });
  $('pauseRestart').addEventListener('click', restartMatch);
  els.pauseQuit?.addEventListener('click', () => { quitBattleFromPause(); });
  els.fullscreen.addEventListener('click', async () => { await toggleFullscreen(); els.fullscreen.blur(); });
  els.displayTipClose.addEventListener('click', () => { hideDisplayTip(); els.displayTipClose.blur(); });
  els.modalClose.addEventListener('click', closeModal);
  els.modal.addEventListener('click', (event) => {
    if (event.target === els.modal && modalMode !== 'result') closeModal();
  });
  els.modalAction.addEventListener('click', () => {
    if (modalMode === 'result') quitBattleFromPause();
    else closeModal();
  });
  els.rotateFull.addEventListener('click', async () => {
    await toggleFullscreen();
    if (window.innerWidth > window.innerHeight) els.rotateNotice.hidden = true;
    paused = scenePaused();
    els.rotateFull.blur();
    scheduleLayout();
  });
  els.rotateDismiss.addEventListener('click', () => {
    portraitDismissed = true;
    syncOrientationNotice();
    els.rotateDismiss.blur();
    scheduleLayout();
  });
  els.timerToggle.addEventListener('click', () => {
    if (!game) return;
    const next = !game.showCountdown;
    game.setCountdown(next, BATTLE.countdownSeconds);
    els.timerToggle.setAttribute('aria-pressed', String(next));
    els.timerToggle.setAttribute('aria-label', next ? '关闭练习倒计时' : '开启练习倒计时');
    els.timerToggle.blur();
    showToast(next
      ? `练习计时已开 · ${BATTLE.countdownSeconds}s，只显示不自动出手`
      : '练习计时已关 · 单机练习不催你出手', { duration: 2400 });
  });
  els.sound.addEventListener('click', async () => {
    const next = !sound.enabled;
    const enabled = await sound.setEnabled(next);
    syncSoundButton();
    if (enabled) {
      if (game?.charging) sound.startChargeLoop();
      sound.play('select');
      showToast('音效已开启', { duration: 1900 });
    } else if (!next) {
      showToast('音效已关闭 · 蓄力与发射不受影响', { duration: 1700 });
    }
    els.sound.blur();
  });

  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!els.modal.hidden && modalMode !== 'result') {
      event.preventDefault();
      closeModal();
      return;
    }
    // SOURCE: 原版 ESC 打开系统菜单；这里同一键位在「暂停菜单」与「继续」之间切换。
    if (els.pauseMenu && !els.pauseMenu.hidden) {
      event.preventDefault();
      resumeFromPause();
      return;
    }
    if (els.pauseMenu && els.modal.hidden && els.weaponPicker.hidden) {
      event.preventDefault();
      openPauseMenu();
    }
  });
  const handleViewportChange = () => {
    syncOrientationNotice();
    scheduleLayout();
  };
  window.addEventListener('resize', handleViewportChange);
  window.addEventListener('orientationchange', () => {
    input?.cancelAll('orientationchange');
    hideDisplayTip();
    portraitDismissed = false;
    syncOrientationNotice();
    scheduleLayout();
    window.setTimeout(scheduleLayout, 260);
    window.setTimeout(scheduleLayout, 700);
  });
  window.visualViewport?.addEventListener('resize', handleViewportChange);
  window.visualViewport?.addEventListener('scroll', scheduleLayout);
  const handleFullscreenChange = () => {
    input?.cancelAll('fullscreenchange');
    updateFullscreenUI();
    syncOrientationNotice();
    scheduleLayout();
    window.setTimeout(scheduleLayout, 220);
  };
  document.addEventListener('fullscreenchange', handleFullscreenChange);
  document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
  updateFullscreenUI();
  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(scheduleLayout);
    observer.observe(els.app);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      input?.cancelAll('visibility');
      sound.stopDraftCountdown();
    } else lastFrame = performance.now();
  });
  window.addEventListener('blur', () => input?.cancelAll('window-blur'));
  document.addEventListener('dragstart', (event) => event.preventDefault());
}

function actorScreenRect(actor) {
  if (!view) return null;
  const artW = COMBAT.characterFrameWidth * COMBAT.characterScale;
  const artH = COMBAT.characterFrameHeight * COMBAT.characterScale;
  const p = projectPoint(view, actor.x - artW / 2, actor.y - artH - 8);
  return {
    x: p.x,
    y: p.y,
    width: artW * view.zoom,
    height: (artH + 8) * view.zoom,
    centerX: projectPoint(view, actor.x, actor.y - artH / 2).x,
    centerY: projectPoint(view, actor.x, actor.y - artH / 2).y,
  };
}

function battleSnapshot({ solveRecommendation = false } = {}) {
  if (!game) return null;
  const metrics = game.metrics();
  const cached = game.recommendationCache;
  const recommendation = solveRecommendation
    ? game.recommendation()
    : (cached?.key === game.recommendationKey() ? cached.value : null);
  return {
    phase: game.phase,
    time: game.time,
    round: game.round,
    turn: game.turn,
    winner: game.winner,
    wind: { value: game.wind.value, target: game.wind.target },
    angle: game.angle,
    force: game.force,
    chargeElapsed: game.chargeElapsed,
    charging: game.charging,
    selectedSkill: game.selectedSkill,
    selectedBuffs: [...(game.selectedBuffs || [])],
    skillUses: { ...game.skillUses },
    skillDraft: game.skillDraft,
    draftInventory: { ...game.draftInventory },
    ballSkill: game.ballSkill,
    guided: game.guided,
    weapon: game.weapon,
    enemyWeapon: game.enemyWeapon,
    weapons: game.weapons,
    poses: game.actors.map((actor) => renderer?.poseForActor?.(game, actor) ?? null),
    angleMin: game.angleMin,
    angleMax: game.angleMax,
    weaponLocked: (game.stats?.playerShots ?? 0) > 0,
    powSelected: game.powSelected,
    carryArmed: game.carryArmed,
    canCarry: game.canCarry,
    energy: game.energy,
    stamina: Number.isFinite(game.stamina) ? game.stamina : '∞',
    showCountdown: game.showCountdown,
    countdown: game.countdown,
    recommendation,
    actors: game.actors.map((actor) => ({
      id: actor.id, x: actor.x, y: actor.y, hp: actor.hp, maxHp: actor.maxHp, alive: actor.alive,
      renderX: actor.renderX, renderY: actor.renderY, tombY: actor.tombY,
      frostTurns: actor.frostTurns, hiddenTurns: actor.hiddenTurns, noHole: actor.noHole,
      facing: actor.facing, walkDirection: actor.walkDirection, slope: actor.slope,
      vy: actor.vy, falling: actor.falling, grounded: actor.grounded,
      fireTimer: actor.fireTimer, hurtTimer: actor.hurtTimer,
      tombAge: actor.tombAge ?? 0,
    })),
    lastPower: game.lastPower,
    lastPowerPct: game.lastPower != null ? Math.round(game.lastPower / PHYSICS.forceMax * 100) : null,
    deputyWeapon: game.deputyWeapon, healsRemaining: game.healsRemaining, canHeal: game.canHeal(),
    shots: (game.shots || []).map((shot) => ({
      x: shot.x, y: shot.y, renderX: shot.renderX, renderY: shot.renderY,
      vx: shot.vx, vy: shot.vy, owner: shot.owner, direction: shot.direction,
      alive: shot.alive, resolved: shot.resolved, impact: shot.impact,
      slot: shot.slot, shells: shot.shells, skill: shot.skill, weapon: shot.weapon, age: shot.age,
      pow: shot.pow, elevation: shot.elevation, force: shot.force,
    })),
    shot: game.shot ? {
      x: game.shot.x, y: game.shot.y, renderX: game.shot.renderX, renderY: game.shot.renderY,
      vx: game.shot.vx, vy: game.shot.vy, owner: game.shot.owner, direction: game.shot.direction,
      pow: game.shot.pow, shells: game.shot.shells, slot: game.shot.slot,
      weapon: game.shot.weapon, craterArt: game.shot.craterArt,
      blastRadius: game.shot.blastRadius, boostPercent: game.shot.boostPercent,
      carry: game.shot.carry,
    } : null,
    stats: { ...game.stats },
    lastImpact: game.lastImpact,
    lastPlayerSummary: game.lastPlayerSummary,
    playerVolley: game.playerVolley ? {
      from: { ...game.playerVolley.from },
      impacts: game.playerVolley.impacts.map((impact) => ({ ...impact })),
      skill: game.playerVolley.skill,
      pow: game.playerVolley.pow,
      force: game.playerVolley.force,
      angle: game.playerVolley.angle,
      shells: game.playerVolley.shells,
    } : null,
    metrics,
    modalOpen: !els.modal.hidden,
    rotateOpen: !els.rotateNotice.hidden,
    paused,
    layout: { ...layout },
    mapId: battleMapId || currentMapId,
    world: { width: WORLD.width, height: WORLD.height, chunkSize: WORLD.chunkSize },
    terrain: terrain ? { chunks: terrain.chunks.length, craters: terrain.craters.length, dirtyChunks: terrain.dirtyChunks.size } : null,
    camera: view ? {
      left: view.left, top: view.top, scale: view.scale, zoom: view.zoom,
      viewW: view.viewW, viewH: view.viewH, worldLeft: view.worldLeft, worldTop: view.worldTop,
      cameraX: view.cameraX, cameraY: view.cameraY, allowSky: view.allowSky, allowWide: view.allowWide,
    } : null,
    effectiveCameraMode: cameraMode,
    manualPan: camera?.hasManualPan() ?? false,
    hints: renderer?.hintBoxes ? renderer.hintBoxes.map((hint) => ({ ...hint })) : [],
    audio: sound.debug(),
  };
}

function developerScene() {
  if (!els.fatal.hidden) return 'error';
  if (!els.loading.classList.contains('is-hidden')) return 'loading';
  if ($('ddtServerLayer')?.hidden === false) {
    if ($('roomMapPicker')?.hidden === false) return 'map-picker';
    return $('ddtForge')?.hidden === false ? 'forge' : 'room';
  }
  if (!els.modal.hidden) return modalMode === 'result' ? 'settlement' : 'help';
  if (!els.skillDraft.hidden) return 'skill-pick';
  if (!els.pauseMenu.hidden) return 'paused';
  if (!els.rotateNotice.hidden) return 'portrait';
  return battleActive ? 'battle' : 'room';
}

function developerLiveText() {
  const scene = developerScene();
  if (scene === 'loading') return `加载中 · ${$('loadPct').textContent}`;
  if (scene === 'battle' && game) {
    const note = angleNoteText(game.angle, aimFacing(game.player, game.enemy));
    return `第 ${game.round} 回合 · ${phaseLabel()} · ${note} ${formatAngle(game.angle)}° · ${els.forcePct.textContent}%`;
  }
  return {
    error: '载入失败', 'map-picker': '房间选图', forge: '铁匠铺', room: '对战房间',
    settlement: '游戏结算', help: '操作说明', paused: '已暂停', portrait: '竖屏预览', 'skill-pick': '技能选择',
  }[scene] ?? '战斗';
}

function developerSnapshot() {
  const scene = developerScene();
  const room = dataApi.room;
  const loadout = window.__GUNNY_ROOM_UI__?.getLoadout?.()
    ?? (room ? { mapId: room.mapId, weaponId: room.equipped?.weaponId } : null);
  return {
    version: 1,
    capturedAt: new Date().toISOString(),
    buildVersion: BUILD_VERSION,
    mode: dataApi.isServer() ? 'server' : 'offline',
    scene,
    mapId: battleMapId ?? loadout?.mapId ?? currentMapId,
    room: loadout,
    loading: scene === 'loading' ? {
      percent: Number($('loadBarTrack').getAttribute('aria-valuenow')),
      label: $('loadStep').textContent,
    } : null,
    viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
    battle: battleSnapshot(),
    hud: game ? {
      angle: els.angle.textContent,
      direction: els.angleNote.textContent,
      dialRotation: uiCache.dialRotation,
      previousDialRotation: lastDialRotation,
      forcePct: els.forcePct.textContent,
      recommendation: els.recommendText.textContent,
      aimStatus: els.aimStatus.textContent,
    } : null,
    craters: terrain?.craters.map(({ x, y, artId, kind }) => ({ x, y, artId, kind })) ?? [],
    result: scene === 'settlement' ? {
      summary: $('rewardSum')?.textContent ?? null,
      cards: Array.from(document.querySelectorAll('#cardsRow .result-card.is-flipped'), (card) => ({
        index: Number(card.dataset.card),
        picked: card.classList.contains('is-picked'),
        label: card.getAttribute('aria-label'),
      })),
    } : null,
    performance: battleActive ? perfSnapshot() : null,
    error: game?.connectionError || window.__GUNNY_BATTLE_ERROR__ || window.__GUNNY_BOOT_ERROR__ || null,
  };
}

function exposeTestApi() {
  if (!isTest) return;
  window.__GUNNY_TEST__ = {
    resourceUsage: () => ({
      ...(battleMedia?.stats() || { images: 0, rgbaBytes: 0 }),
      terrainChunks: terrain?.chunks.length || 0,
      scenePixels: els.canvas.width * els.canvas.height,
      minimapPixels: minimapBase ? minimapBase.width * minimapBase.height : 0,
      searchWorker: !!window.__GUNNY_SEARCH__,
      localMatch: !!window.__GUNNY_ENGINE__?.match,
      resultCards: document.querySelectorAll('#cardsRow .result-card').length,
    }),
    // 飞行弹三份原版特效帧是否加载完成（落点光柱 / 人物传送 / 出手轨迹）。
    flyArt: () => ({
      blast: renderer?.images?.explosions?.['3']?.frames?.length || 0,
      teleport: renderer?.images?.teleport?.frames?.length || 0,
      shoot: renderer?.images?.shoot?.carry ? 1 : 0,
      teleportEffects: game?.effects?.teleports?.length || 0,
      blastEffects: (game?.effects?.booms || []).filter((b) => b.art === '3').length,
    }),
    // 性能录制专用的轻量状态：snapshot() 会同步求一次完整推荐，不能放在
    // rAF 轮询里，否则测试探针本身就制造长任务并污染 Chrome Performance。
    combatState() {
      if (!game) return null;
      return {
        phase: game.phase,
        winner: game.winner,
        selectedSkill: game.selectedSkill,
        powSelected: game.powSelected,
        playerShots: game.stats?.playerShots || 0,
      };
    },
    /** 战斗连接诊断：验收脚本用，正式游戏不读取。 */
    netState() {
      if (!game) return null;
      return {
        connected: game.connected,
        error: game.connectionError,
        received: game._stateReceived,
        applied: game._stateApplied,
        superseded: game._stateSuperseded,
        pending: !!game._pendingState,
        sourceReadyState: game._source?.readyState ?? null,
      };
    },
    snapshot: () => battleSnapshot({ solveRecommendation: true }),
    config: { CONTROLS, PHYSICS, COMBAT, WORLD, AI, BATTLE, TERRAIN, VIEW },
    showResultForTest: (data) => showResult(data),
    layout: () => ({ ...layout }),
    controlRects() {
      const selectors = ['#left', '#right', '#up', '#down', '#fire', '#pow', '#heal', '#weaponButton', '#skillExtra2', '#skillScatter', '#skillExtra1', '#skillBoost50', '#skillBoost40', '#skillBoost30', '#skillBoost20', '#skillBoost10',
        '#joystick', '#angle', '#windValue', '#minimap', '#minimapWrap', '#recenter', '#controls', '#topbar', '#fullscreen', '#timerToggle',
        '#sound', '#help', '#restart', '#powerText', '#chargeTrack', '#statHp', '#statStamina', '#statEnergy',
        '.battle-hud', '.utilities', '.minimap-panel', '.skill-rail', '.power-panel', '.fire-cluster'];
      const rects = Object.fromEntries(selectors.map((selector) => {
        const rect = document.querySelector(selector)?.getBoundingClientRect();
        return [selector, rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom } : null];
      }));
      if (game && view) {
        rects.actors = game.actors.map((actor) => actorScreenRect(actor));
      }
      return rects;
    },
    firePlayer(angle, force) {
      if (!game || game.phase !== 'player') return false;
      return game.fire(0, angle, force);
    },
    aimAndFirePlayer() {
      if (!game || game.phase !== 'player') return null;
      const plan = solvePerfect({
        shooter: game.player,
        target: game.enemy,
        wind: game.wind.value,
        terrain: game.terrain,
        angleMin: game.angleMin,
        angleMax: game.angleMax,
      });
      const ok = game.fire(0, plan.angle, plan.force);
      return { ok, angle: plan.angle, force: plan.force, expectedDistance: plan.expected.closest };
    },
    solveShot() {
      if (!game) return null;
      return solvePerfect({
        shooter: game.player,
        target: game.enemy,
        wind: game.wind.value,
        terrain: game.terrain,
        angleMin: game.angleMin,
        angleMax: game.angleMax,
      });
    },
    recommendation: () => game?.recommendation() ?? null,
    /** 测试钩子：当前正在播放的原版命中爆炸（blastOutMovie）实例。 */
    booms: () => (game?.effects?.booms || []).map((b) => ({ art: b.art, age: b.age })),
    /** 测试钩子：已装载的爆炸帧数（按 BombPartical 分组）。 */
    explosionFrames: () => Object.fromEntries(
      Object.entries(renderer?.images?.explosions || {}).map(([k, v]) => [k, v.frames?.length || 0]),
    ),
    chargeForceAt: (seconds) => game?.forceForElapsed(seconds) ?? null,
    force: () => game?.force ?? null,
    charging: () => !!game?.charging,
    audioReady: () => sound.ready(),
    audioPlay: (name, weapon = null, pow = false, carry = false) => { sound.play(name, weapon, false, pow, carry); },
    /** 第二项验收：进入战斗才加载完整地图资源。 */
    enterBattle: (id) => enterBattle(id),
    battleState: () => ({
      active: battleActive, entering: battleEntering, mapId: battleMapId,
      error: window.__GUNNY_BATTLE_ERROR__ || '', retry: !!battleRetry,
      terrainLoaded: !!terrain, rendererLoaded: !!renderer, gameReady: !!game,
    }),
    retryBattle: () => battleRetry?.(),
    // SOURCE: SimpleBomb.BombImp emits damage + critical separately. This
    // test-only hook replays one WASM event and lets the browser rendering of
    // a critical / the result cards be asserted deterministically.
    debugEvent(type, data) {
      if (!game || typeof game._applyGameEvent !== 'function') return false;
      game._applyGameEvent({ type, data });
      return true;
    },
    effects() {
      if (!game) return null;
      return {
        floats: game.effects.floats.map((f) => ({ text: f.text, color: f.color, size: f.size || 22 })),
        shake: game.effects.shake,
        flash: game.effects.flash,
      };
    },
    setWind(value, target = Math.round(value * 10)) {
      if (!game) return;
      game.setWind(value, target);
    },
    setHp(index, hp) {
      if (!game) return;
      game.setHp(index, hp);
      uiCache.hp[index] = null;
      uiCache.healLabel = null;
    },
    setAngle(value) {
      if (!game || game.phase !== 'player' || game.charging) return false;
      return game.setAngleAbsolute(value);
    },
    setEnergy(value) {
      if (!game) return;
      game.setEnergy(value);
    },
    setStamina(value) {
      if (!game) return;
      game.setStamina(value);
    },
    setCountdown(enabled, seconds = BATTLE.countdownSeconds) {
      if (!game) return;
      game.setCountdown(enabled, seconds);
      els.timerToggle.setAttribute('aria-pressed', String(game.showCountdown));
    },
    selectSkill(id) {
      const slot = SKILL_SLOTS.indexOf(id);
      return slot >= 0 ? useSkillSlot(slot) : false;
    },
    selectWeapon(id) {
      if (!game) return false;
      const ok = game.selectWeapon(id);
      if (ok) {
        selectedWeaponId = id;
        if (!els.weaponPicker.hidden) closeWeaponPicker();
      }
      return ok;
    },
    openWeaponPicker() {
      return openWeaponPicker({ force: true });
    },
    togglePow() {
      return game?.togglePow() ?? false;
    },
    toggleCarry() {
      return game?.toggleCarry() ?? false;
    },
    heal() {
      if (!game?.canHeal()) return false;
      return game.healPlayer();
    },
    // 预览走权威路径（engine/physics.js simulateShot：0.04s 固定步长、整数截断、
    // 3px 扫描、6×6 炮弹框），碰撞用客户端同一张位图的精确 6×6 探测。
    simulate(angle, force, { wind = game?.wind.value ?? 0, index = 0, includePath = false } = {}) {
      if (!game) return null;
      const shooter = game.actors[index];
      const target = game.actors[1 - index];
      const direction = Math.sign(target.x - shooter.x) || 1;
      const muzzle = engineMuzzlePoint(shooter, angle, direction);
      return engineSimulateShot(muzzle.x, muzzle.y, angle, force, direction, wind, target, game.terrain, PHYSICS.maxFlightSeconds, includePath);
    },
    terrainSolid: (x, y) => !!game?.terrain.isSolid(x, y),
    terrainAlpha: (x, y) => game?.terrain.alphaAt(x, y) ?? null,
    terrainDisplayAlpha: (x, y) => game?.terrain.displayAlphaAt(x, y) ?? null,
    terrainMaskHash: () => game?.terrain.maskHash() ?? null,
    terrainDisplaySync: () => game?.terrain.verifyDisplaySync() ?? null,
    terrainSegmentHit: (x0, y0, x1, y1) => {
      if (!game) return null;
      return segmentTerrainHit(x0, y0, x1, y1, game.terrain, 2, 2.5);
    },
    // UI-path recommendation (worker-backed on the static build): returns the
    // cached value for the current aim, null while a solve is in flight.
    requestRecommendation: () => game?.requestRecommendation() ?? null,
    recommendationPending: () => !!game?.recommendationPending(),
    searchWorkerReady: () => !!window.__GUNNY_SEARCH__?.ready?.(),
    terrainInfo: () => game?.terrain.info() ?? null,
    terrainCraters: () => game?.terrain.craters.length ?? 0,
    terrainCraterRecords: () => (game?.terrain.craters ?? []).map((c) => ({ ...c })),
    lastCraterRemoved: () => game?.lastCraterRemoved ?? null,
    carveAt(x, y, kind = 'medium') {
      if (!game) return null;
      return game.carveAt(x, y, kind);
    },
    camera: {
      clearPan: () => camera?.clearPan(),
      panBy: (x, y) => camera?.panBy(x, y),
      hasPan: () => camera?.hasManualPan() ?? false,
    },
    shotRecordScreen() {
      if (!game?.playerVolley || !view) return null;
      const record = game.playerVolley;
      const project = (point) => projectPoint(view, point.x, point.y);
      return {
        world: {
          from: { ...record.from },
          impacts: record.impacts.map((impact) => ({ ...impact })),
        },
        screen: {
          from: project(record.from),
          impacts: record.impacts.map((impact) => project(impact)),
        },
      };
    },
    minimapInfo() {
      if (!game || !view) return null;
      const { scale, mapW, mapH, ox, oy } = minimapLayout();
      const toX = (x) => ox + x * scale;
      const toY = (y) => oy + y * scale;
      return {
        mapW,
        mapH,
        mapX: ox,
        mapY: oy,
        actors: game.actors.map((actor) => ({ x: toX(actor.x), y: toY(actor.y) })),
        // Same uniform projection as the drawing path, so callers can verify
        // the frame ratio against the live camera viewport.
        frame: {
          left: toX(view.worldLeft),
          top: toY(view.worldTop),
          right: toX(view.worldLeft + view.viewW),
          bottom: toY(view.worldTop + view.viewH),
          ratio: view.viewW / view.viewH,
        },
      };
    },
    audioDebug: () => sound.debug(),
    audioReset: () => sound.resetMeter(),
    audioEnable: () => sound.setEnabled(true),
    // Live deduct config per skill slot (mirrors engine/match.js's cost read).
    skillCosts: () => Object.fromEntries(SKILL_SLOTS.map((id) => [id, BATTLE.skillDefs[id]?.staminaCost || 0])),
    restart: restartMatch,
    modal: {
      close: closeModal,
      help: openHelp,
    },
    setPosition(actorIndex, x) {
      if (!game) return;
      game.setPosition(actorIndex, x);
    },
    isSolid: (x, y) => !!game?.terrain.isSolid(x, y),
    fullscreen: { active: isFullscreenActive, toggle: toggleFullscreen },
    ready: true,
  };
}

/**
 * Opt-in cheat dashboard (?cheat=1).
 * It only appears behind an explicit query flag and uses the existing debug
 * energy command. Static WASM is the intended target; HTTP needs -debug.
 */
function setupCheatPanel() {
  if (document.getElementById('cheatDock')) return;
  const style = document.createElement('style');
  style.id = 'cheatStyles';
  style.textContent = `
    .cheat-dock { position: fixed; right: 10px; top: 64px; z-index: 90; font: 12px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .cheat-toggle { display: block; margin-left: auto; padding: 6px 10px; border: 1px solid rgba(79,209,255,.55); border-radius: 8px; background: rgba(5,25,38,.92); color: #9fe9ff; cursor: pointer; box-shadow: 0 4px 16px rgba(0,0,0,.35); }
    .cheat-panel { width: 226px; margin-top: 6px; padding: 10px; border: 1px solid rgba(79,209,255,.45); border-radius: 10px; background: rgba(4,20,30,.96); color: #eaf6ff; box-shadow: 0 10px 30px rgba(0,0,0,.5); }
    .cheat-panel[hidden] { display: none; }
    .cheat-panel header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; color: #9fe9ff; }
    .cheat-panel header button { border: 0; background: transparent; color: #9fc7d6; font-size: 16px; line-height: 1; cursor: pointer; }
    .cheat-line { display: flex; justify-content: space-between; gap: 8px; margin: 5px 0; }
    .cheat-line b { color: #ffd36a; font-weight: 600; }
    .cheat-panel .cheat-action { display: block; width: 100%; margin-top: 8px; padding: 8px; border: 1px solid rgba(79,209,255,.45); border-radius: 7px; background: #15506a; color: #fff; cursor: pointer; }
    .cheat-panel .cheat-action.secondary { background: transparent; color: #9fc7d6; }
    .cheat-panel .cheat-action:disabled { opacity: .45; cursor: not-allowed; }
    .cheat-status { margin: 8px 0 0; color: #9fc7d6; font-size: 11px; line-height: 1.45; }
    @media (max-width: 700px) { .cheat-dock { top: 52px; right: 6px; } .cheat-panel { width: 198px; } }
  `;
  document.head.append(style);

  const dock = document.createElement('div');
  dock.id = 'cheatDock';
  dock.className = 'cheat-dock';
  dock.innerHTML = `
    <button type="button" class="cheat-toggle" data-cheat-toggle aria-expanded="false" aria-controls="cheatPanel">⚡ 外挂看板</button>
    <section class="cheat-panel" id="cheatPanel" data-cheat-panel hidden aria-label="外挂看板">
      <header><strong>战斗看板</strong><button type="button" data-cheat-close aria-label="关闭">×</button></header>
      <div class="cheat-line"><span>能量</span><b data-cheat-energy>0%</b></div>
      <div class="cheat-line"><span>POW</span><b data-cheat-pow>未选中</b></div>
      <div class="cheat-line"><span>阶段</span><b data-cheat-phase>—</b></div>
      <button type="button" class="cheat-action" data-cheat-arm>能量拉满并选中 POW</button>
      <button type="button" class="cheat-action secondary" data-cheat-cancel>取消 POW</button>
      <p class="cheat-status" data-cheat-status>仅 ?cheat=1 可见；静态版可直接使用。</p>
    </section>
  `;
  document.body.append(dock);

  const toggle = dock.querySelector('[data-cheat-toggle]');
  const panel = dock.querySelector('[data-cheat-panel]');
  const energyEl = dock.querySelector('[data-cheat-energy]');
  const powEl = dock.querySelector('[data-cheat-pow]');
  const phaseEl = dock.querySelector('[data-cheat-phase]');
  const statusEl = dock.querySelector('[data-cheat-status]');
  const armBtn = dock.querySelector('[data-cheat-arm]');
  const cancelBtn = dock.querySelector('[data-cheat-cancel]');
  let timer = 0;

  function refresh() {
    if (!game) return;
    energyEl.textContent = `${Math.round(game.energy)}%`;
    powEl.textContent = game.powSelected ? '已选中' : '未选中';
    phaseEl.textContent = game.phase;
    const canAct = game.phase === 'player' && !game.charging;
    armBtn.disabled = !canAct;
    cancelBtn.disabled = !game.powSelected;
  }

  function setStatus(text) { statusEl.textContent = text; }

  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) {
      refresh();
      if (!timer) timer = window.setInterval(refresh, 250);
    } else if (timer) {
      window.clearInterval(timer);
      timer = 0;
    }
  }

  toggle.addEventListener('click', () => setOpen(panel.hidden));
  dock.querySelector('[data-cheat-close]').addEventListener('click', () => setOpen(false));
  armBtn.addEventListener('click', () => {
    if (!game) return;
    if (game.phase !== 'player' || game.charging) {
      setStatus('只能在你自己的回合、未蓄力时使用。');
      refresh();
      return;
    }
    game.setEnergy(BATTLE.energyMax);
    if (!game.powSelected) game.togglePow();
    if (dataApi.isServer() && !dataApi.config?.debug) {
      setStatus('服务端调试请使用 npm run start:debug。');
    } else {
      setStatus('能量已拉满并选中 POW；现在按住发射键开炮。');
    }
    refresh();
  });
  cancelBtn.addEventListener('click', () => {
    if (game?.powSelected) game.togglePow();
    setStatus('已取消 POW 选中。');
    refresh();
  });

  setOpen(false);
  if (dataApi.isServer()) {
    setStatus('服务端调试请使用 npm run start:debug。');
  }
}

/** 是否正在进入战斗（防止「进入战场」/「开始战斗」连点重复加载）。 */
let battleEntering = false;
/** 进入战斗失败后的重试回调（由失败的那次 enterBattle 注入）。 */
let battleRetry = null;

function setBattleHud(visible) {
  els.app.classList.toggle('has-battle-assets', visible);
  for (const image of document.querySelectorAll('[data-battle-src]')) {
    if (!visible) image.removeAttribute('src');
    else if (!image.hasAttribute('src')) image.src = image.dataset.battleSrc;
  }
}

/**
 * 玩家明确进入战斗时才加载选中地图的完整资源：前景 fore.webp、背景 back.jpg、
 * 碰撞 map.gz（本地引擎）、以及战斗所需地图配置。资源全部就绪、game.ready() 后
 * 才启动帧循环与开局计时。失败保留重试入口，不静默吞错。
 *
 * 两种模式的房间都从这里开战。同步 URL，
 * 避免重载时提前拉取默认地图或上一次选中的地图。URL 的 ?map= 仍同步到选中
 * 地图（replaceState，不重载），让 standalone-api 的碰撞加载读到正确 id。
 */
async function enterBattle(mapId, {
  wantWeaponPicker = false, weaponId = null, dungeonId = null, stageId = null, skinId = null,
  startServerBattle = null, battleId = null,
} = {}) {
  if (battleEntering) return false;
  if (battleActive) return true;
  battleEntering = true;
  battleRetry = () => enterBattle(mapId, { wantWeaponPicker, weaponId, dungeonId, stageId, skinId, startServerBattle, battleId });
  const id = String(mapId);
  const loadoutWeapon = String(weaponId || selectedWeaponId);
  // 本局冻结：房间后续切换不影响已开战角色；PvE 转场不传时沿用本局选择。
  if (skinId != null) activeSkinId = normalizeSkinId(skinId);

  const controller = new AbortController();
  battleLoad = controller;
  const { signal } = controller;
  let pendingTerrain = null;
  pveContext = dungeonId ? { dungeonId, stageId: stageId || firstPveStage(dungeonId)?.id || null } : null;
  battleMapId = id;
  const t0 = performance.now();
  try {
    window.__GUNNY_BATTLE_ERROR__ = '';
    prepareLoadingScreen();
    setBattleHud(true);
    // 房间进战斗的加载页：压低当前（房间）音轨，资源就绪后交给战斗音轨。
    sound.enterBattleLoading();
    sound.beginBattle(loadoutWeapon);
    preloadTurnCue();
    if (!dungeonId) {
      for (const src of DRAFT_DIGITS) new Image().src = src;
    }
    setLoadProgress(6);
    matchId = newMatchId();
    // 同步 URL 但不重载：standalone-api 的 boot() 从 ?map/?dungeon/?stage 读权威规则。
    const url = new URL(location.href);
    url.searchParams.set('map', id);
    if (pveContext) {
      url.searchParams.set('dungeon', pveContext.dungeonId);
      url.searchParams.set('stage', pveContext.stageId || '');
    } else {
      url.searchParams.delete('dungeon');
      url.searchParams.delete('stage');
    }
    history.replaceState(null, '', url.toString());

    const [{ createBattleMedia }, { Renderer }, { loadImage, Terrain }] = await Promise.all([
      import('./battle-assets.js?v=79'), import('./renderer.js?v=80'), import('./terrain.js?v=77'),
    ]);
    signal.throwIfAborted();
    battleMedia ??= createBattleMedia(loadoutWeapon, activeSkinId);
    const media = battleMedia.ready;
    const loadTerrain = Terrain.load({
      foregroundUrl: `assets/map-${id}-fore.webp`, craterArt: media.then((value) => value.craterArt), signal,
    }).then((value) => {
      if (signal.aborted) {
        value.dispose();
        signal.throwIfAborted();
      }
      pendingTerrain = value;
    });
    const [{ images: battleImages }, back] = await Promise.all([
      media, loadImage(`assets/map-${id}-back.jpg`, signal), loadTerrain,
    ]);
    signal.throwIfAborted();
    activeSkinId = battleImages.skinId;
    const portrait = els.playerPortrait;
    portrait.onerror = () => {
      portrait.onerror = null;
      portrait.src = skinAssets('default').portrait;
    };
    const portraitUrl = skinAssets(activeSkinId).portrait;
    if (portrait.getAttribute('src') !== portraitUrl) portrait.src = portraitUrl;
    setLoadProgress(72);
    terrain = pendingTerrain;
    pendingTerrain = null;
    renderer = new Renderer({
      canvas: els.canvas,
      terrain,
      images: { back, ...battleImages },
    });
    minimapBase = buildMinimapBase(back, terrain.sourceImage);
    camera = new Camera();
    const lowPower = window.matchMedia?.('(pointer: coarse)').matches
      || Math.min(window.innerWidth, window.innerHeight) < 520;
    setLoadProgress(86);
    // Earlier room snapshots can be valid for a different map. Start the
    // authoritative battle after preloading, then wait for this exact scene.
    const activeBattleId = startServerBattle ? await startServerBattle() : battleId;
    signal.throwIfAborted();
    const expectedScene = activeBattleId ? {
      battleId: activeBattleId, mapId: id, dungeonId, stageId: pveContext?.stageId ?? null,
    } : null;
    game = new RemoteMatch({ terrain, onEvent: handleEvent, lowPower, expectedScene });
    // 碰撞数据解压 + 引擎初始化 + 首帧快照，全部就绪后才开局。
    await game.ready();
    signal.throwIfAborted();
    // 个人房间选中的武器在开局前落到权威引擎（等价于原版 slot 6 主武器
    // 随 GAME_START 下发后再 RoomLoadingState → GameView）。必须在玩家
    // 出手前完成，否则这一局用的是默认武器。
    if (loadoutWeapon && game.weapon !== loadoutWeapon) game.selectWeapon(loadoutWeapon);
    setLoadProgress(96);

    // 服务端战斗复用弹道推荐 Worker（后台启动，权威弹道仍在服务端）。
    const currentGame = game;
    if (dataApi.isServer() && !window.__GUNNY_SEARCH__) {
      void import('./recommendation-client.js?v=77')
        .then(({ startRecommendationWorker }) => startRecommendationWorker({
          mapId: id, signal, isCurrent: () => game === currentGame,
          getCraters: () => terrain?.craters || [],
        }))
        .catch((error) => { if (!signal.aborted) console.warn('recommendation worker unavailable', error); });
    }

    const minimapTitle = document.querySelector('.minimap-title');
    const mapLabel = pveMapLabel(id) || getMap(id);
    if (minimapTitle) minimapTitle.textContent = mapLabel?.name || '';
    battleActive = true;
    booted = true;
    measureLayout();
    selectedWeaponId = game.weapon || selectedWeaponId;
    // 新一局从「未暂停」开始：清掉上一局残留的暂停层。
    if (els.pauseMenu) els.pauseMenu.hidden = true;
    syncPauseButton();
    setLoadProgress(100);
    sound.exitBattleLoading();
    hideLoadingScreen();
    lastFrame = performance.now();
    battleFrame = requestAnimationFrame(frame);
    if (wantWeaponPicker) openWeaponPicker({ force: true });
    battleRetry = null;
    if (window.__GUNNY_BATTLE_LOAD_MS__) window.__GUNNY_BATTLE_LOAD_MS__(Math.round(performance.now() - t0));
    return true;
  } catch (error) {
    if (signal.aborted) return false;
    window.__GUNNY_BATTLE_ERROR__ = error?.stack || String(error);
    console.error('进入战斗失败', error);
    sound.exitBattleLoading();
    hideLoadingScreen();
    showToast(`地图 ${pveMapLabel(id)?.name || getMap(id)?.name || id} 加载失败，请重试`, { alert: true, duration: 5000 });
    releaseBattle('load-error');
    return false;
  } finally {
    pendingTerrain?.dispose();
    if (battleLoad === controller) battleEntering = false;
  }
}

/* ---------- 横屏加载过场 ----------
 * 只呈现真实资源进度；提示原文固定，不加额外等待。
 * 服务端版仍直接进房，站点版资源就绪后沿用既有过场隐藏。 */
const loadUi = {
  bar: null, pct: null, track: null, cycle: 0,
};

function setLoadProgress(percent) {
  const p = Math.max(0, Math.min(100, Math.round(percent)));
  if (loadUi.bar) loadUi.bar.style.width = `${p}%`;
  if (loadUi.pct) loadUi.pct.textContent = `${p}%`;
  if (loadUi.track) loadUi.track.setAttribute('aria-valuenow', String(p));
}

function hideLoadingScreen() {
  const el = document.getElementById('loading');
  if (!el || el.classList.contains('is-leaving')) return;
  const cycle = loadUi.cycle;
  const finish = () => {
    if (cycle !== loadUi.cycle || el.classList.contains('is-leaving')) return;
    el.classList.add('is-leaving');
    window.setTimeout(() => { if (cycle === loadUi.cycle) el.classList.add('is-hidden'); }, 420);
  };
  // 真实资源还没解码完就先别淡出，否则用户只会看到一张空白加载页。
  // 这里只等图片本身，不设任何人为最短展示时长。
  const art = el.querySelector('.load-manga');
  if (art && !art.complete) {
    art.addEventListener('load', finish, { once: true });
    art.addEventListener('error', finish, { once: true });
  } else finish();
}

function prepareLoadingScreen() {
  const el = document.getElementById('loading');
  if (!el) return false;
  loadUi.cycle += 1;
  // 加载页不分模式：同一套 JS，所有入口都先显示这张横屏页，再按真实
  // 资源进度淡出。HTML 里默认可见，这里只做兜底与进度控件绑定。
  el.classList.remove('is-hidden');
  el.classList.remove('is-leaving');
  loadUi.bar = document.getElementById('loadBar');
  loadUi.pct = document.getElementById('loadPct');
  loadUi.track = document.getElementById('loadBarTrack');
  setLoadProgress(6);
  return true;
}

export async function boot() {
  try {
    if (params.has('skin')) activeSkinId = normalizeSkinId(params.get('skin'));
    if (params.has('weapon') && WEAPON_DEFS[params.get('weapon')]) selectedWeaponId = params.get('weapon');
    setViewportVariables();
    setupDeveloperMode({
      readLive: developerLiveText,
      readSnapshot: developerSnapshot,
      getCanvas: () => (battleActive && view ? els.canvas : null),
    });
    // 不再按 isServer() 分流：无论连不连房间服务，都显示同一张加载页，
    // 走同一条真实资源进度，加载完自动淡出。数据接口怎么走都不影响
    // 进游戏时看到什么。
    prepareLoadingScreen();
    syncSoundButton();
    setLoadProgress(8);
    if (els.buildVersion) els.buildVersion.textContent = `v${BUILD_VERSION}`;
    // 房间首屏不加载任何战斗逐帧图、炮弹、完整地图或 NPC：那批八武器形态
    // 共约 253 个文件 / 1.37 MB 全部移到 enterBattle，按当前配装取子集。
    const minimapTitle = document.querySelector('.minimap-title');
    if (minimapTitle) minimapTitle.textContent = currentMap.name;
    setLoadProgress(24);
    setupInput();
    setupEvents();
    setupMinimap();
    exposeTestApi();
    if (isCheat) setupCheatPanel();
    syncOrientationNotice();
    paintWallet();
    els.weaponPicker.hidden = true;
    // 进度不到 100 就先淡出加载页，会在房间木框/座位/武器图标/地图预览还没
    // 解码完时露出只有文字的绿底房间。initServerMode 现在会等房间首屏素材
    // 全部解码成功后才 showLayer 并 resolve，所以 100% 与隐藏加载页都推到
    // 它之后，加载页淡出时房间已一次性完整可见。
    const { initServerMode } = await import('./server-mode.js?v=80');
    await initServerMode();
    sound.exitBattleLoading();
    setLoadProgress(100);
    hideLoadingScreen();
  } catch (error) {
    showRoomLoadError(error);
  }
}

function showRoomLoadError(error) {
  window.__GUNNY_BOOT_ERROR__ = error?.stack || String(error);
  console.error(error);
  sound.exitBattleLoading();
  hideLoadingScreen();
  els.fatal.hidden = false;
  els.fatalText.textContent = `${error.message || error}。请确认通过 HTTP 服务打开，且 assets 目录完整。`;
  $('fatalRetry').onclick = () => location.reload();
}

// 服务端版 UI 层通过钩子复用现有结算界面、钱包绘制与音效实现，
// 不复制第二套前端；站点版（offline）不会加载 UI 层，行为完全不变。
window.__GUNNY_HOOKS__ = {
  showResult,
  showRoomLoadError,
  releaseBattle,
  paintWallet,
  restartMatch,
  showToast,
  /** 房间「开始战斗」：资源就绪后才开局计时。 */
  enterBattle: (mapId, options) => enterBattle(mapId, options),
  battleState: () => ({ active: battleActive, entering: battleEntering, mapId: battleMapId,
    weaponId: game?.weapon || null,
    error: window.__GUNNY_BATTLE_ERROR__ || '', retry: !!battleRetry }),
  retryBattle: () => battleRetry?.(),
  playSound: (name, weapon = null, pow = false, carry = false) => sound.play(name, weapon, false, pow, carry),
  /** 原版按场景切换 BGM；战前加载无独立音乐，只用同一条 loop 压低音量。 */
  audioScene: (scene, mapId = null) => sound.setScene(scene, mapId),
  audioPause: () => sound.pauseBgm(),
  audioResume: () => sound.resumeBgm(),
  audioVolume: (value) => sound.setBgmVolume(value),
  audioRelease: () => sound.releaseBgm(),
  audioDebug: () => sound.debug(),
};
