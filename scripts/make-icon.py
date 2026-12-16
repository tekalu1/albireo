# build/icon.ico を作る（Albireo の 2 色：トパーズとサファイアの星）。
# 使い方：uv run --no-project --with pillow python scripts/make-icon.py
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

S = 1024
TOPAZ = (232, 184, 90, 255)
SAPPHIRE = (110, 130, 255, 255)


def star(draw: ImageDraw.ImageDraw, cx: float, cy: float, r: float, k: float, fill) -> None:
    """4 つの尖りの星。k は凹みの深さ（小さいほど細い）"""
    pts = []
    for i in range(8):
        a = math.pi / 4 * i - math.pi / 2
        rr = r if i % 2 == 0 else r * k
        pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
    draw.polygon(pts, fill=fill)


img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle((0, 0, S - 1, S - 1), radius=int(S * 0.22), fill=(18, 20, 26, 255))
glow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)
star(gd, S * 0.5, S * 0.5, S * 0.40, 0.30, (232, 184, 90, 200))
glow = glow.filter(ImageFilter.GaussianBlur(S * 0.03))
img = Image.alpha_composite(img, glow)
d = ImageDraw.Draw(img)
star(d, S * 0.5, S * 0.5, S * 0.38, 0.26, TOPAZ)
# 連星のもう 1 つ（サファイア）
star(d, S * 0.74, S * 0.28, S * 0.11, 0.30, SAPPHIRE)

out = Path(__file__).resolve().parent.parent / 'build'
out.mkdir(exist_ok=True)
img.save(out / 'icon.ico', sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
img.resize((512, 512), Image.LANCZOS).save(out / 'icon.png')
print('ok', out / 'icon.ico')
