#!/usr/bin/env python3
"""
生成 Gunny 原版经典女性默认人物素材。

严格复用原版资源，按原版 RoomCharaterLoader.drawCharacter() 的图层顺序合成：
  cloth(身体) -> face(脸) -> hair(头发)
不自行设计人物、不生成新图，仅把原版三层装备 show.png 按原版 z-order 叠加。

原版源码参考：
  - ddt/view/character/RoomCharaterLoader.as  drawCharacter()  (faceUpBmd 叠加顺序)
  - ddt/view/character/RoomCharacter.as      (250x342 帧, BIG_WIDTH/BIG_HEIGHT)
  - game/view/playerThumbnail/HeadFigure.as  getHeadRect() 女性非成套 -> Rectangle(16,58,170,170)

素材源（只读）：
  Gunny/Tank.Flash/resource/v1.1/image/equip/f/
    face/default/1/show.png   1000x312 (4帧, 每帧 250x312)
    cloth/default/1/show.png  250x312
    hair/default/1/b/show.png 250x312

产出：
  dist/assets/portrait-player.png  128x128 头部头像
  dist/assets/portrait-enemy.png   128x128 头部头像
  dist/assets/ui/hero-figure.png   全身立绘
  dist/assets/ui/bot-avatar.png    机器人槽位头像
"""
import os
from PIL import Image

GUNNY = "/Users/123jiaru/Desktop/project/game/Gunny/Tank.Flash/resource/v1.1/image/equip/f"
OUT = "/Users/123jiaru/Desktop/project/game/boomboom/dist"

FRAME_W, FRAME_H = 250, 312


def load(path):
    return Image.open(path).convert("RGBA")


def compose_full():
    """按原版 z-order 合成完整女性默认人物（正面，方向 1）。"""
    cloth = load(os.path.join(GUNNY, "cloth/default/1/show.png"))
    face = load(os.path.join(GUNNY, "face/default/1/show.png"))
    hair = load(os.path.join(GUNNY, "hair/default/1/b/show.png"))
    # face 是 4 帧横排，取第 1 帧（睁眼微笑）。
    face_f0 = face.crop((0, 0, FRAME_W, FRAME_H))
    canvas = Image.new("RGBA", (FRAME_W, FRAME_H), (0, 0, 0, 0))
    canvas.alpha_composite(cloth)      # 底层：身体/衣服
    canvas.alpha_composite(face_f0)    # 中层：脸
    canvas.alpha_composite(hair)       # 顶层：头发
    return canvas


def crop_bbox(img):
    return img.getbbox()


def make_portrait(full):
    """头部头像：参考 HeadFigure.getHeadRect() 女性非成套 Rectangle(16,58,170,170)。"""
    head = full.crop((16, 58, 16 + 170, 58 + 170))
    out = Image.new("RGBA", (128, 128), (0, 0, 0, 0))
    # head 是 170x170，等比缩到 128x128。
    head_resized = head.resize((128, 128), Image.LANCZOS)
    out.alpha_composite(head_resized)
    return out


def make_hero(full):
    """全身立绘：裁出人物实际 bbox，脚底贴底，等比放到目标高度。"""
    bbox = crop_bbox(full)  # (19,63,174,307)
    body = full.crop(bbox)
    w, h = body.size  # 155 x 244
    # 目标：hero-figure 显示 104x206 (contain)，保持宽高比。
    target_h = 206
    scale = target_h / h
    target_w = int(round(w * scale))
    body_resized = body.resize((target_w, target_h), Image.LANCZOS)
    # 放在透明画布，居中
    canvas = Image.new("RGBA", (max(target_w, 128), target_h), (0, 0, 0, 0))
    x = (canvas.width - target_w) // 2
    canvas.alpha_composite(body_resized, (x, 0))
    return canvas


def make_room_character(full):
    """房间站立全身人物模型：裁出人物实际 bbox，脚底贴底，保持原版比例。

    对应原版 RoomPlayerItem.as:521-541 的 _characterContainer(121,32) + _chracter.x=20，
    即 RoomCharacter 全身小人站立在房间卡片里。人物实际 bbox (19,63,174,307) -> 155x244。
    """
    bbox = crop_bbox(full)  # (19,63,174,307)
    body = full.crop(bbox)
    w, h = body.size  # 155 x 244
    # 保留原版宽高比，脚底贴底。目标高度约 200px（接近原版 RoomCharacter 342 帧在卡片内的观感）。
    target_h = 220
    scale = target_h / h
    target_w = int(round(w * scale))
    body_resized = body.resize((target_w, target_h), Image.LANCZOS)
    canvas = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    canvas.alpha_composite(body_resized, (0, 0))
    return canvas


def main():
    os.makedirs(os.path.join(OUT, "assets/ui"), exist_ok=True)
    full = compose_full()
    full.save("/tmp/gunny_female/composed_female.png")

    portrait = make_portrait(full)
    portrait.save(os.path.join(OUT, "assets/portrait-player.png"))
    portrait.save(os.path.join(OUT, "assets/portrait-enemy.png"))

    hero = make_hero(full)
    hero.save(os.path.join(OUT, "assets/ui/hero-figure.png"))

    # 机器人槽位头像：52x60 展示，用头部区域（略含身体）。
    bot = full.crop((16, 40, 16 + 170, 40 + 200))  # 头+上半身
    bot_resized = bot.resize((128, 150), Image.LANCZOS)
    bot_canvas = Image.new("RGBA", (128, 150), (0, 0, 0, 0))
    bot_canvas.alpha_composite(bot_resized)
    bot_canvas.save(os.path.join(OUT, "assets/ui/bot-avatar.png"))

    # 房间站立全身人物模型（房主卡片 + 机器人槽位通用）。
    room_char = make_room_character(full)
    room_char.save(os.path.join(OUT, "assets/ui/room-character.png"))

    print("portrait-player.png:", portrait.size)
    print("portrait-enemy.png:", portrait.size)
    print("hero-figure.png:", hero.size)
    print("bot-avatar.png:", bot_canvas.size)
    print("room-character.png:", room_char.size)
    print("composed bbox:", crop_bbox(full))


if __name__ == "__main__":
    main()
