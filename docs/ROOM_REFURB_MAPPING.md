# 对战房间页面：原版对照 / 素材清单 / 功能状态

本轮只改 `/Users/123jiaru/Desktop/project/game/boomboom` 的**房间前端**。
未触碰 Go、未改战斗页、未改伤害/强化/地图物理/结算，未新增底部功能。

---

## 1. 当前房间的实际入口

| 作用 | 文件与位置 |
|---|---|
| 生成房间 DOM | `dist/js/server-mode.js` → `buildLayer()` 第 93 行 |
| 渲染房间数据 | `dist/js/server-mode.js` → `renderRoom(room)` 第 359 行 |
| 等比缩放 | `dist/js/server-mode.js` → `fitRoom()` 第 352 行 |
| 进入房间层 | `dist/js/server-mode.js` → `showLayer()` 第 769 行 |
| 房间样式 | `dist/styles-room.css`（仅作用于 `.ddt-room.room-classic`） |
| 样式引入 | `dist/index.html` 第 18 行 `styles-room.css?v=38` |
| 资源目录 | `dist/assets/room/`（62 个文件） |
| 数据来源 | `GET /api/server/room`（房间/地图/武器/钱包），`POST /api/server/room/map`、`/api/server/room/weapon` |

原版源码里房间是 `MatchRoomState → MatchRoomView`；网页没有 Flash 状态机，
由 `server-mode.js` 直接生成同一套区域结构，事件走 `data-action`。

---

## 2. 原版源码/方法 → 网页实现 → 素材 → 缺失点

| 原版 | 网页位置 | 使用素材 | 缺失 / 差异 |
|---|---|---|---|
| `MatchRoomView.initView()` bigMapInfoPanel `room.xml:81 (418,5)` | `.room-match` | `match-preview.png` | 位图自带信息条；撮合倒计时为静态「03」，无真实撮合 |
| `MatchRoomView.initTileList()` `SimpleTileList(2)` 4×`RoomPlayerItem` | `.room-seats` + `.room-seat` ×4 | `seat-red/open/closed.png` | 只有房主卡有数据；空位不可点击开/关 |
| `RoomPlayerItem.updateInfoView()` 等级/VIP/公会/信号 | `.room-seat-lv` / `.room-seat-signal` / `.room-seat-host-top` | `signal-green.png` | VIP 图标、公会徽章、结婚/师徒/宠物头未接入 |
| `RoomRightPropView` `(762,15)` 244×414 | `.room-props` | `right-props.png` | 素材 4 处越南语标题已擦除，改中文 DOM |
| `RoomPropCell` Z/X/C 3 格 `upCellsContainer (27,105)` | `.room-cells-3` | 素材自带格子 | 本轮不实现道具系统，保持空格 + Z/X/C 标注 |
| `downCellsContainer` 2×4 8 格 | `.room-cells-8` | 素材自带格子 | 作为**武器格**使用（本轮第二个功能） |
| `RoomViewerItem` 观战 `(798,367)` | `.room-viewer` | `viewer-close.png` | 素材底部自带观战块；观战无逻辑，只显示空缺 X |
| `asset.room.inviteButton (761,453)` | `.room-mini-btn.invite` | `btn-invite.png` | 按钮禁用，无邀请流程 |
| `asset.room.crossZoneButton (825,451)` | `.room-mini-btn.cross` | `btn-crosszone.png` | 按钮禁用，无跨区 |
| `asset.room.cancelButton (901,420)` | `.room-start` | `cancel.png` | 原版是「取消/退出房间」，单机版无房间列表，该位置承担「开始战斗」 |
| `MatchRoomBigMapInfoPanel` 自由战图标 `(39,339)` | `.room-free-box` | `icon-free.png` | 模式切换无逻辑 |
| `MatchRoomSmallMapInfoPanel (505,425)` | `.room-mapinfo` | `map-info.png` | 缩略图 150×72，原版矩形 223×90 |
| `BaseSmallMapInfoPanel.solvePath()` `samll_map.png` | `mapThumbOf()` 第 68 行 | `map-1002/1157/1049/10000-small.png` | 只有 4 张图有原版缩略图，其余回退项目战斗缩略图 |
| `roomSmallMapInfoPanelButtton (183,59)` 齿轮 | `.room-map-set` | `map-btn.png` | 改为「选择地图」入口（原版打开房间设置） |
| `ChooseMapView` / `BaseMapItem` | `#roomMapPicker` | `map-item.png` / `map-item-sel.png` | 只做选择，不改房间名/密码/回合时间 |
| `MainToolBar` 9 按钮 `ToolBar.xml y=547` | `.room-footbar` | `tool-*.png` | 仅「背包」可用（进现有铁匠铺），其余 disabled |
| `ChatManager.view` 左下聊天 | `.room-chat` | 无（纯 DOM） | 外观保留，不接输入/发送 |
| `BaseRoomState.enter()` `playMusic("065")` | `__GUNNY_HOOKS__.audioScene('room')` | `dist/assets/audio/bgm-room-065.mp3` | 音源独立，非 audio.swf 短音效 |
| `RoomLoadingState` 进战斗加载 | 未实现 | — | 点「开始」直接进战斗，无加载态 |

