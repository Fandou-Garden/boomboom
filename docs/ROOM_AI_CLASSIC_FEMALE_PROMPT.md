# 房间 AI 经典原皮女性人物开发提示词

将以下内容完整交给开发代理执行。

## 目标

在 `boomboom` 房间页面中，AI 玩家只使用 Gunny 原版最经典的女性默认人物外观。

人物要求：

- 女性角色。
- 原版默认外观，也就是经典原皮。
- 不使用现代新角色、不使用截图裁剪、不使用 AI 生成图片。
- 不做复杂换装、宠物、翅膀、光效、称号特效或动态立绘。
- 房间里只需要一个最简单的 AI 人物模型。
- 如果某一层素材无法确认用途，保持空白，不自行补画。

本任务只处理房间人物显示，不处理 Go 版本、不处理战斗数值、不处理强化和后端迁移。

## 只读参考仓库

允许修改：

```text
/Users/123jiaru/Desktop/project/game/boomboom
```

只读参考：

```text
/Users/123jiaru/Desktop/project/game/Gunny
/Users/123jiaru/Desktop/project/game/boom_img
```

## 已确认的原版源码入口

先阅读这些文件，不能只按文件名猜实现：

```text
Gunny/Source Flash/src/room/view/RoomPlayerItem.as
Gunny/Source Flash/src/room/view/RoomViewerItem.as
Gunny/Source Flash/src/room/view/roomView/MatchRoomView.as
Gunny/Source Flash/src/room/model/RoomPlayer.as
Gunny/Source Flash/src/game/view/character/RoomCharacter.as
Gunny/Source Flash/src/game/view/character/GameCharacter.as
Gunny/Source Flash/src/game/view/playerThumbnail/PlayerThumbnail.as
Gunny/Source Flash/src/game/view/playerThumbnail/HeadFigure.as
Gunny/Source Flash/src/room/view/RoomPlayerItemPet.as
```

重点核对：

- `RoomPlayerItem.as` 中 `_characterContainer`、`_chracter` 的创建和位置。
- `RoomPlayerItem.as:521-541` 附近人物容器的坐标和缩放。
- `RoomPlayerItem.as` 使用的 `RoomCharacter` 创建入口。
- `HeadFigure.as` 如何从 `characterBitmapdata` 或 `thumbnail` 生成头像。
- `PlayerThumbnail.as` 的头像尺寸和方向处理。
- `MatchRoomView.as` 中房间玩家槽位和 AI/NPC 的实际进入方式。
- 空槽、房主、准备状态和 AI 状态分别使用什么原版资源。

不要把 `NPC` 服务端脚本误认为房间人物绘制入口。房间人物应以 `RoomPlayerItem`、`RoomCharacter`、`PlayerThumbnail` 的实际调用链为准。

## 已确认的女性原皮资源

原版女性默认装备资源位于：

```text
Gunny/Tank.Flash/resource/v1.1/image/equip/f/
```

优先核对以下 `show.png`：

```text
Gunny/Tank.Flash/resource/v1.1/image/equip/f/face/default/1/show.png
Gunny/Tank.Flash/resource/v1.1/image/equip/f/suits/default/1/show.png
Gunny/Tank.Flash/resource/v1.1/image/equip/f/head/default/1/show.png
Gunny/Tank.Flash/resource/v1.1/image/equip/f/glass/default/1/show.png
Gunny/Tank.Flash/resource/v1.1/image/equip/f/cloth/default/1/show.png
Gunny/Tank.Flash/resource/v1.1/image/equip/f/hair/default/1/b/show.png
Gunny/Tank.Flash/resource/v1.1/image/equip/f/eff/default/1/show.png
```

同时核对对应的 `2`、`3` 方向/状态文件，但不能擅自把它们当成房间静态立绘。必须按照 `RoomCharacter.as` 和原版人物加载逻辑确认：

- 哪些是房间 `show` 图。
- 哪些是战斗 `game` 图。
- 哪些属于女性默认脸、发型、衣服、头部、眼镜和特效。
- 哪些文件只是装备图层，不能单独显示。

原版人物定义还可参考：

```text
Gunny/Tank.Flash/flash/characterdefine.xml
```

不要优先使用下面这些训练场人物图，除非源码确认房间原版确实使用它们：

```text
Gunny/Tank.Flash/flash/ui/vietnam/img/trainer/character/male.png
Gunny/Tank.Flash/flash/ui/vietnam/img/trainer/character/female.png
```

它们可能属于训练场或其他页面，不一定是普通匹配房间的人物资源。

## 实现方式

1. 先读取现有 `boomboom` 房间入口、玩家槽位组件和资源加载代码。
2. 找出当前 AI 人物使用的图片和 DOM/CSS 结构。
3. 删除或停用自制人物、现代头像卡片和临时占位人物。
4. 根据 `RoomPlayerItem.as` 的层级，使用原版资源组合出一个女性默认原皮人物。
5. 如果原版是多层装备组合，必须按原版顺序叠加，不能把各层随意拼接。
6. 保持原版人物比例、锚点、位置和显示区域。
7. 只显示一个固定 AI 人物；不实现人物编辑器。
8. AI 名称、等级和武器可以沿用当前项目已有数据，但人物图片必须来自原版资源。
9. 如果不能确认某张素材的用途，不要猜，改为显示原版空槽或隐藏该层。

禁止：

- 生成 PNG、SVG、Canvas 绘制人物或 CSS 绘制人物。
- 从用户截图中抠人物。
- 使用网络人物图片。
- 修改原版人物颜色。
- 自己设计新的人物框。
- 为了“更好看”添加光晕、阴影、渐变或特效。
- 顺便改动战斗人物、玩家角色、武器物理或 Go 代码。

## 验收

必须提供：

1. 房间初始状态截图。
2. AI 人物显示截图。
3. AI 槽位为空时的截图或对照。
4. 人物比例与原版房间槽位的对照截图。
5. 实际使用的每一张人物素材路径。
6. 原版源码对应的类名、函数名和行号。

验收标准：

- AI 是女性人物。
- 使用 Gunny 原版默认女性资源。
- 视觉上是最经典、最简单的原皮，不是新设计角色。
- 人物不会占满整个房间卡片。
- 人物位置、层级和比例接近 `RoomPlayerItem.as` 的原版逻辑。
- 不出现自制人物图片。
- 不出现截图裁剪资源。
- 不出现无法追溯来源的图片。

如果当前 `boomboom` 无法直接加载这些原版图层，先报告具体原因和缺少的转换步骤；不要用临时生成图替代。

## 完成报告格式

完成后请按以下格式报告：

```text
人物入口：
- boomboom 当前房间文件：...
- Gunny 原版入口：...

人物素材：
- 脸：...
- 发型：...
- 衣服：...
- 头部：...
- 其他图层：...

已实现：
- 固定 AI 女性原皮：是/否
- 使用原版资源：是/否
- 使用自制图片：是/否

未决问题：
- ...

验收截图：
- ...
```
