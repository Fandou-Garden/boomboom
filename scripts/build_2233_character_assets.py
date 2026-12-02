#!/usr/bin/env python3
"""Build 2233 (22/33) character assets from matted cutouts.

Produces, for each character, a game-format battle sheet (13x3 grid of
114x95 cells, matching dist/js/renderer.js ACTOR_FRAMES) plus portrait,
full-body figure and a manifest. Pure stdlib + Pillow. No game source is
modified: outputs land in art-source/2233-generated/output/ for review.
"""
import json
import os

from PIL import Image, ImageOps, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GEN = os.path.join(ROOT, 'art-source', '2233-generated')
CUT = os.path.join(GEN, 'v2/cutout')  # v2: 按官方线稿图生图重做，旧 cutout 已弃用
OUT = os.path.join(GEN, 'output')
os.makedirs(OUT, exist_ok=True)

CELL_W, CELL_H = 114, 95
COLS, ROWS = 13, 3

# Frame -> source pose. Poses are per-character matted cutouts.
# stand=prone, walk=walk, show/shot=prone (aim), hit=hit,
# showgun/showthrows/throws=prone (aim, weapon is drawn by the engine),
# soul=desaturated prone.
FRAME_POSE = {}
for f in (0, 30, 31, 32, 33, 34, 35):
    FRAME_POSE[f] = 'aim'
for f in (13, 14, 15):
    FRAME_POSE[f] = 'walk'
for f in (16, 17, 18):
    FRAME_POSE[f] = 'hit'
FRAME_POSE[36] = 'aim'  # dead frame: reused aim pose, desaturated in cell_for()

CUTOUTS = {
    '22': {
        'aim': '22_battle_prone.png',
        'walk': '22_walk.png',
        'hit': '22_hit.png',
        'portrait': '22_portrait.png',
        'fullbody': '22_fullbody.png',
    },
    '33': {
        'aim': '33_battle_prone.png',
        'walk': '33_walk.png',
        'hit': '33_hit.png',
        'portrait': '33_portrait.png',
        'fullbody': '33_fullbody.png',
    },
}

# Slight horizontal offsets so repeated frames are not byte-identical and the
# walk/hit cycles have motion. Values are fractions of a cell width.
WALK_DX = {13: -0.06, 14: 0.0, 15: 0.06}
HIT_DX = {16: -0.05, 17: 0.0, 18: 0.05}
AIM_DX = {30: -0.02, 31: 0.0, 32: 0.02, 33: 0.04, 34: 0.02, 35: 0.0}


def fit_into(src, box_w, box_h, pad=2):
    """Crop to the opaque bbox, then scale to fill the box."""
    im = src.copy()
    bbox = im.getchannel('A').getbbox()
    if bbox:
        im = im.crop(bbox)
    # Render at 3x then downsample: keeps antialiased edges clean at 114x95.
    target_w = box_w - pad * 2
    target_h = box_h - pad * 2
    scale = min(target_w / im.width, target_h / im.height)
    big = im.resize((max(1, round(im.width * scale * 3)),
                     max(1, round(im.height * scale * 3))), Image.LANCZOS)
    small = big.resize((max(1, round(big.width / 3)),
                        max(1, round(big.height / 3))), Image.LANCZOS)
    return small.filter(ImageFilter.UnsharpMask(radius=0.6, percent=90, threshold=2))


def cell_for(pose_img, frame):
    """Make one 114x95 transparent cell from a cutout."""
    cell = Image.new('RGBA', (CELL_W, CELL_H), (0, 0, 0, 0))
    im = pose_img
    if frame == 36:  # soul: grey + semi-transparent, like the shipped sheet
        grey = ImageOps.grayscale(im.convert('RGB')).convert('RGBA')
        a = im.getchannel('A').point(lambda v: int(v * 0.55))
        grey.putalpha(a)
        im = grey
    im = fit_into(im, CELL_W, CELL_H, pad=2)
    dx = AIM_DX.get(frame, WALK_DX.get(frame, HIT_DX.get(frame, 0.0)))
    x = (CELL_W - im.width) // 2 + int(dx * CELL_W)
    y = CELL_H - im.height - 1  # anchor feet/belly to bottom like the game
    cell.alpha_composite(im, (max(0, x), max(0, y)))
    return cell


manifest = {'version': 'v2',
            'reference': 'art-source/2233-reference/user-reference/2233_official_lineart.png',
            'cutoutDir': 'art-source/2233-generated/v2/cutout',
            'note': 'Image-to-image redraw locked to the official lineart; '
                    'alpha-bbox crop + 3x downsample + unsharp. Not wired into dist/.',
            'format': {'cell': [CELL_W, CELL_H], 'grid': [COLS, ROWS],
                       'frameMap': FRAME_POSE,
                       'source': 'dist/js/renderer.js ACTOR_FRAMES'},
            'characters': {}}

for key, files in CUTOUTS.items():
    pose = {}
    for role, name in files.items():
        path = os.path.join(CUT, name)
        if not os.path.exists(path):
            raise SystemExit('missing cutout: ' + path)
        pose[role] = Image.open(path).convert('RGBA')

    sheet = Image.new('RGBA', (CELL_W * COLS, CELL_H * ROWS), (0, 0, 0, 0))
    for frame in range(COLS * ROWS):
        role = FRAME_POSE.get(frame)
        if role is None:
            continue
        cell = cell_for(pose[role], frame)
        sheet.alpha_composite(cell, ((frame % COLS) * CELL_W,
                                     (frame // COLS) * CELL_H))
    sheet_path = os.path.join(OUT, 'character-%s-sheet.png' % key)
    sheet.save(sheet_path)

    portrait = fit_into(pose['portrait'], 128, 128, pad=2)
    pcanvas = Image.new('RGBA', (128, 128), (0, 0, 0, 0))
    pcanvas.alpha_composite(portrait, ((128 - portrait.width) // 2,
                                       (128 - portrait.height) // 2))
    portrait_path = os.path.join(OUT, 'portrait-%s.png' % key)
    pcanvas.save(portrait_path)

    room = fit_into(pose['fullbody'], 140, 220, pad=2)
    rcanvas = Image.new('RGBA', (140, 220), (0, 0, 0, 0))
    rcanvas.alpha_composite(room, ((140 - room.width) // 2, 220 - room.height))
    room_path = os.path.join(OUT, 'room-character-%s.png' % key)
    rcanvas.save(room_path)

    manifest['characters'][key] = {
        'sheet': os.path.basename(sheet_path),
        'portrait': os.path.basename(portrait_path),
        'roomCharacter': os.path.basename(room_path),
        'sources': {role: name for role, name in files.items()},
        'note': 'Generated art; not yet wired into dist/ runtime.',
    }
    print(key, 'sheet', sheet.size, 'portrait', pcanvas.size,
          'room', rcanvas.size)

with open(os.path.join(OUT, 'manifest.json'), 'w', encoding='utf-8') as f:
    json.dump(manifest, f, ensure_ascii=False, indent=2)
print('wrote', os.path.join(OUT, 'manifest.json'))
