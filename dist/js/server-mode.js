/**
 * 服务端版 UI 层：个人房间、房间内铁匠铺、战后九宫格翻牌接入。
 *
 * 这不是第二套前端：战斗画面、HUD、Canvas 渲染、手机横屏控件全部沿用
 * 现有 dist/ 站点版。本文件只叠加房间/铁匠铺覆盖层，并把结算翻牌切到
 * 统一数据访问接口 dataApi 的 server 实现。
 *
 * 素材说明：
 *  - 房间背景 / 角色 / 地图框 / 结算卡片：均为仓库已导出的原版 room.swf、
 *    gameover.swf 素材（dist/assets/ui/、dist/assets/map-*-thumb.jpg）。
 *  - 铁匠铺：阶段 9 起使用旧版对照库 store.swf 导出的原版红金色素材
 *    （dist/assets/forge/），按 store.xml 的 Strengthpoint0..5 点位摆放
 *    **真实 DOM 槽位**，支持点选 / 拖放，背景图不覆盖任何交互。
 *    阶段 10 起统一采用「原版素材 + 单机自定义强化规则」(SIMPLE_LOCAL_V1)：
 *    +0 ~ +12、每次 1 颗真强化石 + 100×目标等级金币、成功率 100%、
 *    基础伤害 = 未强化基础伤害 × (1 + 0.10 × 强化等级)。
 *    界面 / 素材 / 动画 / 音效来自原版，强化算法不是原版强化算法；
 *    1/2 号强化石槽、3 神恩符槽、4 幸运符槽在单机规则下置灰禁用。
 */
import { dataApi } from './data-api.js?v=53';
import { BUILD_VERSION } from './config.js?v=76';
import { MAPS, getMap, DEFAULT_MAP_ID } from './maps.js?v=53';
import { GUARDIAN_ANGEL, WEAPON_ORDER, WEAPON_DEFS, COUNTDOWN_SECONDS, PLAYER_NAME } from './engine/constants.js?v=80';
import { loadSave } from './save.js?v=53';
import { enableBonusDraw, openCardBag } from './bonus-cards.js?v=65';
import {
  PVE_DUNGEONS, PVE_DUNGEON_ID, firstPveStage, nextPveStage,
} from './engine/pve.js?v=76';
import { skinAssets, normalizeSkinId } from './skins.js?v=4';

const SKIN_KEY = 'boomboom.skin.v1';
function readSkinId() {
  try { return normalizeSkinId(JSON.parse(localStorage.getItem(SKIN_KEY) || '""')); }
  catch { return 'default'; }
}
function writeSkinId(id) {
  const next = normalizeSkinId(id);
  localStorage.setItem(SKIN_KEY, JSON.stringify(next));
  return next;
}

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

const state = {
  layer: null,
  room: null,
  forge: null,
  currentBattleId: null,
  /** 当前房间选中的副本；普通对战为 null。回房后保留，用于失败重试。 */
  activeDungeonId: null,
  selectedForgeWeapon: null,
  selectedForgeItem: '',
  /** 原版 StoreBag 槽位 0/1/2 强化石、3 神恩符、4 幸运符、5 待强化装备。 */
  forgeSlots: [null, null, null, null, null, null],
  activeSlot: null,
  forgeResult: null,
  cardTimer: 0,
  forgeOpen: false,
};

function esc(text) {
  return String(text ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function fmt(n) { return Number(n || 0).toLocaleString('zh-CN'); }

function stoneTotal(wallet) {
  return (wallet?.items || []).reduce((sum, i) => sum + Number(i.quantity || 0), 0);
}

/**
 * 运行时仅有的八把武器（四个形态 × 两个家族），图标来自
 * boom_img/inetpub/wwwroot/Resource/image/arm/<Pic>/1/icon.png（78×78）。
 * 旧武器与翻牌奖励武器不会出现在这里。
 */
const ROOM_WEAPON_ICONS = new Set([
  'stelevision-1', 'stelevision-2', 'stelevision-3', 'stelevision-4',
  'sbrick-1', 'sbrick-2', 'sbrick-3', 'sbrick-4',
]);

/** 形态标签：八项都是独立武器，不再是「同一把武器换外观」。 */
const FORM_LABEL = {
  'stelevision-1': '普通形态', 'stelevision-2': '形态Ⅱ', 'stelevision-3': '形态Ⅲ', 'stelevision-4': '形态Ⅳ',
  'sbrick-1': '普通形态', 'sbrick-2': '形态Ⅱ', 'sbrick-3': '形态Ⅲ', 'sbrick-4': '形态Ⅳ',
};

/**
 * 地图列表使用轻量缩略图，房间大预览单独加载当前地图的 WebP。
 */
function mapThumbOf(id) {
  const key = String(id ?? '');
  return /^\d+$/.test(key) ? `assets/map-${key}-thumb.jpg` : '';
}
/** 房间武器格图标：服务端下发的原版 icon.png 路径；没有该武器图就不显示。 */
function weaponIconOf(w) {
  const id = String(w?.weaponId || '');
  if (w?.icon) return w.icon;
  return ROOM_WEAPON_ICONS.has(id) ? `assets/weapon-${id}.png` : '';
}

// ---------------------------------------------------------------- 离线个人房间
/**
 * SOURCE: StateManager.isExitRoom() + TakeOutCardController.setState()
 * 结算回房时目标 state 是 MATCH_ROOM/CHALLENGE_ROOM，isExitRoom() 返回 false，
 * 因此 RoomManager.current 不 reset —— 地图与房间设置完整保留到下一局。
 * 静态站没有服务端，这里用 localStorage 扮演同一份「RoomManager.current」。
 *
 * SOURCE: RoomInfo.mapId 的 setter 派发 RoomEvent.MAP_CHANGED；
 * BaseRoomView.checkCanStartGame() 检查 slot 6 主武器后才 sendGameStart()。
 * 因此离线房间同样把「选中地图 + 当前武器」作为唯一持久状态。
 */
const LOCAL_ROOM_KEY = 'boomboom.local-room.v1';
const isLocalRoom = () => !dataApi.isServer();

function readLocalRoom() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(LOCAL_ROOM_KEY) || '{}') || {}; } catch { /* 首次进入 */ }
  const mapId = MAPS.some((m) => m.id === String(saved.mapId)) ? String(saved.mapId) : DEFAULT_MAP_ID;
  const weaponId = WEAPON_ORDER.includes(saved.weaponId) ? saved.weaponId : 'sbrick-1';
  const save = loadSave();
  const map = getMap(mapId);
  return {
    mapId,
    mapName: map?.name || '',
    playerName: PLAYER_NAME,
    deputyWeapon: GUARDIAN_ANGEL,
    wallet: { coins: Number(save?.coins || 0), items: [{ quantity: Number(save?.stones || 0) }] },
    maps: MAPS.map((m) => ({ ...m })),
    weapons: WEAPON_ORDER.map((id) => ({
      id,
      weaponId: id,
      label: WEAPON_DEFS[id]?.label || id,
      level: 0,
      icon: `assets/weapon-${id}.png`,
      normalBallId: WEAPON_DEFS[id]?.ballId || '',
      specialBallId: WEAPON_DEFS[id]?.specialBallId || '',
      equipped: id === weaponId,
    })),
    equipped: {
      weaponId,
      label: WEAPON_DEFS[weaponId]?.label || weaponId,
      level: 0,
      attackPrecise: 0,
      attack: 0,
    },
    bot: { label: '弱机器人', angle: 45, force: 70, attackScale: 1 },
    pendingReward: null,
    lastResult: null,
  };
}

/** 写回「RoomManager.current」后重新派生整份房间视图，保证武器高亮同步。 */
function persistLocalRoom(patch) {
  const cur = readLocalRoom();
  const next = { mapId: cur.mapId, weaponId: cur.equipped.weaponId, ...patch };
  try { localStorage.setItem(LOCAL_ROOM_KEY, JSON.stringify(next)); } catch { /* 隐私模式 */ }
  return readLocalRoom();
}

