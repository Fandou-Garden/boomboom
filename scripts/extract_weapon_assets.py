#!/usr/bin/env python3
"""
八种原版武器形态 —— 美术 / 炮弹 / 爆炸 / 坑洞提取器。

链路（严格按原版源码，不猜路径、不拿武器图标当炮弹）：

    TemplateID → bombconfig.xml → BallList.xml → SWF 导出符号

  * 飞行炮弹      : bomb/blastout/blastout<BallID>.swf  → 符号 bullet<BallID>
  * 出手/开炮特效 : bomb/blastout/blastout<BallID>.swf  → 符号 shootMovie<BallID>
                    以及同包的 <family>kaipao_6（火花/碎砖）帧序列
  * 命中爆炸      : bomb/bullet/bullet<BombPartical>.swf → 符号 blastOutMovie<BombPartical>
  * 坑洞蒙版      : bomb/crater/<Crater>/crater.png + craterBrink.png
  * 手持武器      : arm/<Pic>/1/<dir>/game.png（13×3 的 114×95 贴图集，与角色帧对齐）
  * 房间图标      : arm/<Pic>/1/icon.png（78×78）
  * 展示图        : arm/<Pic>/1/0/show.png

原版文件名大小写并不统一（blastOut381.swf / blastout382.swf、
craterBrink.png / craterbrink.png）。脚本先建立真实文件索引，再按数字 ID +
不区分大小写的 basename 匹配；输出统一小写，manifest 保留原始路径。

用法：
    BOOM_IMG_ROOT=/path/to/boom_img/inetpub/wwwroot/Resource/image \
    FFDEC_JAR=/path/to/ffdec.jar \
    python3 scripts/extract_weapon_assets.py
"""

from __future__ import annotations

import json
import os
import shutil
import struct
import subprocess
import tempfile
import zlib
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
OUT = REPO / "dist" / "assets"
ASSET_ROOT = Path(os.environ.get(
    "BOOM_IMG_ROOT",
    "/tmp/gunny-30/inetpub/wwwroot/Resource/image",
))
FFDEC = os.environ.get("FFDEC_JAR", "/tmp/ffdec-dist/ffdec.jar")

# weaponKey → (family, Pic, TemplateID, normalBallId, specialBallId)
WEAPONS = {
    "stelevision-1": ("stelevision", "Stelevision", 7023, 321, 331),
    "stelevision-2": ("stelevision", "Stelevision2", 70231, 322, 332),
    "stelevision-3": ("stelevision", "Stelevision3", 70232, 323, 333),
    "stelevision-4": ("stelevision", "Stelevision4", 70233, 324, 334),
    "sbrick-1": ("sbrick", "Sbrick", 7019, 381, 391),
    "sbrick-2": ("sbrick", "Sbrick2", 70191, 382, 392),
    "sbrick-3": ("sbrick", "Sbrick3", 70192, 383, 393),
    "sbrick-4": ("sbrick", "Sbrick4", 70193, 384, 394),
}

# Labelled DefineSprite bounds in source pixels (SWF twips / 20).
# FFDec exports each sprite from its own xMin/yMin, including nested effects.
MOVIE_CROP_ORIGIN = {
    321: (-2.75, -2.75), 322: (-2.75, 0), 323: (0, 0), 324: (0, 0),
    331: (0, 0), 332: (-33.5, 0), 333: (-33.5, -8.35), 334: (-33.5, -6.35),
    381: (-4.5, 0), 382: (-6.5, 0), 383: (-5.5, 0), 384: (-9.5, 0),
    391: (-18.1, 0), 392: (-18.1, 0), 393: (-18.1, 0), 394: (-18.1, 0),
}

# BallList.xml：BombPartical / Crater 在同家族内共享。
BOMB_PARTICAL = {
    321: "321", 322: "321", 323: "321", 324: "321",
    331: "331", 332: "331", 333: "331", 334: "331",
    381: "381", 382: "381", 383: "381", 384: "381",
    391: "391", 392: "391", 393: "391", 394: "391",
}
CRATER = {
    321: "321", 322: "321", 323: "321", 324: "321",
    331: "331", 332: "331", 333: "331", 334: "331",
    381: "381", 382: "381", 383: "381", 384: "381",
    391: "391", 392: "391", 393: "391", 394: "391",
}


