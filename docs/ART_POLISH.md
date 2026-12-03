# 22 / 33、黑白家电 Ⅲ 与司马砸缸美术更新

## 游戏内改动

- 22 保留深蓝长发、贝雷帽、闪电呆毛和元气表情。33 保留白发顶、浅蓝发梢和侧马尾。房间全身像、头像与战斗动作来自同一套底稿。两款皮肤各有独立的待机、跨步、受击、蓄力后引、伸手出球及收势姿态。武器仍单独渲染，角色脚底锚点不变。
- 黑白家电形态 Ⅲ 保留银灰双门冰箱与水族箱屏幕，用更清楚的轮廓和金色小鱼区分电视与反光。房间图标、展示图、背负、普通投掷和弹体（323）、POW 投掷和弹体（333）均更新。沿用原尺寸与注册点，其他形态、原版爆炸和碰撞资源不变。
- 司马砸缸四态普通／POW 的投掷沿用各自的物件。补掉最后 40 ms 的空手断帧，让砖随手臂向前抡出。棕金甩尾在出手后淡出，减少动态效果时不绘制甩尾。出手时点、伤害、挖坑与弹道不变。

## 重建

需要 Python 和 Pillow。在仓库根目录运行。

```sh
python3 scripts/build_2233_character_assets.py --runtime
python3 scripts/build_television_iii_art.py
```

源图为本轮在 Codex 内置 ImageGen 透明背景图生图生成的三张 PNG。保留在 `art-source/2233-generated/v5/{22,33}-poses.png` 与 `art-source/weapon-art/television-3-v2.png`，构建只做裁片、对齐、缩放和合成游戏帧，不重新生成角色或武器。旧素材及线稿仍作参考。

若重新执行 Gunny 武器素材导出，再跑第二条构建命令盖回新版形态 Ⅲ 美术。

## 验收

- `npm run check`、`npm test`、`npm run test:map`。司马砸缸四态的普攻／POW 在投掷前五帧均保留武器，收势阶段不再绘制手中武器；1156 的显示与碰撞位图零差异。
- `npm run test:skins`。静态版与临时 SQLite 的 Node 版测试通过。两款皮肤的六个动作轮廓、房间切换、缺图回退和重复开战均有检查。
- `node tests/throw_animation.cjs`。七组手机横屏场景，含左右出手、家电形态 Ⅲ 的 323／333 实弹、司马砸缸普通弹与形态 Ⅳ POW；普通弹实测命中 340 伤害并挖坑。固定时点检查武器背层、身体、手中物件的顺序和镜像。
- `npm run build:static -- <临时 ZIP 路径>`。核对包内含皮肤、背层与弹体，未发布。

## 最终提示词

### 22

输入是改动前的 22 房间立绘和用户提供的 2233 双人线稿。

> Use case stylized-concept. Asset type crisp 2D chibi artillery game character sprite sheet. Input 1 is the existing 22 room art to polish, input 2 the user's reference line art for character identity only, do NOT reproduce the two-character scene. Character 22 is one playful navy blue mascot girl with long layered deep blue hair and blunt bangs; blue beret with unmistakable little lightning-shaped ahoge, tiny white TV hair clip with two antenna prongs, white short-sleeved sailor blouse, blue tie with a tiny 22 badge or no lettering, blue pleated skirt, thin white bands at the top of blue socks and matching boots. Expressive upward cheek lines and cheerful closed-eye smile. Give her a readable light rim only at the tips of the hair, stronger face framing and differentiated blue fabric, no pale or pink hair. An exact 3 columns by 2 rows rectangular sprite sheet on genuinely transparent alpha, left-to-right top-to-bottom. Each of the SIX cells has a single full body sprite centered in that cell, with generous clear gutters and nothing crossing cell dividers. Same head and body scale across all six poses, feet near a common local baseline. No visible grid, numbers, headings, scenery, ground, weapons, cups, motion marks, shadows, or watermark. Output landscape 3:2. Clean bold navy line art, selective warm skin detail, a calm cel-shaded palette with two or three steps per color, crisp enough to read at 60 pixels. Proportional chibi anatomy, silhouette and face first. The art is separated for a game compositor; hands are empty. In every action pose the character is oriented toward screen LEFT, not right. CELL 1 upper-left: confident neutral three-quarter standing, arms relaxed, face readable as a room illustration. CELL 2 upper-middle: anticipation, weight loaded on rear leg, back shoulder twisted, throwing hand raised just behind head toward screen right, leading hand low. CELL 3 upper-right: release, one throwing forearm reaching clearly toward screen left at chest/neck height, leaning forward and planting the front boot, small counter movement in hair. CELL 4 lower-left: follow-through, elbow lowered and body still slightly tilted toward screen left. CELL 5 lower-middle: compact walk stride leading toward the left, one boot grounded; no running blur. CELL 6 lower-right: small recoil startled lean backwards, arms bent close, feet in place. Preserve the exact costume and character identity throughout.

