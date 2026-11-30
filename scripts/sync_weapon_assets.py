#!/usr/bin/env python3
"""Copy the two-weapon art set from the original art repo into this project.

Source: /Users/123jiaru/Desktop/project/game/boom_img/inetpub/wwwroot/Resource/image
Target: <project>/art-source/{arm,bomb} and <project>/dist/assets/weapon-{appliance,brick}

Only copies files; never deletes. Skips Thumbs.db/.DS_Store. Prints a summary and
the list of expected-but-missing files (do not guess replacements).
"""
from __future__ import annotations

import shutil
import sys
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[1]
SRC = Path("/Users/123jiaru/Desktop/project/game/boom_img/inetpub/wwwroot/Resource/image")
ARM_SRC = SRC / "arm"
BOMB_SRC = SRC / "bomb"

# 武器 -> (Pic 目录, 变体目录)
WEAPONS = {
    "appliance": ("television", ["television", "television2", "television3", "television4"]),
    "brick": ("brick", ["brick", "brick2", "brick3", "brick4"]),
}

# BallList 已确认的弹体 id（含 SpecialII）
BALL_IDS = {
    "appliance": {"common": "321", "special": "331", "special2": "881",
                  "multi": ["3211", "3212"]},
    "brick": {"common": "381", "special": "391", "special2": "951",
              "multi": ["3811", "3812"]},
}

SKIP = {"Thumbs.db", ".DS_Store"}

copied: list[tuple[str, str]] = []
missing: list[str] = []


def copy_tree(src: Path, dst: Path, tag: str) -> None:
    if not src.exists():
        missing.append(f"{tag}: {src}")
        return
    for f in src.rglob("*"):
        if not f.is_file() or f.name in SKIP:
            continue
        rel = f.relative_to(src)
        out = dst / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        if out.exists():
            continue
        shutil.copy2(f, out)
        copied.append((tag, str(rel)))


def copy_file(src: Path, dst: Path, tag: str) -> None:
    if not src.exists():
        missing.append(f"{tag}: {src.name}")
        return
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists():
        return
    shutil.copy2(src, dst)
    copied.append((tag, dst.name))


def main() -> int:
    if not SRC.exists():
        print(f"ERROR: source not found: {SRC}")
        return 2

    for weapon, (_pic, variants) in WEAPONS.items():
        for v in variants:
            copy_tree(ARM_SRC / v, PROJECT / "art-source" / "arm" / v, f"arm/{v}")

        # 战斗即时可用副本：默认形态（1/），其余变体保留在 art-source
        base = ARM_SRC / _pic
        out_dir = PROJECT / "dist" / "assets" / f"weapon-{weapon}"
        for name, rel in [("icon.png", "1/icon.png"),
                          ("game.png", "1/0/game.png"),
                          ("show.png", "1/0/show.png"),
                          ("game-alt.png", "1/1/game.png"),
                          ("preview.png", "00.png")]:
            copy_file(base / rel, out_dir / name, f"dist/weapon-{weapon}/{name}")

    ids = set()
    for spec in BALL_IDS.values():
        ids.add(spec["common"]); ids.add(spec["special"]); ids.add(spec["special2"])
        ids.update(spec["multi"])

    for i in sorted(ids, key=lambda x: (len(x), x)):
        copy_file(BOMB_SRC / "bullet" / f"bullet{i}.swf",
                  PROJECT / "art-source" / "bomb" / "bullet" / f"bullet{i}.swf",
                  f"bullet/{i}")
        copy_file(BOMB_SRC / "blastout" / f"blastout{i}.swf",
                  PROJECT / "art-source" / "bomb" / "blastout" / f"blastout{i}.swf",
                  f"blastout/{i}")
        # 大小写不一致的原始文件（blastOut381.swf）单独兜底
        if not (BOMB_SRC / "blastout" / f"blastout{i}.swf").exists():
            alt = BOMB_SRC / "blastout" / f"blastOut{i}.swf"
            copy_file(alt, PROJECT / "art-source" / "bomb" / "blastout" / f"blastOut{i}.swf",
                      f"blastout/{i}")

    for crater in {"321", "331", "381", "391"}:
        copy_tree(BOMB_SRC / "crater" / crater,
                  PROJECT / "art-source" / "bomb" / "crater" / crater, f"crater/{crater}")

    print(f"copied: {len(copied)}")
    for tag, name in copied[:40]:
        print(f"  + {tag} :: {name}")
    if len(copied) > 40:
        print(f"  ... {len(copied) - 40} more")
    print(f"missing: {len(missing)}")
    for m in missing:
        print(f"  ! {m}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
