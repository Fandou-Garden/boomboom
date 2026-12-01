# 房间、战场与死亡结算的美术核对

## 可见差异

| 位置 | 修改前实测 | 本次处理 |
| --- | --- | --- |
| 手机横屏房间 | 844×390 时舞台宽约 530，武器触区约 25×28，同时出现两个开始按钮和固定撮合倒数 | 按横屏视口分栏，舞台宽 832，武器格约 51×59，整张地图预览可点，保留一个开始按钮 |
| 选图 | 240×133 的列表缩略图也用来填充大预览 | 12 张地图各自从已发布前景、背景合成 720×398 的 WebP，只有选中的地图请求大图。列表仍用 JPEG 缩略图 |
| 战场 | 跟拍时背景边缘有接缝，角色待机存在额外的纵向位移，无风状态还有装饰箭头 | 单次绘制覆盖视口的背景，待机使用固定姿势，风向和上回合风力读取战斗快照 |
| 阵亡 | 两张战斗图集中都已有灰白女性幽灵，画面却显示手绘小幽灵并逐渐消失 | 直接绘制阵亡方图集的第 36 帧，角色上浮后停在战场，收起角色血条及挡脸的落点标记 |
| 结算 | 在墓碑动画结束后直接进入卡牌界面，缺少战场上的胜负提示 | 最后一轮结算后显示胜负，保留战场约 3 秒，再进入胜局翻牌或败局重试 |

## 本地素材与依据

以仓库根目录为起点。

- 房主全身图使用 `dist/assets/ui/room-character.png`。经典女性战斗图分别使用 `dist/assets/character-player-sheet.png` 和 `dist/assets/character-enemy-sheet.png`。战斗表每格 114×95，第 36 帧位于第三行、第十一列，序号从零开始。
- 两个武器家族分别可查 `../boom_img/weapon/极黑白家电_Stelevision/arm/Stelevision/1/` 和 `../boom_img/weapon/极司马砸缸_Sbrick/arm/Sbrick/1/`。房间按钮读取装备数据已有图标。
- 大地图预览来自本项目 `dist/assets/map-<id>-back.jpg` 和 `map-<id>-fore.png`。只更新预览可运行 `python3 scripts/gen-map-assets.py --room-previews`。
- `../Gunny/Source Flash/src/game/objects/GamePlayer.as` 的 `die()` 在 847 行，移除武器、隐藏血条并把灵魂移至角色位置上方 70 个世界像素。`ddt/view/character/GameCharacter.as` 的 `drawSoul()` 引用了帧 36。本项目使用已合成的角色帧。0.4 秒上浮过渡属于本项目的表现选择。
- `../Gunny/Source Flash/src/game/view/GameView.as` 的 `__gameOver()` 将结算动作加入地图队列。`game/actions/GameOverAction.as` 的构造函数默认时长 3000 ms，`execute()` 等地图运动和动作队列结束后才显示胜负并开始计时。本项目沿用战斗引擎的命中与坠落结算，以前台动画时间计胜负停顿。
- 当前发布目录未查到可独立加载的 `tombAsset`、`ghostShineAsset`、`winAsset`、`lostAsset` 原片。场上胜负使用中文文字，现有卡背继续使用 `dist/assets/ui/card-back.png`。

## 公开资料与素材检索

- 4399 的早期操作说明记载，玩家在房间信息处更改地图。竞技系统页面可核对风力显示及战斗信息的位置。[房间操作说明](https://news.4399.com/dandantang/youxigonglue/200910-21-41290.html) · [竞技系统说明](https://web.4399.com/ddt/youxitese/201101/04-39023.html)
- 查到的公开原版资料可供对照，其中没有确认到明确许可再分发的同版房间及战斗整套美术包。本次游戏内使用项目已有素材。检索到的独立作者 CC0 素材包含对话框九宫格边框、羊皮纸面板和格子，可作来源备查。[Kenney 的边框包](https://kenney-assets.itch.io/fantasy-ui-borders) · [zwonky 的面板包](https://opengameart.org/content/parchment-gui)

## 运行验证

浏览器横屏触摸模拟覆盖 568×320、844×390 和 1068×681。静态版与 Node 版均验证了选图和开战。死亡计时验收使用隔离测试局，把目标设为 1 HP，再经弹道、碰撞、伤害和结算链触发阵亡。手机尺寸浏览器记录中胜局出现九张牌，败局出现重试入口。实体手机的帧率与触感仍待验证。