/** 顶部钱包 chip 始终显示服务端余额（刷新/重启后一致）。 */
export function paintWalletChips(wallet) {
  if (!wallet) return;
  const coins = $('walletCoins');
  const stones = $('walletStones');
  const coinCount = Number(wallet.coins || 0);
  const stoneCount = stoneTotal(wallet);
  if (coins) coins.textContent = fmt(coinCount);
  if (stones) stones.textContent = fmt(stoneCount);
  $('walletCoinsChip')?.setAttribute('aria-label', `金币 ${coinCount}`);
  $('walletStonesChip')?.setAttribute('aria-label', `材料 ${stoneCount}`);
  dataApi.wallet = wallet;
}

function buildLayer() {
  const layer = document.createElement('div');
  layer.id = 'ddtServerLayer';
  layer.className = 'ddt-layer';
  layer.hidden = true;
  layer.innerHTML = `
    <!-- 经典对战房间：布局按 Gunny room.xml 组件坐标。
         素材为 room.swf 经 FFDec 导出（dist/assets/room/），越南语文案已擦除并改为中文 DOM。
         全部原有 id / data-action 保留，房间/铁匠铺/战斗的数据流不变。 -->
    <section class="ddt-room room-classic" id="ddtRoom" aria-label="对战房间">
      <div class="room-frame"></div>
      <div class="room-shell"></div>
      <!-- 左上角客户端版本号：房间层盖住了战斗界面的 #buildVersion，这里单独
           复刻一份，与站点版同一版本号，进房/战斗中始终可见。 -->
      <span id="ddtBuildVersion" class="ddt-build-version" title="客户端版本">v${BUILD_VERSION}</span>

      <!-- 左侧 2×2 玩家位（room.xml: asset.room.roomBg 408×425；
           MatchRoomView.initTileList SimpleTileList(2) + 4×RoomPlayerItem） -->
      <div class="room-seats">
        <div class="room-seat is-host">
          <img class="room-seat-bg" src="assets/room/seat-red.png?v=37" alt="">
          <div class="room-seat-avatar"><img id="ddtSkinFigure" alt=""></div>
          <div class="room-skin-picker" id="ddtSkinPicker" role="group" aria-label="选择角色">
            <button type="button" class="room-skin-btn is-active" data-action="skin" data-skin="default">默认</button>
            <button type="button" class="room-skin-btn" data-action="skin" data-skin="22">22</button>
            <button type="button" class="room-skin-btn" data-action="skin" data-skin="33">33</button>
          </div>
          <div class="room-seat-name" id="ddtPlayerName">${PLAYER_NAME}</div>
          <div class="room-seat-equip" id="ddtEquipped"></div>
          <span class="room-seat-host" title="房主">房主</span>
          <img class="room-seat-signal" src="assets/room/signal-green.png?v=37" alt="">
        </div>
        <div class="room-seat">
          <img class="room-seat-bg" src="assets/room/seat-open.png?v=37" alt="">
          <span class="room-seat-caption">空位</span>
        </div>
        <div class="room-seat">
          <img class="room-seat-bg" src="assets/room/seat-open.png?v=37" alt="">
          <span class="room-seat-caption">空位</span>
        </div>
        <div class="room-seat">
          <img class="room-seat-bg" src="assets/room/seat-open.png?v=37" alt="">
          <span class="room-seat-caption">空位</span>
        </div>
      </div>

      <div class="room-match">
        <img class="room-match-art" src="assets/room/match-preview.png?v=37" alt="战斗预告">
        <div class="room-match-state"><b>单人对战</b><span>玩家对电脑</span></div>
      </div>

      <!-- 右上：房间号 / 频道 / 标语（roomIDText / roomChanelNameText / roomNameText） -->
      <div class="room-head">
        <div class="room-head-title">对战房间</div>
      </div>

      <!-- 右侧道具栏：RoomRightPropViewBGAsset 244×414（room.xml x=762 y=15）
           副武器 / 战斗道具箱 2×4 格 / 观战标题 -->
      <div class="room-props">
        <img class="room-props-bg" src="assets/room/right-props.png?v=37" alt="">
        <div class="room-props-title t1">副武器</div>
        <div class="room-deputy" id="ddtDeputyWeapon" hidden>
          <span class="room-deputy-mark" aria-hidden="true">✚</span>
          <span><strong></strong><small></small></span>
        </div>
        <div class="room-props-title t2">战斗道具箱</div>
        <div class="room-cells-8" id="ddtWeaponList"></div>
        <div class="room-props-title t3">观战</div>
      </div>

      <!-- 观战位：ViewerBgLeft/Middle/Right 170×50 + ViewerClose（room.xml 798,367） -->
      <div class="room-viewer">
        <img class="v-l" src="assets/room/viewer-l.png?v=37" alt="">
        <span class="v-m"></span>
        <img class="v-r" src="assets/room/viewer-r.png?v=37" alt="">
        <img class="v-close" src="assets/room/viewer-close.png" alt="观战位空缺">
      </div>

      <div class="room-actions">
        <button class="room-start" type="button" data-action="start-battle">
          <span class="room-start-label">开始战斗</span>
        </button>
        <div class="room-pve-controls">
          <select id="roomDungeon" aria-label="选择单人副本">
            ${Object.values(PVE_DUNGEONS).map((dungeon) =>
              `<option value="${dungeon.id}">${dungeon.label} · ${dungeon.subtitle.split(' · ')[0]}</option>`).join('')}
          </select>
          <button class="room-pve" type="button" data-action="start-pve">进入副本</button>
        </div>
        <button class="room-cards ddt-btn ddt-btn-continue" type="button"
                data-action="continue-cards" hidden>继续翻牌</button>
      </div>

      <section class="room-chat" aria-label="备战记录">
        <h3>备战记录</h3><ol id="roomHistory" aria-live="polite"></ol>
      </section>

      <!-- 中下房间信息：roomSmallMapPanelBgAsset 244×119（room.xml x=505 y=425）
           缩略图走原版 image/map/{id}/samll_map.png；齿轮 → 选择地图 -->
      <div class="room-mapinfo">
        <div class="room-mapinfo-title">战场地图</div>
        <div class="room-map-thumb">
          <img id="roomMapThumb" alt="当前地图">
        </div>
        <span class="room-map-badge">全部</span>
        <div class="room-map-name" id="roomMapName">随机地图</div>
        <span class="room-map-set" aria-hidden="true">选地图</span>
        <button class="room-map-select" type="button" data-action="toggle-map-picker" aria-label="选择地图"></button>
        <span class="room-map-trait" id="roomMapTrait"></span>
        <!-- 原版 roomGoldText (room.xml x=190 y=361) 对应房间钱包 -->
        <div class="ddt-wallet" id="ddtWallet"></div>
      </div>
      <!-- 房间内选地图弹窗：对齐原版 ChallengeChooseMapView（challengeRoom.xml 610×512）
           顶部：房间模式 / 回合时间 / 选择地图标题 + 关闭按钮；
           中部左：4 列 BaseMapItem 网格（130×49 卡片 + 143×62 选中框，缩略图铺满、卡片无文字）；
           中部右：地图名图 / 大预览 / 描述；底部：确定按钮。 -->
      <div class="room-map-picker" id="roomMapPicker" hidden>
        <div class="cmp-frame">
          <div class="cmp-head">
            <div class="cmp-titles">
              <b class="cmp-mode">房间模式</b>
              <b class="cmp-choosemap">选择地图</b>
            </div>
            <div class="cmp-round">每回合 ${COUNTDOWN_SECONDS} 秒</div>
            <button type="button" class="cmp-close" data-action="close-map-picker" aria-label="关闭地图选择"></button>
          </div>
          <div class="cmp-preview">
            <div class="cmp-preview-img"><img id="cmpPreviewImg" alt="地图预览"></div>
            <div class="cmp-preview-side">
              <div class="cmp-preview-name" id="cmpPreviewName"></div>
              <div class="cmp-preview-desc" id="cmpPreviewDesc"></div>
            </div>
          </div>
          <div class="cmp-mapwrap"><div class="ddt-map-grid" id="ddtMapGrid"></div></div>
          <div class="cmp-foot"><button type="button" class="cmp-ok" data-action="close-map-picker">确定</button></div>
        </div>
      </div>

      <div class="room-footbar">
        <button class="room-tool is-action" type="button" data-action="open-card-bag">
          <img src="assets/room/tool-bag.png?v=37" alt="">背包</button>
        <button class="room-tool is-action" type="button" data-action="open-forge" title="打开铁匠铺" ${isLocalRoom() ? 'hidden' : ''}>
          <img src="assets/room/tool-bag.png?v=37" alt="">铁匠铺</button>
      </div>

      <p class="ddt-status room-status" id="ddtStatus"></p>
    </section>

    <section class="ddt-forge" id="ddtForge" aria-label="铁匠铺" hidden>
      <div class="ddt-forge-frame" data-asset-slot="forge-panel">
        <header class="ddt-forge-head">
          <div><h2>铁匠铺 · 武器强化</h2>
            <p class="ddt-asset-note">原版 store.swf 红金色素材 · 槽位/按钮为真实可交互 DOM · 当前为「原版素材 + 单机自定义强化规则」，<b>不是原版强化算法</b></p></div>
          <div class="ddt-forge-head-actions">
            <button class="ddt-btn ddt-btn-ghost" type="button" data-action="forge-volume" data-volume="0.12">音量 低</button>
            <button class="ddt-btn ddt-btn-ghost" type="button" data-action="forge-volume" data-volume="0.22">音量 中</button>
            <button class="ddt-btn ddt-btn-ghost" type="button" data-action="forge-volume" data-volume="0">静音</button>
            <button class="ddt-btn ddt-btn-ghost" type="button" data-action="close-forge">关闭，返回房间</button>
          </div>
        </header>
        <div class="ddt-forge-rule-top" id="ddtForgeRuleTop"></div>
        <div class="ddt-forge-body">
          <div class="ddt-strength-stage" id="ddtStrengthStage">
            <img class="ddt-strength-bg" data-src="assets/forge/store-strength-bg.jpg?v=53" alt="原版强化台背景" draggable="false">
            <div class="ddt-strength-cells" id="ddtStrengthCells"></div>
            <div class="ddt-success-rate" id="ddtSuccessRate"></div>
            <button class="ddt-strength-btn" type="button" data-action="strengthen" id="ddtStrengthBtn"
                    aria-label="确认强化" title="确认强化（原版 store.StrengthBtn）">
              <img data-src="assets/forge/btn-strength.png?v=53" alt="">
            </button>
            <div class="ddt-forge-result-art" id="ddtForgeResultArt" hidden></div>
          </div>
          <aside class="ddt-forge-side">
            <div class="ddt-forge-col">
              <h3><img data-src="assets/forge/tab-equip.png?v=53" alt="">装备栏（点击放入 5 号槽）</h3>
              <div class="ddt-forge-weapons" id="ddtForgeWeapons"></div>
            </div>
            <div class="ddt-forge-col">
              <h3><img data-src="assets/forge/tab-prop.png?v=53" alt="">道具栏（点击放入选中槽 / 拖到槽位）</h3>
              <div class="ddt-forge-bag" id="ddtForgeBag"></div>
            </div>
            <div class="ddt-forge-col ddt-forge-detail">
              <h3>强化预览</h3>
              <div id="ddtForgeDetail"></div>
              <div class="ddt-forge-rule" id="ddtForgeRule"></div>
            </div>
          </aside>
        </div>
        <p class="ddt-forge-result" id="ddtForgeResult"></p>
      </div>
    </section>
  `;
  document.body.appendChild(layer);
  state.layer = layer;
  layer.addEventListener('click', onLayerClick);
  // 原版 StoreDragInArea / DragManager 的拖放语义保留，但交付规则每次只需 1 颗强化石：
  // 只有 0 号强化石槽与 5 号装备槽接受拖放，其余槽位及符咒/合成石一律拒绝。
  layer.addEventListener('dragstart', (event) => {
    const item = event.target.closest('[data-action="forge-bag-item"], [data-action="forge-weapon"]');
    if (!item || item.disabled) { event.preventDefault(); return; }
    const payload = item.dataset.action === 'forge-weapon'
      ? { kind: 'weapon', key: item.dataset.weapon }
      : { kind: item.dataset.kind, key: item.dataset.item };
    if (payload.kind !== 'strength-stone' && payload.kind !== 'weapon') {
      event.preventDefault(); return;
    }
    event.dataTransfer.setData('text/plain', JSON.stringify(payload));
    event.dataTransfer.effectAllowed = 'move';
  });
  layer.addEventListener('dragover', (event) => {
    const slot = event.target.closest('.ddt-slot');
    if (!slot || slot.disabled) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    slot.classList.add('is-drop-target');
  });
  layer.addEventListener('dragleave', (event) => {
    event.target.closest('.ddt-slot')?.classList.remove('is-drop-target');
  });
  layer.addEventListener('drop', (event) => {
    const slotEl = event.target.closest('.ddt-slot');
    if (!slotEl || slotEl.disabled) return;
    event.preventDefault();
    slotEl.classList.remove('is-drop-target');
    let payload;
    try { payload = JSON.parse(event.dataTransfer.getData('text/plain')); } catch { return; }
    const index = Number(slotEl.dataset.slot);
    const def = SLOT_LAYOUT[index];
    if (!def?.enabled || def.kind !== payload.kind) {
      setStatus('该槽位已禁用或道具类型不匹配（当前单机规则每次只需 1 颗真强化石）', true);
      return;
    }
    state.forgeSlots[index] = payload.key;
    state.activeSlot = null;
    if (payload.kind === 'weapon') state.selectedForgeWeapon = payload.key;
    renderForge(state.forge);
    setStatus(`已拖入 ${def.label}：${payload.key}`);
  });

  fitRoom();
  window.addEventListener('resize', fitRoom);
}