def index_dir(path: Path) -> dict[str, Path]:
    """真实文件名索引：小写 basename → 实际路径（不改动源文件）。"""
    if not path.is_dir():
        raise SystemExit(f"目录不存在：{path}")
    return {p.name.lower(): p for p in path.iterdir() if p.is_file()}


def swf_frame_rate(path: Path) -> float:
    """读 SWF 帧率（解压 CWS，跳过 RECT）。用于按原始帧率播放动画。"""
    raw = path.read_bytes()
    head = zlib.decompress(raw[8:]) if raw[:3] == b"CWS" else raw[8:]
    nbits = head[0] >> 3
    pos = (5 + 4 * nbits + 7) // 8
    rate = struct.unpack("<H", head[pos:pos + 2])[0]
    return rate / 256.0


def ffdec_export(swf: Path, dest: Path) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    proc = subprocess.run(
        ["java", "-jar", FFDEC, "-export", "sprite", str(dest), str(swf)],
        capture_output=True, text=True,
    )
    if proc.returncode != 0:
        tail = (proc.stderr or proc.stdout or "").strip().splitlines()[-3:]
        raise SystemExit(f"FFDec 导出失败：{swf}\n" + "\n".join(tail))


def weapon_movie_labels(swf: Path) -> dict[str, int] | None:
    """从 SWF 解析武器本体 sprite 的 start/shot/end 帧标签的 0 基帧号。

    GamePlayer.setWeaponMoiveActionSyc 用 gotoAndPlay("start"/"shot"/"end")
    驱动武器动画，帧边界因弹号而异（黑白家电 11 帧 end@7、司马砸缸 14 帧
    end@9），不能硬编码。FFDec -dumpSWF 输出里，标签帧号 = 该标签前出现的
    ShowFrame 个数；取同时含三个标签的那个 DefineSprite 块。
    """
    import re
    proc = subprocess.run(["java", "-jar", FFDEC, "-dumpSWF", str(swf)],
                          capture_output=True, text=True)
    if proc.returncode != 0:
        return None
    lines = proc.stdout.splitlines()
    for i, line in enumerate(lines):
        if "DefineSprite (chid:" not in line:
            continue
        j = i + 1
        while j < len(lines) and "DefineSprite (chid:" not in lines[j]:
            j += 1
        block = lines[i:j]
        seg = "\n".join(block)
        if not all(f"name: {n}" in seg for n in ("start", "shot", "end")):
            continue
        frames = 0
        labels: dict[str, int] = {}
        for bl in block:
            if "FrameLabel (name:" in bl:
                m = re.search(r"name: (\w+)", bl)
                if m and m.group(1) in ("start", "shot", "end") and m.group(1) not in labels:
                    labels[m.group(1)] = frames
            if "ShowFrame" in bl:
                frames += 1
        if all(n in labels for n in ("start", "shot", "end")):
            return labels
    return None


def find_sprite(root: Path, needle: str) -> Path | None:
    """按导出符号名（不区分大小写）定位 sprite 目录。"""
    target = needle.lower()
    for d in sorted(root.iterdir()):
        if d.is_dir() and d.name.lower().endswith(target):
            return d
    # 兜底：目录名包含符号（FFDec 对匿名 sprite 只给 chid）
    for d in sorted(root.iterdir()):
        if d.is_dir() and target in d.name.lower():
            return d
    return None


def frames_of(sprite: Path) -> list[Path]:
    return sorted(sprite.glob("*.png"), key=lambda p: int(p.stem))


def copy(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)


