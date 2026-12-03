#!/usr/bin/env python3
"""Build the four original solo arenas and their matching engine collision data."""
import gzip
import math
import random
import struct
from pathlib import Path

from PIL import Image, ImageDraw

DIST = Path(__file__).resolve().parents[1] / 'dist'
WORLD = (1843, 1020)
SKY = (960, 532)
ARENAS = {
    '1901': (False, (783, 752, 763, 808, 792, 746, 758, 782, 744)),
    '1902': (False, (720, 748, 790, 822, 817, 790, 736, 722, 744)),
    '1911': (True, (826, 786, 786, 814, 814, 773, 770, 794, 794)),
    '1912': (True, (752, 752, 799, 799, 777, 745, 745, 763, 763)),
}


def backdrop(castle, rng, last):
    w, h = SKY
    sky = Image.new('RGB', SKY)
    pixels = sky.load()
    dark, bright = ((20, 23, 41), (140, 107, 121)) if castle else ((15, 31, 35), (166, 102, 53))
    glow_x = w * (0.62 if last else 0.46)
    for y in range(h):
        for x in range(w):
            t = max(0, 1 - math.hypot((x - glow_x) / w * 1.4, (y - h * .53) / h)) ** 1.9
            pixels[x, y] = tuple(round(a + (b - a) * t) for a, b in zip(dark, bright))
    draw = ImageDraw.Draw(sky)
    if castle:
        draw.ellipse((glow_x - 47, 124, glow_x + 47, 218), fill='#c7a385')
        for layer, stone in enumerate(('#3e3c54', '#292a43', '#1d2236')):
            floor = 398 + layer * 31
            for x in range(-60 + layer * 18, w, 123):
                y = floor - rng.randrange(50, 155 + layer * 28)
                draw.rectangle((x, y, x + 55, floor), fill=stone)
                draw.polygon([(x - 9, y), (x + 27, y - 35 - 8 * layer), (x + 64, y)], fill=stone)
                draw.rounded_rectangle((x + 23, y + 18, x + 32, y + 38), radius=4, fill='#af7759')
            draw.rectangle((0, floor - 11, w, floor + 19), fill=stone)
    else:
        for layer, rock in enumerate(('#443a38', '#303234', '#233236')):
            points = [(x, rng.randrange(52, 150) + (layer - 2) * 33) for x in range(0, w + 81, 80)]
            draw.polygon([(0, 0), (w, 0), *reversed(points)], fill=rock)
        for x in range(38, w, 107):
            y = rng.randrange(308, 442)
            points = [(x - 44, h), (x - 21, y + 25), (x + 3, y), (x + 53, h)]
            draw.polygon(points, fill='#463632')
            draw.polygon([(x + 3, y), (x + 11, y + 121), *points[-1:]], fill='#785040')
    for _ in range(85):
        x, y = rng.randrange(w), rng.randrange(96, 414)
        r = rng.choice((1, 1, 2, 3))
        draw.ellipse((x - r, y - r, x + r, y + r), fill='#a8918c' if castle else '#a7784a')
    return sky


def foreground(castle, heights, rng):
    w, h = WORLD
    profile = [(round(i * (w - 1) / (len(heights) - 1)), y) for i, y in enumerate(heights)]
    surface = [0] * w
    for (x0, y0), (x1, y1) in zip(profile, profile[1:]):
        for x in range(x0, x1 + 1):
            surface[x] = round(y0 + (y1 - y0) * (x - x0) / (x1 - x0))
    ridge = list(enumerate(surface))
    mask = Image.new('L', WORLD)
    ImageDraw.Draw(mask).polygon([*ridge, (w - 1, h - 1), (0, h - 1)], fill=255)
    land = Image.new('RGB', WORLD, '#202735' if castle else '#392b35')
    draw = ImageDraw.Draw(land)
    bands = ((88, '#363c51'), (35, '#56556a'), (0, '#868294')) if castle else (
        (112, '#593a3f'), (52, '#855547'), (18, '#ae754c'), (0, '#daa05b'))
    for depth, color in bands:
        line = [(x, y + depth) for x, y in ridge]
        draw.line(line, fill=color, width=7 if not depth else 10)
    for _ in range(380):
        x = rng.randrange(16, w - 16)
        y = surface[x] + rng.randrange(12, 180)
        r = rng.randrange(3, 14)
        if castle:
            draw.line((x - r, y, x + r * 2, y), fill='#757082', width=2)
        else:
            draw.polygon([(x - r, y), (x + r, y - r // 2), (x + 3, y + r)], fill='#754e46')
    land.putalpha(mask)
    return land, mask


def build(map_id, castle, heights):
    rng = random.Random(map_id)
    back = backdrop(castle, rng, map_id.endswith('2'))
    land, mask = foreground(castle, heights, rng)
    back.save(DIST / 'assets' / f'map-{map_id}-back.jpg', quality=84, optimize=True)
    land.save(DIST / 'assets' / f'map-{map_id}-fore.webp', lossless=True, method=6)
    w, h = WORLD
    # Pillow emits MSB-first packed rows, including the partially filled last byte.
    assert (w + 7) // 8 == w // 8 + 1
    blob = struct.pack('<ii', w, h) + mask.convert('1', dither=Image.Dither.NONE).tobytes()
    path = DIST / 'data' / f'{map_id}.fore.map'
    path.write_bytes(blob)
    path.with_suffix('.map.gz').write_bytes(gzip.compress(blob, compresslevel=9, mtime=0))


if __name__ == '__main__':
    for key, arena in ARENAS.items():
        build(key, *arena)