/** 原版房间舞台约 1000×600，此处为 1000×690；按视口等比缩放保证完整可见。 */
function fitRoom() {
  const el = $('ddtRoom');
  if (!el || !el.classList.contains('room-classic')) return;
  const scale = Math.min(1, (window.innerWidth - 24) / 1000, (window.innerHeight - 24) / 690);
  el.style.setProperty('--room-scale', String(Math.max(0.28, scale)));
}

function renderRoom(room) {
  if (!room) return;
  const previous = state.room;
  state.room = room;
  const history = $('roomHistory');
  const record = (message) => {
    const entry = document.createElement('li');
    entry.textContent = message;
    history.append(entry);
    if (history.children.length > 4) history.firstElementChild.remove();
  };
  if (!history.childElementCount) record('已进入对战房间');
  if (previous && room.mapId !== previous.mapId) record(`选择地图 · ${room.mapName}`);
  if (previous && (room.equipped.id !== previous.equipped.id || room.equipped.weaponId !== previous.equipped.weaponId)) {
    record(`装备 · ${room.equipped.label}`);
  }
  paintWalletChips(room.wallet);
  const skin = skinAssets(readSkinId());
  const figure = $('ddtSkinFigure');
  if (figure && figure.getAttribute('src') !== skin.room) figure.src = skin.room;
  for (const btn of document.querySelectorAll('#ddtSkinPicker [data-skin]')) {
    const active = btn.dataset.skin === skin.id;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
  $('ddtPlayerName').textContent = room.playerName || PLAYER_NAME;
  $('ddtWallet').innerHTML = `
    <span class="ddt-chip"><img src="assets/ui/icon-gold.png?v=53" alt=""><b>${fmt(room.wallet.coins)}</b><small>金币</small></span>
    <span class="ddt-chip"><img src="assets/ui/icon-stones.png?v=53" alt=""><b>${fmt(stoneTotal(room.wallet))}</b><small>材料</small></span>`;

  $('ddtEquipped').innerHTML = `
    <div class="ddt-label">当前武器</div>
    <div class="ddt-equipped-name">${esc(room.equipped.label)} <span>+${room.equipped.level}</span></div>
    <div class="ddt-attr">基础伤害 ${fmt(room.equipped.attackPrecise ?? room.equipped.attack)} · 强化等级 +${room.equipped.level}</div>`;

  const deputySlot = $('ddtDeputyWeapon');
  const deputy = room.deputyWeapon;
  deputySlot.hidden = !deputy;
  if (deputy) {
    deputySlot.querySelector('strong').textContent = deputy.label;
    deputySlot.querySelector('small').textContent = `H · 治疗弹 ${fmt(deputy.healAmount)}`;
    deputySlot.title = `${deputy.label}已装备。消耗 ${deputy.staminaCost} 体力装填治疗弹，每张战斗地图可用 ${deputy.usesPerMap} 次。`;
  }

  // 战斗道具箱格子 = 武器格（本轮唯一可用的第二个功能）：
  // 图标优先原版房间持武图，点击直接切换装备（WeaponInfo / RoomPlayerItem 语义）。
  let previousFamily = '';
  $('ddtWeaponList').innerHTML = `
    <div class="ddt-weapon-row">${room.weapons.map((w) => {
      const icon = weaponIconOf(w);
      const family = w.label.split('（')[0];
      const heading = family === previousFamily ? '' : `<b class="room-weapon-family">${esc(family)}</b>`;
      previousFamily = family;
      return `${heading}
      <button class="ddt-weapon ${w.equipped ? 'is-active' : ''}" type="button"
              data-action="weapon" data-weapon="${esc(w.id)}"
              title="${esc(w.label)} +${w.level}" aria-pressed="${w.equipped}" aria-label="装备 ${esc(w.label)}">
        ${icon ? `<img src="${icon}?v=${icon === WEAPON_DEFS['stelevision-3'].icon ? 39 : 37}" alt="">` : ''}
        <span>${esc(FORM_LABEL[w.weaponId] || w.label)}</span></button>`;
    }).join('')}</div>`;

  const continueBtn = state.layer.querySelector('[data-action="continue-cards"]');
  if (continueBtn) {
    const pending = room.pendingReward;
    continueBtn.hidden = !pending || pending.picksUsed >= pending.maxPicks;
    if (pending) continueBtn.textContent = `继续翻牌（${pending.picksUsed}/${pending.maxPicks}）`;
  }
  // 房间常驻文案不再写状态条（正式界面不显示开发提示），只保留错误提示能力。

  // 房间信息面板（对应原版 smallMapInfoPanel 的地图预览 / 名称）。
  const currentMap = room.maps.find((m) => m.id === room.mapId);
  const previewUrl = `assets/map-${currentMap?.id || DEFAULT_MAP_ID}-preview.webp`;
  const preview = $('roomMapThumb');
  if (preview.getAttribute('src') !== previewUrl) preview.src = previewUrl;
  const mapName = $('roomMapName');
  if (mapName) mapName.textContent = currentMap?.name || room.mapName || '随机地图';
  const mapTrait = $('roomMapTrait');
  if (mapTrait) mapTrait.textContent = currentMap?.trait || room.mapName || '';

  if (!$('roomMapPicker').hidden) renderMapPicker(room);
}

function renderMapPicker(room) {
  const grid = $('ddtMapGrid');
  // 打开时一次加载全部 12 张封面，重开沿用同一批 DOM。
  if (!grid.childElementCount) {
    grid.innerHTML = room.maps.map((m) => {
      const src = mapThumbOf(m.id) || m.thumb || '';
      return `
      <button class="ddt-map" type="button"
              data-action="map" data-map="${esc(m.id)}" title="${esc(m.name)}" aria-label="选择地图 ${esc(m.name)}">
        <span class="ddt-map-bg"></span>
        ${src ? `<img src="${esc(src)}${src.includes('?') ? '&' : '?'}v=53" alt="" draggable="false">` : ''}
        <span class="ddt-map-sel"></span>
      </button>`;
    }).join('');
  }
  for (const button of grid.children) {
    const active = button.dataset.map === room.mapId;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  const currentMap = room.maps.find((m) => m.id === room.mapId);
  const preview = $('cmpPreviewImg');
  const url = $('roomMapThumb').getAttribute('src');
  if (preview.getAttribute('src') !== url) preview.src = url;
  $('cmpPreviewName').textContent = currentMap?.name || room.mapName || '随机地图';
  $('cmpPreviewDesc').textContent = currentMap?.trait || '';
}

/**
 * store.xml:215-220 的 Strengthpoint0..5，坐标仍是原版实测值。
 * 交付规则为「原版素材 + 单机自定义强化规则」：每次只需 1 颗强化石，
 * 因此只有 0 号强化石槽与 5 号装备槽启用；1/2 号强化石槽、3 神恩符槽、
 * 4 幸运符槽置灰并说明原因（物品仍保留在背包，不消耗、不删除）。
 */
const SLOT_LAYOUT = [
  { index: 0, x: 106, y: -6, kind: 'strength-stone', label: '强化石', frame: 'slot-strength.png', enabled: true },
  { index: 1, x: 206, y: 95, kind: 'strength-stone', label: '强化石 2', frame: 'slot-strength.png', enabled: false, why: '当前单机规则每次只需 1 颗强化石' },
  { index: 2, x: 106, y: 195, kind: 'strength-stone', label: '强化石 3', frame: 'slot-strength.png', enabled: false, why: '当前单机规则每次只需 1 颗强化石' },
  { index: 3, x: 6, y: 141, kind: 'god-charm', label: '神恩符', frame: 'slot-god.png', enabled: false, why: '当前单机规则无需使用神恩符，物品保留' },
  { index: 4, x: 6, y: 49, kind: 'lucky-charm', label: '幸运符', frame: 'slot-lucky.png', enabled: false, why: '当前单机规则无需使用幸运符，物品保留' },
  { index: 5, x: 123, y: 111, kind: 'weapon', label: '待强化装备', frame: 'slot-equip.png', enabled: true },
];

/** 把 forge.materials 的原版字段并回钱包条目。 */
function forgeItemLookup(forge) {
  const m = forge.materials || {};
  const decorated = [
    ...(m.strengthStones || []), ...(m.luckyCharms || []),
    ...(m.godCharms || []), ...(m.composeStones || []),
  ];
  const byKey = new Map(decorated.map((i) => [i.itemKey, i]));
  return (key) => {
    const base = (forge.wallet?.items || []).find((i) => i.itemKey === key);
    return base ? { ...base, ...(byKey.get(key) || {}) } : null;
  };
}

function slotAccepts(index, kind) {
  const def = SLOT_LAYOUT[index];
  return !!def?.enabled && def.kind === kind;
}

function renderSlots(forge) {
  const get = forgeItemLookup(forge);
  $('ddtStrengthCells').innerHTML = SLOT_LAYOUT.map((s) => {
    const val = s.enabled ? state.forgeSlots[s.index] : null;
    let inner = '<span class="ddt-slot-empty">空</span>';
    if (val && s.kind === 'weapon') {
      const w = forge.weapons.find((x) => x.id === val);
      inner = `<span class="ddt-slot-weapon">${esc(w?.label || '装备')}<small>+${w?.level ?? 0}</small></span>`;
    } else if (val) {
      const item = get(val);
      if (item) inner = `<img src="${esc(item.icon)}?v=53" alt=""><span>${esc(item.name)}</span>`;
    }
    const cls = ['ddt-slot', val ? 'is-filled' : '',
      state.activeSlot === s.index ? 'is-active' : '',
      s.enabled ? '' : 'is-disabled'].filter(Boolean).join(' ');
    const title = s.enabled
      ? `${s.label} · store.xml Strengthpoint${s.index} (${s.x}, ${s.y})`
      : `${s.label} · 已禁用：${s.why}`;
    return `<button class="${cls}" type="button" data-action="forge-slot" data-slot="${s.index}"
        data-accept="${s.kind}" ${s.enabled ? '' : 'disabled aria-disabled="true"'}
        style="--sx:${s.x}px;--sy:${s.y}px" title="${esc(title)}"
        aria-label="${esc(s.label)}${val ? '（已放入，点击移除）' : (s.enabled ? '（点击选中后可放入道具）' : '（已禁用）')}">
        <img class="ddt-slot-frame" src="assets/forge/${s.frame}?v=53" alt="" draggable="false">
        <span class="ddt-slot-content">${inner}</span>
        <span class="ddt-slot-tag">${esc(s.enabled ? s.label : `${s.label}（禁用）`)}</span>
      </button>`;
  }).join('');
}

function renderBag(forge) {
  const usable = (i) => i.kind === 'strength-stone';
  $('ddtForgeBag').innerHTML = (forge.wallet.items || []).map((i) => {
    const ok = usable(i);
    const why = i.kind === 'compose-stone' ? '四圣兽合成石，不能作为强化材料'
      : (i.kind === 'lucky-charm' || i.kind === 'god-charm')
        ? '当前单机规则无需使用，物品保留' : '';
    return `<button class="ddt-bag-item ${ok ? '' : 'is-disabled'}" type="button"
            data-action="forge-bag-item" data-item="${esc(i.itemKey)}" data-kind="${esc(i.kind)}"
            draggable="${ok ? 'true' : 'false'}" ${ok ? '' : 'disabled'}
            title="${esc(i.name)} · TemplateID ${i.templateId ?? '—'} · ${esc(i.kind)}${why ? ` · ${esc(why)}` : ''}">
      <img src="${esc(i.icon)}?v=53" alt="" draggable="false"><b>${fmt(i.quantity)}</b>
      <small>${ok ? esc(i.name) : (i.kind === 'compose-stone' ? '合成石' : '无需使用')}</small>
    </button>`;
  }).join('');
}

function renderSuccessRate(forge, weapon) {
  const placed = state.forgeSlots[0] ? 1 : 0;
  $('ddtSuccessRate').innerHTML = `
    <img src="assets/forge/rate-label.png?v=53" alt="">
    <div class="ddt-rate-body"><span>成功率</span><b>100%</b>
      <small>每次 1 颗真强化石 · 金币 ${fmt(weapon?.cost?.coins || 0)} · 已放入 ${placed}/1</small></div>`;
}

function renderForge(forge) {
  if (!forge) return;
  state.forge = forge;
  paintWalletChips(forge.wallet);
  const selectedId = state.forgeSlots[5] || state.selectedForgeWeapon
    || forge.weapons.find((w) => w.equipped)?.id || forge.weapons[0]?.id;
  state.selectedForgeWeapon = selectedId;
  if (!state.forgeSlots[5] && selectedId) state.forgeSlots[5] = selectedId;
  // 单机规则只保留 0 号材料槽，其它槽位一律清空，不参与提交。
  for (const i of [1, 2, 3, 4]) state.forgeSlots[i] = null;
  const weapon = forge.weapons.find((w) => w.id === state.forgeSlots[5]) || forge.weapons[0];

  $('ddtForgeWeapons').innerHTML = forge.weapons.map((w) => `
    <button class="ddt-forge-weapon ${w.id === state.forgeSlots[5] ? 'is-active' : ''}" type="button"
            data-action="forge-weapon" data-weapon="${esc(w.id)}" draggable="true">
      <span>${esc(w.label)}</span><small>+${w.level} · 基础伤害 ${fmt(w.attackPrecise ?? w.attack)}</small>
    </button>`).join('');

  renderSlots(forge);
  renderBag(forge);
  renderSuccessRate(forge, weapon);

  const label = forge.ruleLabel || '原版素材 + 单机自定义强化规则';
  $('ddtForgeRuleTop').innerHTML = `
    <b>${esc(label)}</b>
    <span> · 规则来源 ${esc(forge.ruleSource)}</span>
    <span> · 上限 +${esc(String(forge.maxLevel))}</span>
    <span> · 成功率 100%</span>
    <span> · 每次 1 颗真强化石</span>`;
  $('ddtForgeRule').innerHTML = `
    <div class="ddt-label">${esc(label)}</div>
    <p>${esc(forge.ruleNote)}</p>
    <p class="ddt-hint">伤害公式：${esc(forge.damageFormula || '最终基础伤害 = 未强化基础伤害 × (1 + 0.10 × 强化等级)')}</p>
    <p class="ddt-hint">${esc(forge.disabledSlotNote || '')}</p>
    ${forge.composeStoneNote ? `<p class="ddt-hint">${esc(forge.composeStoneNote)}</p>` : ''}
    ${forge.weaponNameStatus ? `<p class="ddt-hint">翻牌武器：${esc(forge.weaponNameStatus)}</p>` : ''}
    <p class="ddt-asset-note">铁匠铺界面 / 素材 / 动画 / 音效来自原版 store.swf；强化算法是本项目自定的单机规则，<b>不是原版强化算法</b>。</p>`;

  if (weapon) {
    const cost = weapon.cost || {};
    const atMax = weapon.atMax ?? !weapon.canStrengthen;
    const reason = weapon.reason;
    $('ddtForgeDetail').innerHTML = `
      <div class="ddt-detail-name">${esc(weapon.label)}</div>
      <dl>
        <dt>当前等级</dt><dd>+${weapon.level}</dd>
        <dt>目标等级</dt><dd>${atMax ? '—' : `+${cost.targetLevel ?? weapon.level + 1}`}</dd>
        <dt>当前基础伤害</dt><dd>${fmt(weapon.attackPrecise ?? weapon.attack)}</dd>
        <dt>强化后基础伤害</dt><dd class="is-good">${atMax ? '已达上限' : fmt(cost.nextAttackPrecise ?? cost.nextAttack)}</dd>
        <dt>未强化基础值</dt><dd>${fmt(weapon.baseAttack)}</dd>
        <dt>消耗金币</dt><dd>${atMax ? '—' : fmt(cost.coins)}（持有 ${fmt(forge.coinsNow ?? 0)}）</dd>
        <dt>消耗材料</dt><dd>${atMax ? '—' : `${fmt(cost.stones ?? 1)} 颗真强化石`}（持有 ${fmt(forge.availableStones ?? 0)}）</dd>
        <dt>成功率</dt><dd>${atMax ? '—' : '100%'}</dd>
        <dt>上限</dt><dd>+${weapon.maxLevel}</dd>
        <dt>规则版本</dt><dd>${esc(weapon.ruleVersion || forge.ruleSource)}</dd>
      </dl>
      ${atMax ? `<p class="ddt-hint">已达 +${weapon.maxLevel} 上限，不能继续强化。</p>` : ''}
      ${reason && !atMax ? `<p class="ddt-reason">当前不可强化：${esc(reason)}</p>` : ''}`;
  }
  // 上限才彻底禁用按钮；金币/材料不足时保持可点击，由服务端返回明确原因，
  // 前端同时把原因显示在预览区，避免「按钮灰掉但不知道为什么」。
  const btn = $('ddtStrengthBtn');
  if (btn) btn.disabled = !!weapon?.atMax;
}

// Commit remote room edits in click order. Start waits for the last acknowledged loadout.
let pendingSelection = Promise.resolve();
function saveSelection(save) {
  pendingSelection = pendingSelection.catch(() => {}).then(save).then(renderRoom);
  return pendingSelection;
}

async function onLayerClick(event) {
  if (starting || leaving) return;
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  try {
    if (action === 'skin') {
      writeSkinId(target.dataset.skin);
      renderRoom(state.room);
      await decodeRoomFigure($('ddtSkinFigure'));
      return;
    }
    if (action === 'room-tip') {
      setStatus(target.dataset.tip || '服务端单机版暂未接入该功能');
      return;
    }
    if (action === 'toggle-map-picker') {
      const picker = $('roomMapPicker');
      if (picker.hidden) renderMapPicker(state.room);
      picker.hidden = !picker.hidden;
      return;
    }
    if (action === 'close-map-picker') {
      const picker = $('roomMapPicker');
      if (picker) picker.hidden = true;
      return;
    }
    if (action === 'map') {
      const mapId = target.dataset.map;
      // 点卡片只更新选中态与预览（完整战斗资源留到开始战斗）。
      // SOURCE: RoomInfo.mapId setter → RoomEvent.MAP_CHANGED；只改房间状态。
      if (isLocalRoom()) { renderRoom(persistLocalRoom({ mapId })); return; }
      await saveSelection(() => dataApi.setMap(mapId));
      return;
    }
    if (action === 'weapon') {
      // SOURCE: RoomPlayer.currentWeapInfo ← PlayerInfo.WeaponID（slot 6 主武器）。
      if (isLocalRoom()) {
        renderRoom(persistLocalRoom({ weaponId: target.dataset.weapon }));
        return;
      }
      await saveSelection(() => dataApi.equipWeapon(target.dataset.weapon));
      return;
    }
    if (action === 'open-card-bag') {
      await openCardBag();
      return;
    }
    if (action === 'open-forge') {
      if (isLocalRoom()) { setStatus('个人房间的铁匠铺暂未接入'); return; }
      const forge = $('ddtForge');
      target.disabled = true;
      try {
        const data = await dataApi.getForge();
        if (starting || state.layer.hidden) return;
        for (const img of forge.querySelectorAll('img[data-src]')) {
          if (!img.hasAttribute('src')) img.src = img.dataset.src;
        }
        renderForge(data);
      } finally {
        target.disabled = false;
      }
      state.forgeOpen = true;
      $('ddtRoom').hidden = true;
      forge.hidden = false;
      window.__GUNNY_HOOKS__?.audioPause?.();
      return;
    }
    if (action === 'close-forge') {
      state.forgeOpen = false;
      $('ddtForge').hidden = true;
      $('ddtRoom').hidden = false;
      window.__GUNNY_HOOKS__?.audioResume?.();
      renderRoom(await dataApi.getRoom());
      return;
    }
    if (action === 'forge-weapon') {
      state.selectedForgeWeapon = target.dataset.weapon;
      state.forgeSlots[5] = target.dataset.weapon;
      renderForge(state.forge);
      return;
    }
    if (action === 'forge-slot') {
      const index = Number(target.dataset.slot);
      const def = SLOT_LAYOUT[index];
      if (!def?.enabled) {
        setStatus(`该槽位已禁用：${def?.why || '当前单机规则无需使用'}`, true);
        return;
      }
      if (state.forgeSlots[index]) state.forgeSlots[index] = null;
      else state.activeSlot = state.activeSlot === index ? null : index;
      renderForge(state.forge);
      return;
    }
    if (action === 'forge-bag-item') {
      const key = target.dataset.item;
      const kind = target.dataset.kind;
      if (kind !== 'strength-stone') {
        setStatus(kind === 'compose-stone'
          ? '四圣兽合成石不能作为强化材料'
          : '当前单机规则无需使用幸运符 / 神恩符，物品保留', true);
        return;
      }
      // 只有 0 号槽接受强化石；重复点选即为替换。
      state.forgeSlots[0] = key;
      state.activeSlot = null;
      renderForge(state.forge);
      setStatus(`已放入强化石：${key}（每次只需 1 颗）`);
      return;
    }
    if (action === 'forge-volume') {
      const v = Number(target.dataset.volume);
      window.__GUNNY_HOOKS__?.audioVolume?.(v);
      setStatus(v === 0 ? '背景音乐已静音' : `背景音乐音量 ${Math.round(v * 100)}%`);
      return;
    }
    if (action === 'strengthen') {
      await doStrengthen(target);
      return;
    }
    if (action === 'start-battle') {
      await startBattle();
      return;
    }
    if (action === 'start-pve') {
      await startBattleRun($('roomDungeon').value || PVE_DUNGEON_ID);
      return;
    }
    if (action === 'continue-cards') {
      await reopenSettlement();
      return;
    }
  } catch (error) {
    setStatus(`操作失败：${error.message}`, true);
  }
}

function setStatus(text, alert = false) {
  const el = $('ddtStatus');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('is-alert', alert);
  // 只要有待办文字就显示：加载中/成功提示也要可见，不再只有报错才出现。
  el.classList.toggle('is-visible', !!text);
}

async function doStrengthen(button) {
  const forge = state.forge;
  const weaponId = state.forgeSlots[5] || state.selectedForgeWeapon;
  const weapon = forge?.weapons.find((w) => w.id === weaponId);
  if (!weapon) return;
  if (weapon.atMax || weapon.level >= weapon.maxLevel) {
    setStatus(`已达 +${weapon.maxLevel} 强化上限`, true);
    $('ddtForgeResult').textContent = `强化未完成：已达 +${weapon.maxLevel} 强化上限`;
    return;
  }
  if (weapon.reason) setStatus(`当前不可强化：${weapon.reason}（仍以服务端判定为准）`, true);
  const stoneKey = state.forgeSlots[0];
  button.disabled = true;
  const panel = $('ddtForge');
  panel.classList.remove('is-success', 'is-fail');
  try {
    const result = await dataApi.strengthen({
      weaponInstanceId: weapon.id,
      itemKey: stoneKey || undefined,
      requestId: dataApi.newRequestId(),
    });
    panel.classList.add('is-success');
    // 结果反馈沿用原版成功素材与站点版 win 音效；强化算法是单机自定义规则。
    window.__GUNNY_HOOKS__?.playSound?.('win');
    const art = $('ddtForgeResultArt');
    if (art) {
      art.hidden = false;
      art.style.backgroundImage = 'url("assets/forge/result-success.png?v=53")';
      window.clearTimeout(state.forgeResult);
      state.forgeResult = window.setTimeout(() => { art.hidden = true; }, 1600);
    }
    $('ddtForgeResult').textContent =
      `强化成功：+${result.weapon.levelBefore} → +${result.weapon.levelAfter}，` +
      `基础伤害 ${result.weapon.attackBefore} → ${result.weapon.attackAfter}` +
      `（金币 -${result.cost.coins}，消耗 ${result.cost.stones} 颗 ${result.cost.stoneName}）`;
    // 材料已消耗：清空材料槽，装备槽保留当前武器。
    state.forgeSlots = [null, null, null, null, null, weapon.id];
    state.activeSlot = null;
    state.selectedForgeWeapon = weapon.id;
    // 立即刷新背包与装备展示（服务端在同一事务返回最新钱包）。
    renderForge(await dataApi.getForge());
    renderRoom(await dataApi.getRoom());
  } catch (error) {
    // 金币不足 / 材料不足 / 上限 / 版本冲突都要明确显示，不能静默。
    const message = error?.message || '服务端拒绝该请求';
    panel.classList.add('is-fail');
    $('ddtForgeResult').textContent = `强化未完成：${message}`;
    setStatus(`强化未完成：${message}`, true);
  } finally {
    button.disabled = false;
  }
}

let starting = false;
/**
 * 普通对战与副本共用同一入口。dungeonId 为 null 时沿用房间地图；
 * 副本时地图/关卡只从共享规则派生，房间普通地图保持不变。
 */
async function startBattleRun(dungeonId = null) {
  if (starting) return;
  starting = true;
  const button = state.layer.querySelector('[data-action="start-battle"]');
  const pveButton = state.layer.querySelector('[data-action="start-pve"]');
  const dungeonPicker = $('roomDungeon');
  const label = button.querySelector('.room-start-label');
  button.disabled = true;
  if (pveButton) pveButton.disabled = true;
  dungeonPicker.disabled = true;
  label.textContent = '加载中';
  const local = isLocalRoom();
  const stage = dungeonId ? firstPveStage(dungeonId) : null;
  let serverStarted = false;
  try {
    await pendingSelection;
    const loadout = local ? readLocalRoom() : state.room;
    const mapId = stage ? stage.mapId : loadout.mapId;
    const weaponId = loadout.equipped?.weaponId || 'sbrick-1';
    // SOURCE: BaseRoomView.__startClick() → checkCanStartGame() → startGame()
    // → sendGameStart() → RoomLoadingState（加载所选地图）→ GameView。
    setStatus(`正在加载${stage ? `「${stage.mapName}」` : '地图'}资源…`, false);
    const options = { weaponId };
    if (stage) { options.dungeonId = dungeonId; options.stageId = stage.id; }
    options.skinId = readSkinId();  // 开战瞬间读取，快速切换以最后选择为准
    if (!local) {
      options.startServerBattle = async () => {
        const result = await dataApi.startBattle(stage ? { dungeonId } : {});
        serverStarted = true;
        state.currentBattleId = result.battleId;
        if (!result.battleId || (result.dungeonId ?? null) !== dungeonId
          || (result.stageId ?? null) !== (stage?.id ?? null)) {
          throw new Error('服务端返回了另一场战斗，请重新进入');
        }
        return result.battleId;
      };
    }
    hideLayer();
    const ready = await window.__GUNNY_HOOKS__.enterBattle(mapId, options);
    if (!ready) throw new Error('地图或战斗状态未就绪，请点击重试');
    state.activeDungeonId = dungeonId;
    // 原版 GameViewBase 按 LoadMapsItems.xml 的 BackMusic 播放战斗音乐。
    window.__GUNNY_HOOKS__?.audioScene?.('battle', mapId);
    setStatus('', false);
    window.__GUNNY_HOOKS__?.playSound?.('008');
  } catch (error) {
    if (serverStarted) await returnToRoom();
    else window.__GUNNY_HOOKS__.releaseBattle();
    showLayer();
    setStatus(`开局失败：${error.message}`, true);
  } finally {
    starting = false;
    button.disabled = false;
    if (pveButton) pveButton.disabled = false;
    dungeonPicker.disabled = false;
    label.textContent = '开始战斗';
  }
}

function startBattle() {
  return startBattleRun(null);
}

/** 服务端已推进关卡，前端只换场景。 */
let pveTransitioning = false;
async function onPveStage(data, failed = false) {
  if (pveTransitioning) return;
  const stage = nextPveStage(data?.from);
  if (!failed && (!stage || stage.id !== data.to || stage.dungeonId !== state.activeDungeonId)) return;
  pveTransitioning = true;
  try {
    if (failed) throw new Error('关卡资源未就绪');
    const local = isLocalRoom();
    const weaponId = window.__GUNNY_HOOKS__.battleState().weaponId || 'sbrick-1';
    state.currentBattleId = data.battleId || state.currentBattleId;
    window.__GUNNY_HOOKS__.releaseBattle('stage-change');
    setStatus(`正在加载「${stage.mapName}」…`, false);
    const ready = await window.__GUNNY_HOOKS__.enterBattle(stage.mapId, {
      weaponId,
      dungeonId: stage.dungeonId,
      stageId: stage.id,
      battleId: local ? null : state.currentBattleId,
    });
    if (!ready) throw new Error('下一关场景未就绪');
    window.__GUNNY_HOOKS__?.audioScene?.('battle', stage.mapId);
  } catch (error) {
    await returnToRoom({ transitionError: error.message });
  } finally {
    pveTransitioning = false;
  }
}

function showLayer() {
  if (!state.layer) return;
  state.layer.hidden = false;
  state.layer.classList.add('room-mode');
  $('ddtForge').hidden = true;
  $('ddtRoom').hidden = false;
  $('roomMapPicker').hidden = true;
  state.forgeOpen = false;
  fitRoom();
  // 原版 BaseRoomState.as: playMusic("065") → dist/assets/audio/bgm-room-065.mp3。
  window.__GUNNY_HOOKS__?.audioScene?.('room');
}

function hideLayer() {
  if (state.layer) state.layer.hidden = true;
}

/**
 * 等房间首屏可见素材加载并解码成功：座位/人物/主插画/道具栏/观战位/武器图标/
 * 所选地图缩略图，以及 CSS 的木框和地图面板边框。只等首屏可见区：选图弹窗(#roomMapPicker)
 * 与铁匠铺(#ddtForge)默认 hidden，其内图片按需加载，不进首屏等待。
 * 关键图片 404/大小写错误 → reject，冒泡到 boot() 的 fatal 重试面板。
 */
async function waitRoomFirstScreen() {
  const layer = state.layer;
  if (!layer) return;
  const room = $('ddtRoom');
  if (!room) return;
  const imgs = Array.from(room.querySelectorAll('img')).filter((img) => {
    if (img.closest('#roomMapPicker')) return false;
    if (img.closest('#ddtForge')) return false;
    return true;
  });
  roomBackdrops ??= ['assets/room/room-frame.png', 'assets/room/map-info.png'].map((src) => {
    const image = new Image();
    image.src = src;
    return image;
  });
  imgs.push(...roomBackdrops);
  await Promise.all(imgs.map((img) => img.id === 'ddtSkinFigure' ? decodeRoomFigure(img) : decodeRoomImage(img)));
}

let roomBackdrops = null;

async function decodeRoomFigure(img) {
  const requested = img.getAttribute('src');
  try {
    await decodeRoomImage(img);
  } catch (error) {
    const fallback = skinAssets('default').room;
    if (img.getAttribute('src') !== requested) return;
    if (requested === fallback) throw error;
    img.src = fallback;
    await decodeRoomImage(img);
  }
}

function decodeRoomImage(img) {
  const src = img.src;
  if (!src) return Promise.resolve();
  const failure = () => new Error(`房间首屏素材加载失败：${src}。请检查部署路径与文件名大小写。`);
  const decode = () => img.decode?.().catch(() => { throw failure(); }) ?? Promise.resolve();
  if (img.complete) return img.naturalWidth > 0 ? decode() : Promise.reject(failure());
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      img.removeEventListener('load', onLoad);
      img.removeEventListener('error', onError);
    };
    const onLoad = () => { cleanup(); decode().then(resolve, reject); };
    const onError = () => {
      cleanup();
      reject(failure());
    };
    img.addEventListener('load', onLoad, { once: true });
    img.addEventListener('error', onError, { once: true });
  });
}