def main() -> None:
    if not Path(FFDEC).exists():
        raise SystemExit(f"找不到 FFDec：{FFDEC}（用 FFDEC_JAR 指定）")
    blastout = index_dir(ASSET_ROOT / "bomb" / "blastout")
    bullet_dir = index_dir(ASSET_ROOT / "bomb" / "bullet")
    crater_dir = ASSET_ROOT / "bomb" / "crater"
    arm_root = ASSET_ROOT / "arm"

    balls_out = OUT / "balls"
    arm_out = OUT / "arm"
    manifest: dict = {"source": str(ASSET_ROOT), "weapons": {}, "balls": {}, "explosions": {}, "craters": {}, "missing": []}

    tmp = Path(tempfile.mkdtemp(prefix="ddt-swf-"))

    # ---------------------------------------------------------------- 炮弹
    seen_ball: set[int] = set()
    for key, (family, pic, template_id, normal, special) in WEAPONS.items():
        entry = {"family": family, "pic": pic, "templateId": template_id,
                 "normalBallId": normal, "specialBallId": special,
                 "icon": f"assets/weapon-{key}.png",
                 "hold": [f"assets/arm/{key}-hold-0.png", f"assets/arm/{key}-hold-1.png"],
                 "show": f"assets/arm/{key}-show.png"}
        for ball_id in (normal, special):
            if ball_id in seen_ball:
                continue
            seen_ball.add(ball_id)
            swf = blastout.get(f"blastout{ball_id}.swf")
            if swf is None:
                manifest["missing"].append(f"blastout{ball_id}.swf")
                continue
            stage = tmp / f"blast_{ball_id}"
            ffdec_export(swf, stage)

            bullet_sprite = find_sprite(stage, f"bullet{ball_id}")
            shoot_sprite = find_sprite(stage, f"shootmovie{ball_id}")
            kaipao_sprite = None
            # 武器本体动画 sprite：blastOut<ID>_fla._<形态>_5，带 start/shot/end
            # 三个帧标签（对应 GamePlayer.setWeaponMoiveActionSyc 的调用）。这是
            # 原版挂在人物后肩、蓄力举臂、出手甩出的武器本体，不是紫底武器栏
            # icon.png，也不是 dianqikaipao（开炮火花）。FFDec 按帧导出后，
            # start=f1、shot=f4、end=f8（SWF FrameLabel 边界，已用 -dumpSWF 核对）。
            weapon_movie_sprite = None
            for d in sorted(stage.iterdir()):
                if not d.is_dir():
                    continue
                low = d.name.lower()
                if "kaipao" in low:
                    kaipao_sprite = d
                elif "fla._" in low:
                    weapon_movie_sprite = d

            rec = {"swf": f"bomb/blastout/{swf.name}", "fps": swf_frame_rate(swf)}
            if bullet_sprite:
                fr = frames_of(bullet_sprite)
                copy(fr[0], balls_out / f"bullet-{ball_id}.png")
                rec["bullet"] = {"symbol": bullet_sprite.name.split("_", 3)[-1],
                                 "frames": len(fr), "file": f"assets/balls/bullet-{ball_id}.png"}
            else:
                manifest["missing"].append(f"bullet{ball_id} in {swf.name}")
            if shoot_sprite:
                fr = frames_of(shoot_sprite)
                copy(fr[0], balls_out / f"shoot-{ball_id}.png")
                rec["shootMovie"] = {"symbol": shoot_sprite.name.split("_", 3)[-1],
                                     "frames": len(fr), "file": f"assets/balls/shoot-{ball_id}.png"}
            if weapon_movie_sprite:
                fr = frames_of(weapon_movie_sprite)
                wdir = balls_out / f"weapon-{ball_id}"
                for i, p in enumerate(fr, 1):
                    copy(p, wdir / f"f{i:03d}.png")
                # 帧标签边界从 SWF 动态解析（黑白家电 end@7、司马砸缸 end@9），
                # 0 基帧号 → 1 基 PNG 序号：start→f001、shot→f004、end→f00N。
                # 全帧导出，运行时按阶段取区间；缺标签则报缺，不硬编码兜底。
                labels = weapon_movie_labels(swf)
                if labels:
                    rec["weaponMovie"] = {
                        "symbol": weapon_movie_sprite.name.split("_", 3)[-1],
                        "frames": len(fr), "dir": f"assets/balls/weapon-{ball_id}",
                        "start": labels["start"], "shot": labels["shot"], "end": labels["end"],
                        "cropX": MOVIE_CROP_ORIGIN[ball_id][0], "cropY": MOVIE_CROP_ORIGIN[ball_id][1],
                    }
                else:
                    manifest["missing"].append(f"weaponMovie labels(start/shot/end) in {swf.name}")
            else:
                manifest["missing"].append(f"weaponMovie(fla._?) in {swf.name}")
            if kaipao_sprite:
                out_dir = balls_out / f"shoot-{ball_id}"
                for i, p in enumerate(frames_of(kaipao_sprite), 1):
                    copy(p, out_dir / f"f{i:03d}.png")
                rec["shootEffect"] = {"symbol": kaipao_sprite.name.split("_", 3)[-1],
                                      "frames": len(frames_of(kaipao_sprite)),
                                      "dir": f"assets/balls/shoot-{ball_id}"}
            manifest["balls"][str(ball_id)] = rec
        manifest["weapons"][key] = entry

    # ---------------------------------------------------------------- 爆炸
    done_boom: set[str] = set()
    for ball_id, partical in BOMB_PARTICAL.items():
        if partical in done_boom:
            continue
        done_boom.add(partical)
        swf = bullet_dir.get(f"bullet{partical}.swf")
        if swf is None:
            manifest["missing"].append(f"bullet{partical}.swf")
            continue
        stage = tmp / f"boom_{partical}"
        ffdec_export(swf, stage)
        sprite = find_sprite(stage, f"blastoutmovie{partical}")
        if sprite is None:
            manifest["missing"].append(f"blastOutMovie{partical} in {swf.name}")
            continue
        # Blast frame exports are the lossless atlas sources, outside runtime dist.
        source_frames = f"art-source/ball-animation-frames/boom-{partical}"
        out_dir = REPO / source_frames
        frames = frames_of(sprite)
        for i, p in enumerate(frames, 1):
            copy(p, out_dir / f"f{i:03d}.png")
        manifest["explosions"][partical] = {
            "swf": f"bomb/bullet/{swf.name}",
            "symbol": sprite.name.split("_", 3)[-1],
            "frames": len(frames),
            "fps": swf_frame_rate(swf),
            "sourceFrames": source_frames,
        }

    # ---------------------------------------------------------------- 坑洞
    for ball_id, crater_id in CRATER.items():
        cdir = crater_dir / crater_id
        if not cdir.is_dir():
            manifest["missing"].append(f"crater/{crater_id}")
            continue
        idx = index_dir(cdir)
        shape = idx.get("crater.png")
        brink = idx.get("craterbrink.png")
        if shape:
            copy(shape, OUT / f"crater-{crater_id}.png")
        if brink:
            copy(brink, OUT / f"craterbrink-{crater_id}.png")
        manifest["craters"][crater_id] = {
            "shape": f"assets/crater-{crater_id}.png" if shape else None,
            "brink": f"assets/craterbrink-{crater_id}.png" if brink else None,
            "sourceShape": f"bomb/crater/{crater_id}/{shape.name}" if shape else None,
            "sourceBrink": f"bomb/crater/{crater_id}/{brink.name}" if brink else None,
        }

    # ---------------------------------------------------------------- 武器美术
    for key, (_family, pic, _tid, _n, _s) in WEAPONS.items():
        wdir = arm_root / pic
        if not wdir.is_dir():
            manifest["missing"].append(f"arm/{pic}")
            continue
        icon = wdir / "1" / "icon.png"
        if icon.exists():
            copy(icon, OUT / f"weapon-{key}.png")
        for d in (0, 1):
            hold = wdir / "1" / str(d) / "game.png"
            if hold.exists():
                copy(hold, arm_out / f"{key}-hold-{d}.png")
            else:
                manifest["missing"].append(f"arm/{pic}/1/{d}/game.png")
        show = wdir / "1" / "0" / "show.png"
        if show.exists():
            copy(show, arm_out / f"{key}-show.png")

    manifest_path = balls_out / "manifest.json"
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    # 同一份清单也产出为 ES 模块，运行时不 fetch JSON（离线站点版没有网络也能用）。
    js = [
        "/** 由 scripts/extract_weapon_assets.py 生成，请勿手改。 */",
        "export const BALL_ASSETS = " + json.dumps({
            "balls": {k: {"fps": v.get("fps"), "bullet": v.get("bullet"), "shootMovie": v.get("shootMovie"),
                          "weaponMovie": v.get("weaponMovie"), "shootEffect": v.get("shootEffect")}
                      for k, v in manifest["balls"].items()},
            "explosions": manifest["explosions"],
            "craters": manifest["craters"],
            "missing": manifest["missing"],
        }, ensure_ascii=False, indent=2) + ";",
        "",
    ]
    (REPO / "dist" / "js" / "ball-assets.js").write_text("\n".join(js), encoding="utf-8")
    shutil.rmtree(tmp, ignore_errors=True)
    print(f"已写入 {manifest_path}")
    print(f"炮弹 {len(manifest['balls'])} 个 / 爆炸 {len(manifest['explosions'])} 组 / "
          f"武器 {len(manifest['weapons'])} 把 / 缺失 {len(manifest['missing'])} 项")
    for m in manifest["missing"]:
        print("  MISSING:", m)


if __name__ == "__main__":
    main()
