#!/usr/bin/env python3
"""Generate only the two PvE boss maps used by 啵咕王城.

Source (read-only):
  boom_img/inetpub/wwwroot/Resource/image/map/<id>/back.jpg
  boom_img/inetpub/wwwroot/Resource/image/map/<id>/dead.png
  boom_img/Server/Fight/map/<id>/dead.map

LoadMapsItems.xml (zlib) confirms ForePic="" and DeadPic="dead" for 1073/1076.
The collision bitmask therefore comes from dead.map, not from fore.png. It is
resampled nearest-neighbour to the shared engine world 1843x1020, and the
visible dead.png is given exactly that alpha so browser rendering and the
authoritative engine collision agree.
"""
from __future__ import annotations

import gzip
import struct
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SRC_ROOT = Path('/Users/123jiaru/Desktop/project/game/boom_img')
ASSETS = ROOT / 'dist' / 'assets'
DATA = ROOT / 'dist' / 'data'
W, H = 1843, 1020
THUMB = (240, 133)
PREVIEW = (720, 398)
MAP_IDS = ('1073', '1076')


def read_dead_map(path: Path) -> tuple[int, int, bytearray]:
    raw = path.read_bytes()
    w, h = struct.unpack('<ii', raw[:8])
    row_bytes = w // 8 + 1
    if len(raw) < 8 + row_bytes * h:
        raise ValueError(f'{path}: short dead.map')
    mask = bytearray(w * h)
    payload = raw[8:]
    for y in range(h):
        row = y * row_bytes
        for x in range(w):
            if payload[row + (x >> 3)] & (0x80 >> (x & 7)):
                mask[y * w + x] = 255
    return w, h, mask


def gen(map_id: str) -> None:
    layer = SRC_ROOT / 'inetpub' / 'wwwroot' / 'Resource' / 'image' / 'map' / map_id
    back_src = layer / 'back.jpg'
    dead_src = layer / 'dead.png'
    map_src = SRC_ROOT / 'Server' / 'Fight' / 'map' / map_id / 'dead.map'
    for src in (back_src, dead_src, map_src):
        if not src.exists():
            raise FileNotFoundError(src)

    sw, sh, mask = read_dead_map(map_src)
    mask_img = Image.frombytes('L', (sw, sh), bytes(mask)).resize((W, H), Image.Resampling.NEAREST)
    solid = sum(1 for px in mask_img.getdata() if px > 0)

    with Image.open(dead_src) as src:
        fore = src.convert('RGBA').resize((W, H), Image.Resampling.LANCZOS)
    fore.putalpha(mask_img)
    fore.save(ASSETS / f'map-{map_id}-fore.webp', 'WEBP', lossless=True, exact=True)

    with Image.open(back_src) as src:
        back = src.convert('RGB').resize((W, H), Image.Resampling.LANCZOS)
    back.save(ASSETS / f'map-{map_id}-back.jpg', quality=82, optimize=True)

    overview = back.convert('RGBA')
    overview.alpha_composite(fore)
    overview.convert('RGB').resize(THUMB, Image.Resampling.LANCZOS).save(
        ASSETS / f'map-{map_id}-thumb.jpg', quality=82, optimize=True)
    overview.convert('RGB').resize(PREVIEW, Image.Resampling.LANCZOS).save(
        ASSETS / f'map-{map_id}-preview.webp', quality=80, method=6)

    # Engine bitmask: [int32 w][int32 h][MSB-first rows], EXACTLY the alpha used above.
    row_bytes = W // 8 + 1
    payload = bytearray(row_bytes * H)
    px = mask_img.load()
    for y in range(H):
        base = y * row_bytes
        for x in range(W):
            if px[x, y] > 100:
                payload[base + (x >> 3)] |= 1 << (7 - (x & 7))
    blob = struct.pack('<ii', W, H) + bytes(payload)
    (DATA / f'{map_id}.fore.map').write_bytes(blob)
    with gzip.open(DATA / f'{map_id}.fore.map.gz', 'wb', compresslevel=9) as gz:
        gz.write(blob)
    print(f'map {map_id}: dead {sw}x{sh} -> {W}x{H}, solid={solid}, '
          f'map={len(blob)}B gz={(DATA / f"{map_id}.fore.map.gz").stat().st_size}B')


if __name__ == '__main__':
    ASSETS.mkdir(parents=True, exist_ok=True)
    DATA.mkdir(parents=True, exist_ok=True)
    for mid in MAP_IDS:
        gen(mid)