/** 结算弹窗「再战一局」在服务端模式下改为返回房间。 */
let leaving = false;
export async function returnToRoom({ replay = false, transitionError = '' } = {}) {
  if (leaving) return;
  leaving = true;
  const replayDungeon = replay ? state.activeDungeonId : null;
  window.clearInterval(state.cardTimer);
  state.cardTimer = 0;
  try {
    const room = isLocalRoom() ? readLocalRoom() : await dataApi.leaveBattle();
    window.__GUNNY_HOOKS__.releaseBattle();
    state.currentBattleId = null;
    if (!replay) state.activeDungeonId = null;
    renderRoom(room);
    try {
      await waitRoomFirstScreen();
    } catch (error) {
      window.__GUNNY_HOOKS__.showRoomLoadError(error);
      return;
    }
    showLayer();
    if (transitionError) setStatus(`转场失败，已返回房间。${transitionError}，请重新进入副本`, true);
  } catch (error) {
    if (transitionError) {
      window.__GUNNY_HOOKS__.releaseBattle();
      showLayer();
      setStatus(`转场失败，清理战斗会话也失败。${error.message}，请刷新后重试`, true);
    } else {
      window.__GUNNY_HOOKS__.showToast(`回房失败：${error.message}，请重试`, { alert: true });
    }
    return;
  } finally {
    leaving = false;
  }
  if (replay) await startBattleRun(replayDungeon);
}

