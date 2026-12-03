#!/usr/bin/env python3
"""Pack the prop-free 22/33 action art, optionally installing it in dist."""
import argparse
import json
from pathlib import Path
from shutil import copyfile

from PIL import Image, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parent.parent
GEN = ROOT / 'art-source/2233-generated'
SOURCE = GEN / 'v5'
OUTPUT = GEN / 'output'
RUNTIME = ROOT / 'dist/assets/skins'
CELL_W, CELL_H = 114, 95
COLS, ROWS = 13, 3
POSES = ('idle', 'windup', 'release', 'follow', 'walk', 'hit')
# Same cell layout as the default body in renderer.js. Weapon and effects
# continue to use their own layers, so these poses work with any weapon.
FRAME_POSE = {
    0: 'idle', 13: 'walk', 14: 'idle', 15: 'walk',
    16: 'hit', 17: 'hit', 18: 'hit',
    28: 'idle', 29: 'windup', 30: 'windup', 31: 'windup',
    32: 'windup', 33: 'release', 34: 'release', 35: 'follow', 36: 'idle',
}
WEIGHT_SHIFT = {13: -2, 15: 2, 16: 1, 17: 3, 32: -2, 34: -2}


def extract_poses(path):
    im = Image.open(path).convert('RGBA')
    w, h = im.width // 3, im.height // 2
    poses = {}
    for i, role in enumerate(POSES):
        x, y = i % 3 * w, i // 3 * h
        art = im.crop((x, y, x + w, y + h))
        # Remove the generator's faint background matte without thresholding
        # the actual ink edges to hard pixels.
        art.putalpha(art.getchannel('A').point(lambda a: max(0, round((a - 24) * 255 / 231))))
        bbox = art.getbbox()
        if not bbox or bbox[0] < 2 or bbox[1] < 2 or bbox[2] > w - 2 or bbox[3] > h - 2:
            raise SystemExit(f'{path.name}: {role} is empty or touches a cell edge')
        poses[role] = art.crop(bbox)
    return poses


def battle_cell(src, scale, frame):
    im = src.resize((round(src.width * scale), round(src.height * scale)), Image.Resampling.LANCZOS)
    alpha = im.getchannel('A')
    foot = alpha.crop((0, round(im.height * .82), im.width, im.height))
    foot_box = foot.point(lambda a: 255 if a >= 100 else 0).getbbox()
    foot_center = (foot_box[0] + foot_box[2]) / 2 if foot_box else im.width / 2
    im = im.filter(ImageFilter.UnsharpMask(radius=.6, percent=24, threshold=3))
    if frame == 36:
        im = ImageOps.grayscale(im).convert('RGBA')
        alpha = alpha.point(lambda a: round(a * .55))
    im.putalpha(alpha)
    cell = Image.new('RGBA', (CELL_W, CELL_H))
    cell.alpha_composite(im, (round(CELL_W / 2 - foot_center) + WEIGHT_SHIFT.get(frame, 0), CELL_H - im.height - 1))
    return cell


def display_art(src, size, portrait=False):
    if portrait:
        # Frame the hat/ahoge, expression and collar from the same idle art.
        src = src.crop((0, 0, src.width, round(src.height * .62)))
    im = ImageOps.contain(src, (size[0] - 4, size[1] - 4), Image.Resampling.LANCZOS)
    if portrait:
        mask = Image.new('L', im.size, 255)
        fade = 10
        for row in range(fade):
            y = im.height - fade + row
            mask.paste(round(255 * (fade - 1 - row) / fade), (0, y, im.width, y + 1))
        alpha = Image.new('L', im.size)
        alpha.paste(im.getchannel('A'), (0, 0), mask)
        im.putalpha(alpha)
    art = Image.new('RGBA', size)
    art.alpha_composite(im, ((size[0] - im.width) // 2,
                             (size[1] - im.height) // 2 if portrait else size[1] - im.height))
    return art


def build(runtime=False):
    OUTPUT.mkdir(parents=True, exist_ok=True)
    if runtime:
        RUNTIME.mkdir(parents=True, exist_ok=True)
    manifest = {
        'version': 'v5',
        'reference': 'art-source/2233-reference/user-reference/2233_official_lineart.png',
        'sourceDir': str(SOURCE.relative_to(ROOT)),
        'note': 'Prop-free action poses, with an anchored stance and a shared scale per skin.',
        'format': {'cell': [CELL_W, CELL_H], 'grid': [COLS, ROWS], 'frameMap': FRAME_POSE,
                   'source': 'dist/js/renderer.js ACTOR_FRAMES'},
        'characters': {},
    }
    for skin in ('22', '33'):
        src = SOURCE / f'{skin}-poses.png'
        poses = extract_poses(src)
        idle = poses['idle']
        sheet = Image.new('RGBA', (CELL_W * COLS, CELL_H * ROWS))
        for frame, role in FRAME_POSE.items():
            cell = battle_cell(poses[role], 57 / idle.height, frame)
            sheet.alpha_composite(cell, (frame % COLS * CELL_W, frame // COLS * CELL_H))
        images = {
            'sheet': (f'character-{skin}-sheet.png', sheet),
            'portrait': (f'portrait-{skin}.png', display_art(idle, (128, 128), portrait=True)),
            'roomCharacter': (f'room-character-{skin}.png', display_art(idle, (140, 220))),
        }
        for name, im in images.values():
            im.save(OUTPUT / name, optimize=True)
            if runtime:
                copyfile(OUTPUT / name, RUNTIME / name)
        manifest['characters'][skin] = {'source': src.name, **{role: name for role, (name, _) in images.items()}}
    (OUTPUT / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runtime', action='store_true', help='also copy the six PNGs into dist/assets/skins')
    build(parser.parse_args().runtime)