---

## 3. 素材清单（全部来自原版，无自绘）

原 SWF：
- `Gunny/Source Flash/FlashSV1/ui/vietnam/swf/room.swf`
- `Gunny/Source Flash/FlashSV1/ui/vietnam/swf/toolbar.swf`
导出工具：`Gunny/ffdec/ffdec-cli.jar`（`-format image:png,sprite:png,button:png`）

| 用途 | 文件 | 导出符号 / 原始路径 |
|---|---|---|
| 房间底/面板九宫格 | `room-frame.png` | `room.leftTop / topCenter / rightTop / leftCenter / center / rightCenter / leftBottom / bottomCenter / rightBottom`（9×40×40 拼 120×120） |
| 玩家位（有玩家·红队） | `seat-red.png` | `asset.room.view.roomPlayerItemRedBGAsset` 170×203 |
| 玩家位（空·开启） | `seat-open.png` | `roomPlayerItemCloseBGAsset`（越南语已擦） |
| 玩家位（空·关闭/等待） | `seat-closed.png` | `roomPlayerItemWaitBGAsset`（越南语已擦） |
| 玩家位（蓝队/黄底） | `seat-blue.png` / `seat-yellow.png` | `roomPlayerItemBlueBGAsset` / `YellowBGAsset` |
| 房主标识 | — | `roomPlayerItemHostAsset` 为越南语位图，改用中文文字 |
| 信号 | `signal-green/red/yellow.png` | `asset.room.view.roomSignalGreen/Red/YellowAsset` |
| 准备标记 | `ready.png` | `roomPlayerItemReadyIconAsset` |
| 中间撮合大图 | `match-preview.png` | `mathRoomBigMapInfoPanelBgAsset`（343×544 裁到 343×400） |
| 自由战图标 | `icon-free.png` | `freeModeIconAsset` |
| 撮合文案底 | `matching-text.png` | `matchingTxtAsset`（未使用，文案改 DOM） |
| 右侧道具栏 | `right-props.png` | `RoomRightPropViewBGAsset` 244×414（4 处越南语标题擦除） |
| 道具格/悬停 | `prop-cell.png` / `prop-cell-over.png` | `dropCellBgAsset` / `dropCellOverBgAsset` 49×52 |
| 观战三段 | `viewer-l/m/r.png` | `ViewerBgLeft/Middle/Right` |
| 观战空缺 | `viewer-close.png` | `asset.room.ViewerClose` 41×43 |
| 观战等待 | `viewer-wait.png` | `ViewerWaiting` 86×25 |
| 邀请 | `btn-invite.png` | `inviteBtnAsset` 53×72 |
| 跨区 | `btn-crosszone.png` | `crossZoneBtnAsset` 66×78 |
| 星形主按钮 | `cancel.png` | `cancelBtnAsset` 126×148 |
| 房间信息面板 | `map-info.png` | `roomSmallMapPanelBgAsset` 244×119（标题已擦） |
| 地图项 | `map-item.png` / `map-item-sel.png` | `mapItemBgAsset` 130×49 / `mapItemSelectedAsset` 143×62 |
| 选图齿轮 | `map-btn.png` | `roomSmallMapInfoPanelBtnAsset` 49×50 |
| 出手时间 | `time-10s.png` | `10secondsAsset` |
| 底部 9 按钮 | `tool-supply/shop/bag/email/task/im/set/turnto/return.png` | `toolbar.swf`：`supplyBtnAsset`/`shopBtnAsset`/`bagBtnAsset`/`emailBtnAsset`/`taskBtnAsset`/`imBtnAsset`/`setBtnAsset`/`turntoBtnAsset`/`returnBtnAsset`（48×48，supply 112×48） |
| 黑白家电持武图 | `arm-television.png` … `arm-television4.png` | `Gunny/Resource/v1.1/image/arm/television[2/3/4]/00.png` 78×78 |
| 原版地图缩略图 | `map-1002/1157/1049/10000-small.png` | `Gunny/Resource/v1.1/image/map/{id}/samll_map.png` 295×107 |