/** 刷新页面后，从房间入口恢复未翻完的奖励盘。 */
export async function reopenSettlement() {
  const room = await dataApi.getRoom();
  const pending = room?.pendingReward;
  if (!pending) { setStatus('没有可继续领取的奖励盘', true); return; }
  state.currentBattleId = pending.battleId;
  const hooks = window.__GUNNY_HOOKS__;
  if (!hooks?.showResult) { setStatus('结算界面尚未就绪，请稍后重试', true); return; }
  hideLayer();
  hooks.showResult({
    winner: pending.winner, restoreReward: true,
    stats: pending.stats || {},
    round: pending.stats?.round || 1,
    battleId: pending.battleId,
  });
}

// ---------------------------------------------------------------- 战后九宫格翻牌

function cardHtml(card) {
  return `
    <button class="result-card" type="button"
            data-card="${card.index}" aria-label="第 ${card.index + 1} 张卡">
      <span class="card-inner">
        <span class="card-back"><img src="assets/ui/card-back.png?v=53" alt="" draggable="false"></span>
        <span class="card-flip" aria-hidden="true"></span>
        <span class="card-face">
          <img class="card-face-bg" src="assets/ui/card-face.png?v=53" alt="" draggable="false">
          <img class="card-frame" src="assets/ui/card-selected.png?v=53" alt="" draggable="false">
          <span class="ddt-card-prize"></span>
        </span>
      </span>
    </button>`;
}

