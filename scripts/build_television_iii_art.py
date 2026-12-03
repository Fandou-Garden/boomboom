#!/usr/bin/env python3
"""Fit the new form III art to the existing icon, hold and Ball 323/333 registrations."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / 'art-source/weapon-art/television-3-v2.png'
ASSETS = ROOT / 'dist/assets'

# The extracted Flash arm sheet registers each of the 114x95 cells independently.
CARRY = {
    0: (24, 30, 70, 91), 1: (22, 30, 70, 92), 2: (19, 30, 69, 93),
    3: (17, 29, 68, 94), 4: (19, 30, 69, 93), 5: (22, 29, 69, 92),
    6: (24, 31, 70, 91), 7: (24, 31, 70, 91), 8: (21, 30, 69, 92),
    9: (24, 31, 70, 91), 10: (23, 31, 69, 91),
    13: (24, 31, 70, 92), 14: (22, 30, 70, 92), 15: (24, 31, 70, 91),
    16: (24, 30, 69, 91), 17: (23, 31, 69, 91), 18: (23, 31, 69, 91),
}
WINDUP = (
    (13, 36, 63, 90), (7, 36, 60, 89), (2, 39, 54, 91), (2, 38, 55, 91),
    (2, 38, 54, 91), (11, 36, 62, 90), (9, 36, 59, 91), (9, 38, 61, 92),
)
# Frame 3 is the pickup pose. Frames 4–7 arc from behind the shoulder
# to the launch point so the larger device doesn't stay in front of the face.
THROWS = {
    323: ((114, 99), [(7, 28, 54, 75), (9, 29, 57, 76), (15, 31, 63, 78),
                       (35, 36, 84, 82), (60, 40, 108, 90)], [28, 28, 25, 18, 7]),
    333: ((148, 103), [(24, 23, 87, 86), (26, 25, 89, 89), (33, 28, 96, 92),
                        (57, 30, 118, 96), (82, 35, 142, 94)], [38, 38, 36, 31, 17]),
}


def turn(art, degrees):
    if not degrees:
        return art
    out = art.rotate(degrees, resample=Image.Resampling.BICUBIC, expand=True)
    return out.crop(out.getbbox())


def stamp(dst, src, box, stretch=False, bottom=False):
    x, y, r, b = box
    size = (r - x, b - y)
    src = (src.resize(size, Image.Resampling.LANCZOS) if stretch else
           ImageOps.contain(src, size, Image.Resampling.LANCZOS))
    dst.alpha_composite(src, (x + (size[0] - src.width) // 2,
                              b - src.height if bottom else y + (size[1] - src.height) // 2))


def save(art, rel):
    art.save(ASSETS / rel, optimize=True)


def lightning(size, box):
    # Rebuild the colored release sparks separately from the device silhouette.
    x, y, r, b = box
    layer = Image.new('RGBA', size)
    draw = ImageDraw.Draw(layer)
    forks = [((x - 4, y + 15), (x + 3, y + 8), (x + 1, y + 3), (x + 12, y - 4)),
             ((r - 14, y + 7), (r - 6, y + 12), (r - 6, y + 19), (r + 4, y + 25), (r + 2, y + 34)),
             ((x + 5, b - 7), (x + 2, b), (x + 17, b - 2), (x + 21, b + 3), (x + 30, b + 1))]
    for fork in forks:
        draw.line(fork, fill=(39, 138, 255, 225), width=3, joint='curve')
    out = layer.filter(ImageFilter.GaussianBlur(2))
    for fork in forks:
        draw.line(fork, fill=(208, 250, 255, 255), width=1)
    out.alpha_composite(layer)
    return out


def projectile(src, pow_shot):
    # Keep the exported projectile canvas and centroid. The trail points back
    # from the appliance and is only decorative, as in the original bullet PNG.
    size = (98, 74) if pow_shot else (94, 56)
    image = Image.new('RGBA', size)
    mid = 32 if pow_shot else 28
    draw = ImageDraw.Draw(image)
    for n in range(6):
        y = mid - 13 + n * 5
        x = (3, 13, 0, 21, 7, 19)[n]
        draw.line((x, y, 57, y + 2), fill=(83, 194, 255, 98 - n * 8), width=2)
        draw.point((x + 7, y + 4), fill=(187, 242, 255, 178))
    out = image.filter(ImageFilter.GaussianBlur(1.5))
    out.alpha_composite(image)
    stamp(out, turn(src, 15 if pow_shot else 5), (43, 5, 94, 72) if pow_shot else (41, 8, 91, 48))
    return out


def build():
    im = Image.open(SOURCE).convert('RGBA')
    width = im.width // 3
    art = []
    for n in range(3):
        crop = im.crop((n * width, 0, (n + 1) * width, im.height))
        crop.putalpha(crop.getchannel('A').point(lambda a: max(0, round((a - 24) * 255 / 231))))
        bbox = crop.getbbox()
        if not bbox or bbox[0] < 2 or bbox[2] > width - 2:
            raise SystemExit(f'{SOURCE.name}: missing object or clipped cell {n}')
        art.append(crop.crop(bbox))
    pair, display, fridge = art

    plate = ImageOps.colorize(Image.linear_gradient('L').resize((78, 78)), '#5e438d', '#211b36').convert('RGBA')
    frame = ImageDraw.Draw(plate)
    frame.rounded_rectangle((1, 1, 76, 76), radius=7, outline='#bea8e4', width=1)
    frame.rounded_rectangle((3, 3, 74, 74), radius=6, outline='#957abb', width=1)
    frame.line((7, 68, 7, 72, 19, 72), fill='#67e5ed', width=1)
    frame.line((58, 5, 70, 5, 73, 8), fill='#ded9ff', width=1)
    stamp(plate, pair, (5, 5, 73, 73))
    save(plate, 'weapon-stelevision-3.png')

    show = Image.new('RGBA', (250, 312))
    stamp(show, pair, (139, 178, 247, 311), bottom=True)
    save(show, 'arm/stelevision-3-show.png')

    sheet = Image.new('RGBA', (1482, 285))
    for cell, box in {**CARRY, **dict(enumerate(WINDUP, 28))}.items():
        x, y = cell % 13 * 114, cell // 13 * 95
        stamp(sheet, turn(fridge, 36) if cell >= 28 else pair,
              (x + box[0], y + box[1], x + box[2], y + box[3]), stretch=True)
    save(sheet, 'arm/stelevision-3-hold-1.png')

    for ball, src in ((323, display), (333, fridge)):
        save(projectile(src, ball == 333), f'balls/bullet-{ball}.png')
        size, boxes, turns = THROWS[ball]
        for i, (box, angle) in enumerate(zip(boxes, turns), 3):
            body = Image.new('RGBA', size)
            stamp(body, turn(src, angle), box)
            if ball == 333:
                glow = body.getchannel('A').filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(2))
                base = Image.new('RGBA', size, (249, 200, 104))
                base.putalpha(glow.point(lambda a: round(a * .7)))
                base.alpha_composite(body)
                body = base
            if i == 7:
                body.alpha_composite(lightning(size, box))
            save(body, f'balls/weapon-{ball}/f{i:03}.png')
        # The first recovery frame retains just the sparks at the new release point.
        sparks = lightning(size, boxes[-1])
        sparks.putalpha(sparks.getchannel('A').point(lambda a: round(a * .65)))
        save(sparks, f'balls/weapon-{ball}/f008.png')


if __name__ == '__main__':
    build()