### 33

输入是改动前的 33 房间立绘和用户提供的 2233 双人线稿。

> Use case stylized-concept. Asset type crisp 2D chibi artillery game character sprite sheet. Input 1 is the existing 33 room art to polish, input 2 the user's reference line art for character identity only, do NOT reproduce the two-character scene. Character 33 is one reserved white-haired chibi mascot girl. Her crown, the UPPER bangs, and the thin crescent ahoge are primarily clean WHITE with only subtle pale-gray-blue shadow. Light cyan only toward lower ends of fringe, locks and side ponytail tips. Clear single SIDE ponytail tied by a little pale blue play-button pin with two small blue leaves, tiny white TV clip on the bangs. Calm sleepy narrowed eyes and understated mouth; white long-sleeved sailor coat with blue trim, diagonal strap, a small star pocket, blue tall boots. Keep the whites clean, avoid a blue streak or cap at the crown and avoid exaggerated turquoise hair. An exact 3 columns by 2 rows rectangular sprite sheet on genuinely transparent alpha, left-to-right top-to-bottom. Each of the SIX cells has a single full body sprite centered in that cell, with generous clear gutters and nothing crossing cell dividers. Same head and body scale across all six poses, feet near a common local baseline. No visible grid, numbers, headings, scenery, ground, weapons, cups, motion marks, shadows, or watermark. Output landscape 3:2. Clean bold navy line art, selective warm skin detail, a calm cel-shaded palette with two or three steps per color, crisp enough to read at 60 pixels. Proportional chibi anatomy, silhouette and face first. The art is separated for a game compositor; hands are empty. In every action pose the character is oriented toward screen LEFT, not right. CELL 1 upper-left: confident neutral three-quarter standing, arms relaxed, face readable as a room illustration. CELL 2 upper-middle: anticipation, weight loaded on rear leg, back shoulder twisted, throwing hand raised just behind head toward screen right, leading hand low. CELL 3 upper-right: release, one throwing forearm reaching clearly toward screen left at chest/neck height, leaning forward and planting the front boot, small counter movement in hair. CELL 4 lower-left: follow-through, elbow lowered and body still slightly tilted toward screen left. CELL 5 lower-middle: compact walk stride leading toward the left, one boot grounded; no running blur. CELL 6 lower-right: small recoil startled lean backwards, arms bent close, feet in place. Preserve the exact costume and character identity throughout.

### 黑白家电形态 Ⅲ

输入是改动前的 家电 Ⅲ 组合展示图、普通 LCD 弹体与 POW 冰箱弹体。

> Use case precise-object-edit. Asset type transparent object sheet for a small 2D arcade artillery game, a clean redraw of the supplied third form appliance sprites. Image 1 shows the existing full pair; Image 2 only the regular launched LCD; Image 3 only the special launched fridge. Preserve recognizable specific two objects: portable flat-screen with a transparent-looking blue-green aquarium/fish image and thick graphite metallic bezel, and a dark silver French-door refrigerator with two doors, little ice dispenser and a low drawer. Redraw with strong dark graphite silhouettes, large calm regions of brushed silver enamel, a clean corner highlight and separated warm gold fish and blue water on the screen so it reads at 40px. Family-specific cool silver/cyan, never recolor gold or red, no purple UI card, no aura, no particle trail, no lettering, no logos. Three equal side-by-side cells on transparent alpha, all independent and no overlaps. LEFT cell: complete carried pair fridge behind with TV leaning upright at its front lower left, same recognizable arrangement as source display, right-facing three-quarter perspective. MIDDLE cell: the same TV by itself in right-facing 3/4 with a shallow diagonal angle and minimal perspective, screen readable. RIGHT cell: the same fridge by itself in matching right-facing 3/4, diagonally poised for a toss, preserve double door and lower drawer. Bold 2D game sprite linework with restrained cel shading, not photorealistic. Full assets entirely inside own cell with clear margins, no text or grid marks. Wide landscape image.