function fillPrize(cardEl, reward) {
  const slot = cardEl.querySelector('.ddt-card-prize');
  if (!slot || !reward) return;
  const isCoin = reward.kind === 'coin';
  slot.innerHTML = `
    ${isCoin ? '<img class="card-gold-label" src="assets/ui/card-gold-label.png?v=53" alt="Gold" draggable="false">' : ''}
    <img class="card-icon" src="${esc(reward.icon)}?v=53" alt="" draggable="false">
    <b>+${fmt(reward.amount)}</b><small>${esc(reward.label)}</small>`;
}

/**
 * 由 main.js 的 setupResultCards 在 server 模式下调用。
 * 选中的奖励逐张下发，服务端关盘后揭晓剩余卡面。
 */
export async function renderServerCards({ win, resultData, sound, showToast }) {
  const row = $('cardsRow');
  const timer = $('cardsCountdown');
  const claimBtn = $('claimReward');
  const sumEl = $('rewardSum');
  const balanceEl = $('rewardBalance');
  if (!row) return;
  window.clearInterval(state.cardTimer);

  let battleId = resultData?.battleId || state.currentBattleId;
  if (!battleId) {
    try {
      const room = await dataApi.getRoom();
      battleId = room?.pendingReward?.battleId || room?.lastResult?.battleId;
    } catch { /* handled below */ }
  }
  if (!row.isConnected) return;
  if (!battleId) {
    row.innerHTML = '<p class="ddt-cards-error">奖励盘尚未就绪，请返回房间后重试</p>';
    return;
  }
  state.currentBattleId = battleId;
  const currentBoard = () => row.isConnected && !$('modal')?.hidden && state.currentBattleId === battleId;

  let board;
  try { board = await dataApi.getRewards(battleId); } catch (error) {
    if (currentBoard()) row.innerHTML = `<p class="ddt-cards-error">读取奖励盘失败：${esc(error.message)}</p>`;
    return;
  }

  if (!currentBoard()) return;
  let busy = false;
  let timedOut = false;
  const deadline = performance.now() + 5000;

  row.style.setProperty('--card-columns', '3');
  row.innerHTML = board.cards.map(cardHtml).join('');
  const cards = [...row.querySelectorAll('.result-card')];
  const replay = $('resultReplay');
  const refresh = () => {
    if (!currentBoard()) return;
    const closed = board.status === 'closed';
    let coins = 0;
    let stones = 0;
    for (const info of board.cards) {
      const card = cards[info.index];
      const picked = info.picked ?? info.revealed;
      if (info.revealed && !card.classList.contains('is-flipped')) {
        fillPrize(card, info.reward);
        card.classList.add('is-flipped', picked ? 'is-picked' : 'is-preview');
        card.setAttribute('aria-label', `${picked ? '奖励牌' : '预览'} · ${info.reward.label} +${fmt(info.reward.amount)}`);
      }
      card.disabled = closed || timedOut || info.revealed;
      if (picked && info.reward?.kind === 'coin') coins += Number(info.reward.amount || 0);
      if (picked && info.reward?.kind === 'item') stones += Number(info.reward.amount || 0);
    }
    if (replay) replay.disabled = board.picksUsed === 0;
    if (sumEl) sumEl.textContent = `已翻开 ${board.picksUsed}/${board.maxPicks} · 金币 +${fmt(coins)} · 材料 +${fmt(stones)}`;
    if (balanceEl && board.wallet) {
      balanceEl.textContent = `存档余额：金币 ${fmt(board.wallet.coins)} · 材料 ${fmt(stoneTotal(board.wallet))}`;
    }
    if (claimBtn) claimBtn.textContent = closed ? '返回房间' : '返回房间 / 稍后继续翻牌';
    if (closed) {
      window.clearInterval(state.cardTimer);
      state.cardTimer = 0;
      if (timer) timer.textContent = '剩余牌面已揭晓';
      if (win) enableBonusDraw($('bonusDraw'), battleId);
    }
  };

  if (claimBtn) {
    claimBtn.disabled = false;
    claimBtn.onclick = () => { returnToRoom(); };
  }
  refresh();

  if (board.status !== 'closed') {
    let remaining = 5;
    if (timer) timer.textContent = `翻牌倒计时 ${remaining}s`;
    // 原版 CardCountDown.as：067 起始提示 + 014 每秒滴答。
    sound?.play?.('067');
    state.cardTimer = window.setInterval(() => {
      if (!currentBoard()) {
        window.clearInterval(state.cardTimer);
        state.cardTimer = 0;
        return;
      }
      remaining = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
      if (timer) timer.textContent = `翻牌倒计时 ${Math.max(0, remaining)}s`;
      if (remaining > 0) sound?.play?.('014');
      if (remaining <= 0) {
        window.clearInterval(state.cardTimer);
        state.cardTimer = 0;
        timedOut = true;
        refresh();
        if (timer) timer.textContent = '翻牌时间到 · 可回房继续';
        showToast?.('剩余次数可在房间继续领取', { duration: 2200 });
      }
    }, 1000);
  }

  row.onclick = async (event) => {
    const card = event.target.closest('.result-card');
    if (!card || card.disabled || busy || !currentBoard() || performance.now() >= deadline) return;
    const cardIndex = Number(card.dataset.card);
    busy = true;
    card.disabled = true;
    const requestId = dataApi.newRequestId();
    try {
      sound?.play?.('008');
      const result = await dataApi.claimCard(battleId, cardIndex, requestId);
      if (!currentBoard()) return;
      paintWalletChips(result.wallet);
      sound?.play?.('048');
      board.cards[cardIndex] = { index: cardIndex, picked: true, revealed: true, reward: result.reward };
      board = { ...board, ...result, cards: result.cards ?? board.cards };
      refresh();
    } catch (error) {
      if (!currentBoard()) return;
      showToast?.(`翻牌失败：${error.message}`, { alert: true });
      // 重试或并发导致的已领卡：重新同步服务端盘面，避免界面与存档不一致。
      try {
        board = await dataApi.getRewards(battleId);
        if (currentBoard()) paintWalletChips(board.wallet);
      } catch { /* keep current view */ }
      refresh();
    } finally {
      busy = false;
    }
  };
}

