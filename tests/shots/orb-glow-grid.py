"""星のキャラの影の見比べの絵を並べる（tests/shots/orb-glow-shots.mjs で撮った絵から）。
使い方：python -X utf8 tests/shots/orb-glow-grid.py <撮った絵のフォルダー> <出力のフォルダー> [案:見出し ...]
  行＝案、列＝地（白・明るい灰・暗い・写真）。各ますは左に実寸（この画面の倍率の画素のまま）、右に 3 倍（画素をそのまま拡大）。
  --before=フォルダー を見出しの前に置くと、各ますに変更前と変更後を実寸で並べる。
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

src = Path(sys.argv[1])
out = Path(sys.argv[2])
before = Path(sys.argv.pop(3)[9:]) if len(sys.argv) > 3 and sys.argv[3].startswith("--before=") else None
rows = [a.split(":", 1) for a in sys.argv[3:]] or [["now", "今（黒い影）"], ["none", "影なし"], ["glow", "金の光"]]
meta = json.loads((src / "shots.json").read_text("utf8"))
GROUNDS = [("white", "白"), ("lightgray", "明るい灰"), ("dark", "暗い"), ("photo", "写真（柄の多い壁紙）")]
THEMES = [("dark", "ダーク")]
ZOOM = 1 if before else 3
HALF = 56  # 星の中心から切り出す半分の幅（DIP）。キャラの絵は星の 2 倍で、窓の mask で 80% の所までに消える

font = ImageFont.truetype("C:/Windows/Fonts/YuGothM.ttc", 26)
small = ImageFont.truetype("C:/Windows/Fonts/YuGothM.ttc", 20)
orb = meta["orb"]
cx, cy = orb["x"] + orb["w"] / 2, orb["y"] + orb["h"] / 2
values = {(s["theme"], s["variant"]): s["value"] for s in meta["shots"]}

out.mkdir(parents=True, exist_ok=True)
for theme, tlabel in THEMES:
    tiles = {}
    old = {}
    for v, _ in rows:
        for g, _ in GROUNDS:
            im = Image.open(src / f"{theme}--{v}--{g}.png").convert("RGB")
            sf = im.width / meta["window"]["w"]
            box = tuple(round(n * sf) for n in (cx - HALF, cy - HALF, cx + HALF, cy + HALF))
            tiles[(v, g)] = im.crop(box)
            if before:
                old[(v, g)] = Image.open(before / f"{theme}--{v}--{g}.png").convert("RGB").crop(box)
    t = next(iter(tiles.values()))
    a = t.width  # 実寸のますの画素
    z = a * ZOOM
    gap, pad, head, left = 10, 16, 100, 230
    cell_w = a + gap + z
    W = left + len(GROUNDS) * (cell_w + pad) + pad
    H = head + len(rows) * (z + pad + (0 if before else 34)) + pad
    sheet = Image.new("RGB", (W, H), (88, 88, 92))
    d = ImageDraw.Draw(sheet)
    title = "常駐の星　　左は変更前　／　右は変更後" if before else f"{tlabel}の見た目 — 行：案 / 列：地。各ますの左が実寸（拡大率 {sf:.2f} の画素のまま）、右が 3 倍"
    d.text((pad, 14), title, font=font, fill="white")
    for j, (g, glabel) in enumerate(GROUNDS):
        d.text((left + j * (cell_w + pad), head - 36), glabel, font=font, fill="white")
    for i, (v, vlabel) in enumerate(rows):
        y = head + i * (z + pad + (0 if before else 34))
        d.text((pad, y + 4), vlabel, font=font, fill="white")
        if not before:
            d.text((pad, y + z + 6), values.get((theme, v), ""), font=small, fill=(220, 220, 220))
        for j, (g, _) in enumerate(GROUNDS):
            x = left + j * (cell_w + pad)
            tile = tiles[(v, g)]
            sheet.paste(old[(v, g)] if before else tile, (x, y + (z - a) // 2))
            sheet.paste(tile.resize((z, z), Image.NEAREST), (x + a + gap, y))
    name = out / "orb-disc.png" if before else out / f"orb-glow-{theme}.png"
    sheet.save(name, optimize=True)
    print(name, sheet.size)
