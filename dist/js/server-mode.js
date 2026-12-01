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
import { MAPS, getMap, DEFAULT_MAP_ID } from './maps.js?v=53';
import { WEAPON_ORDER, WEAPON_DEFS } from './engine/constants.js?v=53';
import { loadSave } from './save.js?v=53';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

const state = {
  layer: null,
  room: null,
  forge: null,
  currentBattleId: null,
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
 * 房间选图封面：统一用轻量 thumb（dist/assets/map-<id>-thumb.jpg，12 张齐全）。
 * SOURCE: ChallengeChooseMapView / BaseMapItem 的卡片与预览都来自同一份
 * image/map/<id>/samll_map_s.jpg —— 这里卡片和 roomMapThumb 预览也复用同一张，
 * 不再为少数地图单独请求 room/map-*-small.png，也不懒加载。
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
/** 普通入口一律进个人房间；?map= / test / cheat 保留直达战斗，供既有测试使用。 */
const isLocalRoom = () => !dataApi.isServer()
  && !params.has('map')
  && params.get('test') !== '1'
  && params.get('cheat') !== '1';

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
    playerName: save?.playerName || '本地玩家',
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
  layer.innerHTML = `
    <!-- 经典对战房间：布局按 Gunny room.xml 组件坐标 + 用户提供的原版截图。
         素材为 room.swf 经 FFDec 导出（dist/assets/room/），越南语文案已擦除并改为中文 DOM。
         全部原有 id / data-action 保留，房间/铁匠铺/战斗的数据流不变。 -->
    <section class="ddt-room room-classic" id="ddtRoom" aria-label="对战房间">
      <div class="room-frame"></div>
      <div class="room-shell"></div>
      <!-- 左上角客户端版本号：房间层盖住了战斗界面的 #buildVersion，这里单独
           复刻一份，与站点版同一版本号，进房/战斗中始终可见。 -->
      <span id="ddtBuildVersion" class="ddt-build-version" title="客户端版本">v3.0.14</span>

      <!-- 左侧 2×2 玩家位（room.xml: asset.room.roomBg 408×425；
           MatchRoomView.initTileList SimpleTileList(2) + 4×RoomPlayerItem） -->
      <div class="room-seats">
        <div class="room-seat is-host">
          <img class="room-seat-bg" src="assets/room/seat-red.png?v=37" alt="">
          <span class="room-seat-lv">44</span>
          <div class="room-seat-host-top">公会 · 风场弹道</div>
          <div class="room-seat-avatar"><img src="assets/portrait-player.png?v=37" alt="玩家"></div>
          <div class="room-seat-name" id="ddtPlayerName">本地玩家</div>
          <div class="room-seat-equip" id="ddtEquipped"></div>
          <span class="room-seat-host" title="房主">房主</span>
          <img class="room-seat-signal" src="assets/room/signal-green.png?v=37" alt="">
        </div>
        <div class="room-seat">
          <img class="room-seat-bg" src="assets/room/seat-open.png?v=37" alt="">
          <span class="room-seat-caption">点击开启</span>
        </div>
        <div class="room-seat">
          <img class="room-seat-bg" src="assets/room/seat-open.png?v=37" alt="">
          <span class="room-seat-caption">点击开启</span>
        </div>
        <div class="room-seat">
          <img class="room-seat-bg" src="assets/room/seat-open.png?v=37" alt="">
          <span class="room-seat-caption">点击开启</span>
        </div>
      </div>

      <!-- 中间撮合大图：mathRoomBigMapInfoPanelBgAsset 343×400（room.xml x=418 y=5）
           位图自带木框与信息条，倒计时 / 自由战 / 撮合文案按原版坐标叠在上面 -->
      <div class="room-match">
        <img class="room-match-art" src="assets/room/match-preview.png?v=37" alt="战斗预告">
        <b class="room-count" id="roomCount">03</b>
        <div class="room-free-box"><img src="assets/room/icon-free.png?v=37" alt=""><b>自由战</b></div>
        <span class="room-matching">撮合中，请等待……</span>
      </div>

      <!-- 右上：房间号 / 频道 / 标语（roomIDText / roomChanelNameText / roomNameText） -->
      <div class="room-head">
        <div class="room-head-title">房间 <b>5</b><span class="room-channel">第一频道</span></div>
        <div class="room-slogan">挑战极限，欢乐无边!</div>
      </div>

      <!-- 右侧道具栏：RoomRightPropViewBGAsset 244×414（room.xml x=762 y=15）
           贴身道具 3 格 / 战斗道具箱 2×4 格 / 观战标题 -->
      <div class="room-props">
        <img class="room-props-bg" src="assets/room/right-props.png?v=37" alt="">
        <div class="room-props-title t1">贴身道具</div>
        <div class="room-cells-3" id="ddtMaterials">
          <span class="room-cell-prop"><i class="room-cell-kbd">Z</i></span>
          <span class="room-cell-prop"><i class="room-cell-kbd">X</i></span>
          <span class="room-cell-prop"><i class="room-cell-kbd">C</i></span>
        </div>
        <div class="room-props-title t2">战斗道具箱</div>
        <div class="room-cells-8" id="ddtWeaponList"></div>
        <div class="ddt-appearance-panel" id="ddtAppearancePanel" hidden></div>
        <div class="room-props-title t3">观战</div>
      </div>

      <!-- 观战位：ViewerBgLeft/Middle/Right 170×50 + ViewerClose（room.xml 798,367） -->
      <div class="room-viewer">
        <img class="v-l" src="assets/room/viewer-l.png?v=37" alt="">
        <span class="v-m"></span>
        <img class="v-r" src="assets/room/viewer-r.png?v=37" alt="">
        <img class="v-close" src="assets/room/viewer-close.png?v=37" alt="观战位空缺">
      </div>

      <!-- 邀请 / 跨区 / 开始：inviteBtnAsset(761,453) / crossZoneBtnAsset(825,451) /
           cancelBtnAsset(901,420)。单机版无房间列表可退，星形按钮位承担「开始战斗」 -->
      <div class="room-actions">
        <button class="room-mini-btn invite is-disabled" type="button"
                data-action="room-tip" data-tip="邀请：本轮为个人房间，暂无多人撮合"
                title="邀请：本轮未实现多人房间">
          <img src="assets/room/btn-invite.png?v=37" alt=""><span>邀请</span></button>
        <button class="room-mini-btn cross is-disabled" type="button"
                data-action="room-tip" data-tip="跨区：本轮未实现跨区匹配"
                title="跨区：本轮未实现跨区匹配">
          <img src="assets/room/btn-crosszone.png?v=37" alt=""><span>跨区</span></button>
        <button class="room-start" type="button" data-action="start-battle" title="开始战斗" aria-label="开始战斗">
          <img src="assets/room/cancel.png?v=37" alt="">
          <span class="room-start-label">开始</span>
          <!-- 扩大点击热区：手机端 transform 缩放后，星形图案视觉中心与按钮命中区会偏移，
               用户点到图案边缘就落到旁边的禁用按钮上。透明命中层覆盖整块动作区。 -->
          <span class="room-start-hit" aria-hidden="true"></span>
        </button>
        <span class="room-start-tip">进入战斗</span>
        <div class="room-bot" id="ddtBot"></div>
        <button class="room-cards ddt-btn ddt-btn-continue" type="button"
                data-action="continue-cards" hidden style="position:absolute;left:0;top:150px;width:120px;height:22px">继续翻牌</button>
      </div>

      <!-- 左下聊天框 -->
      <div class="room-chat">
        <div class="room-chat-log">
          <p class="sys">[当前] 欢迎来到风场弹道对战房间</p>
          <p class="sys">[当前] 熊取天：在撮合</p>
          <p>[当前] 无味布布：在的</p>
          <p class="gift">[当前] 天马行空：欢迎</p>
          <p>您获得了 550 金币</p>
          <p class="sys">好友 [火小鸡] 上线了</p>
        </div>
        <div class="room-chat-tabs">
          <span class="is-active">当前</span><span>公会</span><span>私人</span>
        </div>
        <div class="room-chat-input"><b>当前</b><i></i><em>发送</em><em>表情</em></div>
      </div>

      <!-- 中下房间信息：roomSmallMapPanelBgAsset 244×119（room.xml x=505 y=425）
           缩略图走原版 image/map/{id}/samll_map.png；齿轮 → 选择地图 -->
      <div class="room-mapinfo">
        <div class="room-mapinfo-title">房间信息</div>
        <button class="room-map-thumb" type="button" data-action="toggle-map-picker" title="点击选择地图">
          <img id="roomMapThumb" src="assets/room/map-10000-small.png?v=37" alt="当前地图">
        </button>
        <span class="room-map-badge">全部</span>
        <div class="room-map-name" id="roomMapName">随机地图</div>
        <div class="room-map-time"><img src="assets/room/time-10s.png?v=37" alt="">10 秒</div>
        <button class="room-map-set" type="button" data-action="toggle-map-picker"
                title="选择地图" aria-label="选择地图"></button>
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
            <div class="cmp-round"><span>回合时间</span><img src="assets/room/time-10s.png?v=53" alt="10 秒"></div>
            <button type="button" class="cmp-close" data-action="close-map-picker" aria-label="关闭地图选择"></button>
          </div>
          <div class="cmp-preview">
            <div class="cmp-preview-img"><img id="cmpPreviewImg" src="assets/map-1156-thumb.jpg?v=53" alt="地图预览"></div>
            <div class="cmp-preview-side">
              <div class="cmp-preview-name" id="cmpPreviewName"></div>
              <div class="cmp-preview-desc" id="cmpPreviewDesc"></div>
            </div>
          </div>
          <div class="cmp-mapwrap"><div class="ddt-map-grid" id="ddtMapGrid"></div></div>
          <div class="cmp-foot"><button type="button" class="cmp-ok" data-action="close-map-picker">确定</button></div>
        </div>
      </div>

      <!-- 底部功能栏：toolbar.swf 9 个按钮（ToolBar.xml y=547：充值/商城/背包/邮件/任务/
           社交/设置/换频道/返回）。本轮只有「背包」可用（进入现有铁匠铺），其余置灰无动作 -->
      <div class="room-footbar">
        <button class="room-tool is-disabled" type="button" disabled title="充值：本轮未实现">
          <img src="assets/room/tool-supply.png?v=37" alt="充值"></button>
        <button class="room-tool is-disabled" type="button" disabled title="商城：本轮未实现">
          <img src="assets/room/tool-shop.png?v=37" alt="商城"></button>
        <button class="room-tool is-action" type="button" data-action="open-forge" title="背包 · 打开铁匠铺">
          <img src="assets/room/tool-bag.png?v=37" alt="背包"></button>
        <button class="room-tool is-disabled" type="button" disabled title="邮件：本轮未实现">
          <img src="assets/room/tool-email.png?v=37" alt="邮件"></button>
        <button class="room-tool is-disabled" type="button" disabled title="任务：本轮未实现">
          <img src="assets/room/tool-task.png?v=37" alt="任务"></button>
        <button class="room-tool is-disabled" type="button" disabled title="社交：本轮未实现">
          <img src="assets/room/tool-im.png?v=37" alt="社交"></button>
        <button class="room-tool is-disabled" type="button" disabled title="设置：本轮未实现">
          <img src="assets/room/tool-set.png?v=37" alt="设置"></button>
        <button class="room-tool is-disabled" type="button" disabled title="换频道：本轮未实现">
          <img src="assets/room/tool-turnto.png?v=37" alt="换频道"></button>
        <button class="room-tool is-disabled" type="button" disabled title="返回：本轮未实现">
          <img src="assets/room/tool-return.png?v=37" alt="返回"></button>
      </div>

      <p class="ddt-status room-status" id="ddtStatus"></p>
    </section>

    <!-- 手机端固定「开始战斗」兜底按钮：挂在房间层上但 position:fixed，
         不参与 #ddtRoom 的 transform:scale，避免缩放后热区与视觉错位。
         仅在窄屏/触摸设备显示，桌面端隐藏（仍用房间内原版星形按钮）。 -->
    <button class="room-start-fixed" type="button" data-action="start-battle" aria-label="开始战斗">
      <span>开始战斗</span>
    </button>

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
            <img class="ddt-strength-bg" src="assets/forge/store-strength-bg.jpg?v=53" alt="原版强化台背景" draggable="false">
            <div class="ddt-strength-cells" id="ddtStrengthCells"></div>
            <div class="ddt-success-rate" id="ddtSuccessRate"></div>
            <button class="ddt-strength-btn" type="button" data-action="strengthen" id="ddtStrengthBtn"
                    aria-label="确认强化" title="确认强化（原版 store.StrengthBtn）">
              <img src="assets/forge/btn-strength.png?v=53" alt="">
            </button>
            <div class="ddt-forge-result-art" id="ddtForgeResultArt" hidden></div>
          </div>
          <aside class="ddt-forge-side">
            <div class="ddt-forge-col">
              <h3><img src="assets/forge/tab-equip.png?v=53" alt="">装备栏（点击放入 5 号槽）</h3>
              <div class="ddt-forge-weapons" id="ddtForgeWeapons"></div>
            </div>
            <div class="ddt-forge-col">
              <h3><img src="assets/forge/tab-prop.png?v=53" alt="">道具栏（点击放入选中槽 / 拖到槽位）</h3>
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
  state.room = room;
  paintWalletChips(room.wallet);
  $('ddtPlayerName').textContent = room.playerName || '本地玩家';
  if (isLocalRoom()) {
    // 个人房间：原版 RoomManager.current 单房间语义，房号固定 1。
    const roomNo = state.layer?.querySelector('.room-head-title b');
    if (roomNo) roomNo.textContent = '1';
  }

  $('ddtWallet').innerHTML = `
    <span class="ddt-chip"><img src="assets/ui/icon-gold.png?v=53" alt=""><b>${fmt(room.wallet.coins)}</b><small>金币</small></span>
    <span class="ddt-chip"><img src="assets/ui/icon-stones.png?v=53" alt=""><b>${fmt(stoneTotal(room.wallet))}</b><small>材料</small></span>`;

  $('ddtEquipped').innerHTML = `
    <div class="ddt-label">当前武器</div>
    <div class="ddt-equipped-name">${esc(room.equipped.label)} <span>+${room.equipped.level}</span></div>
    <div class="ddt-attr">基础伤害 ${fmt(room.equipped.attackPrecise ?? room.equipped.attack)} · 强化等级 +${room.equipped.level}</div>`;

  // 贴身道具 3 格（RoomPropCell Z/X/C）：本轮不实现道具系统，
  // 保持原版空格外观（不把背包材料塞进贴身道具位）。
  // 地图选择：一次渲染全部地图卡片，封面同步加载（无 loading="lazy"）。
  // 卡片严格对齐原版 BaseMapItem：130×49 底图 mapItemBgAsset + 铺满的缩略图
  // samll_map_s.jpg + 143×62 选中框 mapItemSelectedAsset（外扩 8px），卡片本身无文字。
  // 点卡片只高亮当前项并更新 roomMapThumb / 右侧预览，完整战斗资源等到开始战斗。
  $('ddtMapGrid').innerHTML = room.maps.map((m) => {
    const src = mapThumbOf(m.id) || m.thumb || '';
    const active = m.id === room.mapId;
    return `
    <button class="ddt-map ${active ? 'is-active' : ''}" type="button"
            data-action="map" data-map="${esc(m.id)}" title="${esc(m.name)}" aria-label="选择地图 ${esc(m.name)}">
      <span class="ddt-map-bg"></span>
      ${src ? `<img src="${esc(src)}${src.includes('?') ? '&' : '?'}v=53" alt="" draggable="false">` : ''}
      <span class="ddt-map-sel"></span>
    </button>`;
  }).join('');

  $('ddtBot').innerHTML = `
    <div class="ddt-label">弱机器人（${isLocalRoom() ? '本地引擎规则' : '服务端固定规则'}）</div>
    <div class="ddt-bot-row">
      <div><b>${esc(room.bot.label)}</b><small>角度 ${room.bot.angle}° · 力度 ${room.bot.force} · 攻击倍率 ${room.bot.attackScale}</small>
      <small>不接大模型 · 无必中与额外伤害</small></div></div>`;

  // 战斗道具箱格子 = 武器格（本轮唯一可用的第二个功能）：
  // 图标优先原版房间持武图，点击直接切换装备（WeaponInfo / RoomPlayerItem 语义）。
  $('ddtWeaponList').innerHTML = `
    <div class="ddt-weapon-row">${room.weapons.map((w) => {
      const icon = weaponIconOf(w);
      return `
      <button class="ddt-weapon ${w.equipped ? 'is-active' : ''}" type="button"
              data-action="weapon" data-weapon="${esc(w.id)}"
              title="${esc(w.label)} 强化 +${w.level}" aria-label="装备 ${esc(w.label)}">
        ${icon ? `<img src="${icon}?v=37" alt="">` : ''}
        <span>${esc(w.label)}</span>
        <small>${esc(FORM_LABEL[w.weaponId] || '')} · 普通 ${esc(w.normalBallId ?? '')} / 大招 ${esc(w.specialBallId ?? '')}</small></button>`;
    }).join('')}</div>`;

  // 四种形态已是四把独立武器（各自的 TemplateID / 普通弹 / 大招弹），
  // 房间不再提供「切换外观」，直接点武器卡片即可。
  const appPanel = $('ddtAppearancePanel');
  if (appPanel) { appPanel.hidden = true; appPanel.innerHTML = ''; }

  const continueBtn = state.layer.querySelector('[data-action="continue-cards"]');
  if (continueBtn) {
    const pending = room.pendingReward;
    continueBtn.hidden = !pending || pending.picksUsed >= pending.maxPicks;
    if (pending) continueBtn.textContent = `继续翻牌（${pending.picksUsed}/${pending.maxPicks}）`;
  }
  // 房间常驻文案不再写状态条（正式界面不显示开发提示），只保留错误提示能力。

  // 房间信息面板（对应原版 smallMapInfoPanel 的地图预览 / 名称 / 10 秒出手时间）。
  const currentMap = room.maps.find((m) => m.id === room.mapId);
  const thumb = $('roomMapThumb');
  const thumbSrc = mapThumbOf(currentMap?.id) || currentMap?.thumb || 'assets/map-1156-thumb.jpg';
  const thumbUrl = `${thumbSrc}${thumbSrc.includes('?') ? '&' : '?'}v=53`;
  if (thumb) thumb.src = thumbUrl;
  const mapName = $('roomMapName');
  if (mapName) mapName.textContent = currentMap?.name || room.mapName || '随机地图';
  const mapTrait = $('roomMapTrait');
  if (mapTrait) mapTrait.textContent = currentMap?.trait || room.mapName || '';

  // 选图弹窗右侧预览：原版 ChallengeChooseMapView 的地图名图 / 大预览 / 描述区。
  // 关卡名图用原版 icon.png（仅仓库导出的地图有，缺失时回退文字名）；大预览与卡片同源 thumb。
  const pvName = $('cmpPreviewName');
  const pvImg = $('cmpPreviewImg');
  const pvDesc = $('cmpPreviewDesc');
  if (pvName) pvName.textContent = currentMap?.name || room.mapName || '随机地图';
  if (pvImg) pvImg.src = thumbUrl;
  if (pvDesc) pvDesc.textContent = currentMap?.trait || '';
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

async function onLayerClick(event) {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  try {
    if (action === 'room-tip') {
      setStatus(target.dataset.tip || '服务端单机版暂未接入该功能');
      return;
    }
    if (action === 'toggle-map-picker') {
      const picker = $('roomMapPicker');
      if (picker) picker.hidden = !picker.hidden;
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
      const room = await dataApi.setMap(mapId);
      renderRoom(room);
      return;
    }
    if (action === 'weapon') {
      // SOURCE: RoomPlayer.currentWeapInfo ← PlayerInfo.WeaponID（slot 6 主武器）。
      if (isLocalRoom()) {
        renderRoom(persistLocalRoom({ weaponId: target.dataset.weapon }));
        return;
      }
      renderRoom(await dataApi.equipWeapon(target.dataset.weapon));
      return;
    }
    if (action === 'open-forge') {
      if (isLocalRoom()) { setStatus('个人房间的铁匠铺暂未接入'); return; }
      state.forgeOpen = true;
      $('ddtRoom').hidden = true;
      $('ddtForge').hidden = false;
      window.__GUNNY_HOOKS__?.audioPause?.();
      renderForge(await dataApi.getForge());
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
      await startBattle(target);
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

async function startBattle(button) {
  // 两个开始按钮（房间内原版 / 手机端固定兜底）同步禁用与反馈，避免重复点击。
  const allStarts = [...document.querySelectorAll('[data-action="start-battle"]')];
  allStarts.forEach((b) => { b.disabled = true; });
  // 立即给出可见反馈：手机端点开始后房间层可能短暂"看起来没变化"，
  // 按钮文字与状态条同时更新，明确已进入加载流程。
  const labels = allStarts.map((b) => b.querySelector('.room-start-label')).filter(Boolean);
  const fixed = document.querySelector('.room-start-fixed span');
  labels.forEach((el) => { el.textContent = '加载中'; });
  if (fixed) fixed.textContent = '加载中…';
  const local = isLocalRoom();
  const loadout = local ? readLocalRoom() : null;
  const mapId = local ? loadout.mapId : state.room?.mapId;
  try {
    // SOURCE: BaseRoomView.__startClick() → checkCanStartGame() → startGame()
    // → sendGameStart() → RoomLoadingState（加载所选地图）→ GameView。
    // 「开始战斗」是明确的战斗意图：先加载选中地图的完整资源并等游戏就绪，
    // 资源就绪后才开局计时（避免加载期间倒计时空转）。
    setStatus('正在加载地图资源…', false);
    const ready = window.__GUNNY_HOOKS__?.enterBattle
      ? await window.__GUNNY_HOOKS__.enterBattle(mapId,
        local ? { weaponId: loadout.equipped.weaponId } : undefined)
      : true;
    if (!ready) {
      setStatus('地图加载失败，请点击重试', true);
      return;
    }
    if (!local) {
      const result = await dataApi.startBattle();
      state.currentBattleId = result.battleId;
    }
    // 原版 GameViewBase 按 LoadMapsItems.xml 的 BackMusic 播放战斗音乐；
    // 地图编号 ≠ 音乐编号（如 1157 -> 1071），映射见 audio-scenes.js。
    window.__GUNNY_HOOKS__?.audioScene?.('battle', mapId);
    hideLayer();
    setStatus('', false);
    window.__GUNNY_HOOKS__?.playSound?.('008');
  } finally {
    allStarts.forEach((b) => { b.disabled = false; });
    labels.forEach((el) => { el.textContent = '开始'; });
    if (fixed) fixed.textContent = '开始战斗';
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

/** 结算弹窗「再战一局」在服务端模式下改为返回房间。 */
export async function returnToRoom() {
  const modal = $('modal');
  if (modal) { modal.hidden = true; modal.classList.remove('is-result'); }
  window.clearInterval(state.cardTimer);
  state.cardTimer = 0;
  try {
    const room = await dataApi.leaveBattle();
    renderRoom(room);
  } catch (error) {
    console.warn('[ddt] 返回房间失败', error);
  }
  showLayer();
}

/** 刷新页面后，从房间入口恢复未翻完的奖励盘。 */
export async function reopenSettlement() {
  const room = await dataApi.getRoom();
  const pending = room?.pendingReward;
  const last = room?.lastResult;
  if (!pending || !last) { setStatus('没有可继续领取的奖励盘', true); return; }
  state.currentBattleId = pending.battleId;
  const hooks = window.__GUNNY_HOOKS__;
  if (!hooks?.showResult) { setStatus('结算界面尚未就绪，请稍后重试', true); return; }
  hideLayer();
  hooks.showResult({
    winner: last.winner,
    stats: last.stats || {},
    round: last.stats?.round || 1,
    battleId: pending.battleId,
  });
}

// ---------------------------------------------------------------- 战后九宫格翻牌

function cardHtml(card) {
  return `
    <button class="result-card ${card.revealed ? 'is-flipped' : ''}" type="button"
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
 * 复用原版九宫格 DOM/CSS/卡背素材；奖励内容只有服务端翻牌后才下发。
 */
export async function renderServerCards({ resultData, sound, showToast }) {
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
  if (!battleId) {
    row.innerHTML = '<p class="ddt-cards-error">奖励盘尚未就绪，请返回房间后重试</p>';
    return;
  }
  state.currentBattleId = battleId;

  let board;
  try { board = await dataApi.getRewards(battleId); } catch (error) {
    row.innerHTML = `<p class="ddt-cards-error">读取奖励盘失败：${esc(error.message)}</p>`;
    return;
  }

  let picksUsed = board.picksUsed;
  let closed = board.status === 'closed';
  let busy = false;
  const tally = { coins: 0, stones: 0 };
  const MAX = board.maxPicks;

  row.style.setProperty('--card-columns', '3');
  row.innerHTML = board.cards.map(cardHtml).join('');
  const cards = [...row.querySelectorAll('.result-card')];
  for (const card of cards) {
    const info = board.cards[Number(card.dataset.card)];
    if (!info?.revealed) continue;
    fillPrize(card, info.reward);
    if (info.reward?.kind === 'coin') tally.coins += Number(info.reward.amount || 0);
    else tally.stones += Number(info.reward?.amount || 0);
  }

  const refresh = () => {
    if (sumEl) sumEl.textContent = `已翻开 ${picksUsed}/${MAX} · 金币 +${fmt(tally.coins)} · 材料 +${fmt(tally.stones)}`;
    if (balanceEl && board.wallet) {
      balanceEl.textContent = `存档余额：金币 ${fmt(board.wallet.coins)} · 材料 ${fmt(stoneTotal(board.wallet))}`;
    }
  };

  const finish = (auto) => {
    window.clearInterval(state.cardTimer);
    state.cardTimer = 0;
    for (const card of cards) if (!card.classList.contains('is-flipped')) card.classList.add('is-disabled');
    if (timer) timer.textContent = auto ? '翻牌时间到 · 剩余次数可在房间继续领取' : '翻牌结束';
    showToast?.(auto ? '倒计时结束，未翻卡片可在房间继续领取' : '翻牌完成', { duration: 2200 });
  };

  if (claimBtn) {
    claimBtn.disabled = false;
    claimBtn.textContent = '返回房间 / 稍后继续翻牌';
    claimBtn.onclick = () => { returnToRoom(); };
  }
  refresh();

  if (closed) {
    for (const card of cards) card.classList.add('is-disabled');
    if (timer) timer.textContent = '本局翻牌已完成';
  } else {
    let remaining = 5;
    if (timer) timer.textContent = `翻牌倒计时 ${remaining}s`;
    // 原版 CardCountDown.as：067 起始提示 + 014 每秒滴答。
    sound?.play?.('067');
    state.cardTimer = window.setInterval(() => {
      remaining -= 1;
      if (timer) timer.textContent = `翻牌倒计时 ${Math.max(0, remaining)}s`;
      if (remaining > 0) sound?.play?.('014');
      if (remaining <= 0) finish(true);
    }, 1000);
  }

  row.onclick = async (event) => {
    const card = event.target.closest('.result-card');
    if (!card || busy || closed || card.classList.contains('is-flipped') || card.classList.contains('is-disabled')) return;
    const cardIndex = Number(card.dataset.card);
    busy = true;
    card.classList.add('is-disabled');
    const requestId = dataApi.newRequestId();
    try {
      sound?.play?.('008');
      const result = await dataApi.claimCard(battleId, cardIndex, requestId);
      sound?.play?.('048');
      card.classList.remove('is-disabled');
      card.classList.add('is-flipped');
      fillPrize(card, result.reward);
      if (result.reward?.kind === 'coin') tally.coins += Number(result.reward.amount || 0);
      else tally.stones += Number(result.reward?.amount || 0);
      picksUsed = result.picksUsed;
      closed = result.status === 'closed' || picksUsed >= MAX;
      board.wallet = result.wallet;
      paintWalletChips(result.wallet);
      refresh();
      if (balanceEl) balanceEl.textContent = `存档余额：金币 ${fmt(result.wallet.coins)} · 材料 ${fmt(stoneTotal(result.wallet))}`;
      if (closed) {
        for (const c of cards) if (!c.classList.contains('is-flipped')) c.classList.add('is-disabled');
        window.clearInterval(state.cardTimer);
        if (timer) timer.textContent = '本局翻牌已完成';
      }
    } catch (error) {
      card.classList.remove('is-disabled');
      showToast?.(`翻牌失败：${error.message}`, { alert: true });
      // 重试或并发导致的已领卡：重新同步服务端盘面，避免界面与存档不一致。
      try {
        const fresh = await dataApi.getRewards(battleId);
        const info = fresh.cards[cardIndex];
        if (info?.revealed) {
          card.classList.add('is-flipped', 'is-disabled');
          fillPrize(card, info.reward);
        }
        picksUsed = fresh.picksUsed;
        closed = fresh.status === 'closed';
        refresh();
      } catch { /* keep current view */ }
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
  };
  window.__GUNNY_SERVER_UI__ = hooks;
  return hooks;
}

export async function initServerMode() {
  createHooks();
  const local = isLocalRoom();
  if (!dataApi.isServer() && !local) return; // ?map= / test / cheat 直达战斗，保持原样

  buildLayer();

  // 先把房间骨架显示出来，再去取房间数据：首屏不再被「战斗加载」画面盖住，
  // 用户打开页面看到的就是房间，席位/武器等内容随后填充（通常不到一帧网络往返）。
  showLayer();

  // 静态站没有服务端，房间层由本地状态驱动。暴露给 main.js：暂停结束 / 结算
  // 翻牌后回房都走同一个入口，等价于原版 TakeOutCardController.setState()
  // → StateManager.setState(MATCH_ROOM) 且 RoomManager.current 不重置。
  if (local) {
    window.__GUNNY_ROOM_UI__ = {
      isLocalRoom: () => true,
      returnToRoom() {
        if (!state.layer) return false;
        state.room = readLocalRoom();
        renderRoom(state.room);
        showLayer();
        return true;
      },
      getLoadout() {
        const room = readLocalRoom();
        return { mapId: room.mapId, weaponId: room.equipped.weaponId };
      },
    };
    renderRoom(readLocalRoom());
    showLayer();
    return;
  }

  dataApi.on('wallet', (wallet) => paintWalletChips(wallet));
  dataApi.on('room', (room) => {
    if (!state.layer?.hidden && !state.forgeOpen && $('ddtRoom') && !$('ddtRoom').hidden) renderRoom(room);
  });
  dataApi.on('battle_start', (data) => {
    state.currentBattleId = data.battleId;
    hideLayer();
  });
  dataApi.on('battle_end', (data) => {
    state.currentBattleId = data.battleId;
  });
  dataApi.on('forge', (forge) => {
    if (state.forgeOpen) renderForge(forge);
  });

  try {
    const room = await dataApi.getRoom();
    // 服务端房间状态是权威。URL 的 ?map= 只做展示同步（replaceState，不重载），
    // 绝不在进房时 location.replace —— 那会提前拉取地图完整资源并重载页面。
    // 真正的地图资源由「开始战斗」经 enterBattle(room.mapId) 加载。
    const urlMap = params.get('map');
    if (urlMap !== room.mapId) {
      const next = new URL(location.href);
      next.searchParams.set('map', room.mapId);
      history.replaceState(null, '', next.href);
    }
    renderRoom(room);
    showLayer();
  } catch (error) {
    console.error('[ddt] 房间初始化失败', error);
    setStatus(`房间加载失败：${error.message}`, true);
    showLayer();
  }
}

export default { initServerMode, renderServerCards, returnToRoom, paintWalletChips };