// ---------------------------------------------------------------- 初始化

function createHooks() {
  const hooks = {
    isServerMode: () => dataApi.isServer(),
    getWallet: () => dataApi.getCachedWallet(),
    get currentBattleId() { return state.currentBattleId; },
    /** 兼容旧钩子：形态已是独立武器，战斗页直接读 equipped.weaponId。 */
    get battleAppearance() { return 'normal'; },
    /** 本局实际武器键（服务端冻结后的八项之一）。 */
    get battleWeaponId() { return state.room?.equipped?.weaponId || 'sbrick-1'; },
    renderServerCards,
    returnToRoom,
    reopenSettlement,
    /** main.js 收到 pve_stage 后调用：服务端已推进关卡，前端只换场景。 */
    onPveStage,
  };
  window.__GUNNY_SERVER_UI__ = hooks;
  return hooks;
}

export async function initServerMode() {
  createHooks();
  const local = isLocalRoom();

  buildLayer();

  // 静态站没有服务端，房间层由本地状态驱动。暴露给 main.js：暂停结束 / 结算
  // 翻牌后回房都走同一个入口，等价于原版 TakeOutCardController.setState()
  // → StateManager.setState(MATCH_ROOM) 且 RoomManager.current 不重置。
  if (local) {
    window.__GUNNY_ROOM_UI__ = {
      isLocalRoom: () => true,
      returnToRoom,
      getLoadout() {
        const room = readLocalRoom();
        return { mapId: room.mapId, weaponId: room.equipped.weaponId };
      },
    };
    renderRoom(readLocalRoom());
    await waitRoomFirstScreen();
    showLayer();
    return;
  }

  dataApi.on('wallet', (wallet) => paintWalletChips(wallet));
  dataApi.on('room', (room) => {
    if (!state.layer?.hidden && !state.forgeOpen && $('ddtRoom') && !$('ddtRoom').hidden) renderRoom(room);
  });
  dataApi.on('forge', (forge) => {
    if (state.forgeOpen) renderForge(forge);
  });

  let room = await dataApi.getRoom();
  if (room.status === 'battle' || room.status === 'result') room = await dataApi.leaveBattle();
  if (params.get('map') !== room.mapId) {
    const next = new URL(location.href);
    next.searchParams.set('map', room.mapId);
    history.replaceState(null, '', next.href);
  }
  renderRoom(room);
  // 首屏素材失败不让服务端 catch 吞掉：冒泡到 boot() 的 fatal 重试面板。
  await waitRoomFirstScreen();
  showLayer();
}

export default { initServerMode, renderServerCards, returnToRoom, paintWalletChips };