> 截图（用户提供的两张）只作为版式参考，未裁切任何区域作为资源。

---

## 4. 真正可用的功能（2 个）

**① 选择地图**
- 入口：房间信息面板缩略图 / 右下齿轮（`.room-map-thumb`、`.room-map-set`）
- 界面：`#roomMapPicker`，2 列地图项，选中项换 `map-item-sel.png`
- 提交：`POST /api/server/room/map`
- 结果：缩略图、地图名、房间数据同步更新（实测切到「玛雅废墟」1049，缩略图换成 `map-1049-small.png`）

**② 从战斗道具箱换武器**
- 入口：右侧「战斗道具箱」8 格（`#ddtWeaponList`）
- 数据：`room.weapons`，图标 `weaponIconOf()` 第 73 行（黑白家电用 `arm-television.png`）
- 提交：`POST /api/server/room/weapon`
- 结果：格子高亮、玩家卡片武器名、战斗开局的 `weaponInstanceId` 一并更新
- 「极·黑白家电」已可用（服务端实例 `wi_local-player_appliance`，强化 +1）
- 四态外观本轮**不启用**：原版房间没有可靠的四态切换入口，按提示词只保留默认 `television`

---

## 5. 未实现 / 已禁用（不伪造流程）

邀请、跨区、观战、聊天输入、邮件、任务、社交、设置、换频道、返回、充值、商城、
房间设置（改名/密码/回合时间）、撮合倒计时、开始前的准备状态、多人开/关位。

处理方式：按钮 `disabled` + 原版图标置灰（`filter: grayscale`），点击无动作、不发请求。

底部只有「背包」保留可用（打开已有铁匠铺），因为它是既有功能，不属于本轮新增。

---

## 6. 因缺少原版资源而留空/降级的区域

- **整屏房间背景**：`room.swf` 只导出到 `asset.room.roomBg` 的 9 个 40×40 切片（面板底），
  没有独立的全屏房间背景图。当前用该九宫格 `border-image` 铺满 1000×690，
  因此外框比原版截图的雕花木梁细。
- **房主标识**：`roomPlayerItemHostAsset` 是越南语位图，改用中文「房主」红底文字。
- **「全部」印章**：没有可确认的原版中文素材，不显示。
- **玩家立绘**：Flash 的 `RoomCharacter` 是逐层换装（`equip/arm` 分层拼），未移植；
  当前用既有的 `portrait-player.png`。
- **中文 UI 文案**：原版是越南语位图字，全部改为 DOM 文字（同色描边）。

---

## 7. 是否自行生成/绘制图片

**没有。**
本次新增的 62 个资源文件全部来自 `room.swf` / `toolbar.swf` 的 FFDec 导出，
或直接复制自 `Gunny/Resource/v1.1/image/{arm,map}`。
唯一的图像处理是**擦除原图上的越南语文字**（水平邻域插值填充），没有新增像素内容。

---

## 8. 已知差距

1. 外框没有原版粗雕花木梁（无全屏背景素材，见第 6 节）。
2. 玩家位只渲染房主一张有数据卡；其余 3 位是原版空位素材，不可开/关。
3. 撮合条是静态外观（「03 / 自由战 / 撮合中，请等待……」），无计时逻辑。
4. 地图缩略图只有 4 张来自 `samll_map.png`，其余用项目已有战斗缩略图（真实资源，非伪造）。
5. 「开始」按钮占用了原版 cancelButton 的位置与素材，因为单机版没有「退出房间」语义。
