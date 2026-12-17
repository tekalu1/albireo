"""Albireo のアイコンを SVG から書き出す。

元: QuiverAI arrow-2.5 の生成（quiver/ に保存）を、トークンの色・線の太さ・余白に揃えて描き直したもの。
案は A（光る体）・B（平らな体＋輪）・C（粒子の体）。B を選んだ: 16〜32px でも丸・目・輪の形が残り、
ライト・ダークのどちらの地でも輪郭が立つ（A は光が小さいサイズで濁り、C は 48px 以下で粒子が潰れる）。
16〜32px は icon-small.svg（体を大きく、線を太く、口を落とした版）から書き出す。
実行: uv run --no-project --with resvg-py --with pillow python build/icon-src/make.py
出力:
  build/icon.png（1024）・build/icon-512.png・build/icon.ico（16〜256）・build/icon.icns
  resources/tray/tray.png・tray@2x.png・tray.ico（Windows。ライト・ダークの両方のタスクバー）
  resources/tray/trayTemplate.png・trayTemplate@2x.png（Mac のメニューバー。黒＋透明）
  docs/shots/icon/compare.png（案 A・B・C の比べ）・chosen.png（選んだ案の各サイズ）
"""
import io
import math
from pathlib import Path

import resvg_py
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "build" / "icon-src"
TRAY = ROOT / "resources" / "tray"
SHOTS = ROOT / "docs" / "shots" / "icon"

# トークン（src/renderer/foundation/tokens.looks.css の gold）
GOLD = "#F2B45C"        # --art-topaz 242 180 92（暗い地）
GOLD_DEEP = "#AA640C"   # --art-topaz 170 100 12（明るい地）
WHITE = "#FFF6E8"       # --art-white 255 246 232
INK = "#0E0F12"         # 地・目の線


def ring_parts(cx, cy, rx, ry, rot):
    """傾いた輪を、奥（上半分）と手前（下半分）の 2 本の弧の path に分ける。"""
    def pt(t):
        x, y = rx * math.cos(t), ry * math.sin(t)
        a = math.radians(rot)
        return cx + x * math.cos(a) - y * math.sin(a), cy + x * math.sin(a) + y * math.cos(a)

    def arc(t0, t1):
        x0, y0 = pt(t0)
        x1, y1 = pt(t1)
        return f"M{x0:.2f} {y0:.2f}A{rx} {ry} {rot} 0 1 {x1:.2f} {y1:.2f}"

    # SVG の y は下向き。t=0..pi が下側（手前）
    return arc(math.pi, 2 * math.pi), arc(0, math.pi)


def eyes(cx, cy, dx, w, h, sw, color):
    """閉じた目（下に弧を描く線）を 2 本。"""
    out = []
    for s in (-1, 1):
        ex = cx + s * dx
        out.append(
            f'<path d="M{ex - w / 2:.2f} {cy:.2f}Q{ex:.2f} {cy + h:.2f} {ex + w / 2:.2f} {cy:.2f}" '
            f'stroke="{color}" stroke-width="{sw}" stroke-linecap="round" fill="none"/>'
        )
    return "".join(out)


def bg_squircle(size=1024, r=228):
    return (
        '<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">'
        '<stop offset="0" stop-color="#17181D"/><stop offset="1" stop-color="#0B0C0F"/></linearGradient>'
        '<radialGradient id="halo" cx="0.5" cy="0.49" r="0.42">'
        f'<stop offset="0" stop-color="{GOLD}" stop-opacity="0.30"/>'
        f'<stop offset="1" stop-color="{GOLD}" stop-opacity="0"/></radialGradient></defs>'
        f'<rect width="{size}" height="{size}" rx="{r}" fill="url(#bg)"/>'
        f'<rect width="{size}" height="{size}" rx="{r}" fill="url(#halo)"/>'
    )


def planet(cx, cy, r, ring, ring_w, ring_color, gap, gap_color, body, face):
    """丸い体・傾いた輪（奥は体の後ろ、手前は体の前に、地の色のすき間を挟んで）・顔。"""
    back, front = ring_parts(*ring)
    return (
        f'<path d="{back}" stroke="{ring_color}" stroke-width="{ring_w}" stroke-linecap="round" fill="none"/>'
        f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{body}"/>'
        f"{face}"
        f'<clipPath id="inbody"><circle cx="{cx}" cy="{cy}" r="{r + 1}"/></clipPath>'
        f'<path d="{front}" stroke="{gap_color}" stroke-width="{ring_w + 2 * gap}" fill="none" clip-path="url(#inbody)"/>'
        f'<path d="{front}" stroke="{ring_color}" stroke-width="{ring_w}" stroke-linecap="round" fill="none"/>'
    )


def svg(body, size=1024):
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 {size} {size}">{body}</svg>'


# ---- 案 B（選んだ案）: 平らな金の体・眠った目・小さな口・白の輪 ------------------------------
def icon_b(small=False):
    cx, cy = 512, 492
    if small:  # 16〜32px 用: 体を大きく、線を太く、口を落とす
        r, ring, rw, gap = 300, (512, 540, 440, 118, -18), 78, 30
        face = eyes(cx, cy - 6, 112, 118, 52, 62, INK)
    else:
        r, ring, rw, gap = 252, (512, 540, 388, 104, -18), 46, 22
        face = eyes(cx, cy - 18, 94, 100, 42, 40, INK) + f'<circle cx="{cx}" cy="{cy + 62}" r="17" fill="{INK}"/>'
    body = '<defs><radialGradient id="orb" cx="0.38" cy="0.32" r="0.75">' \
           '<stop offset="0" stop-color="#F8C97E"/>' \
           f'<stop offset="0.6" stop-color="{GOLD}"/><stop offset="1" stop-color="#E29C3E"/></radialGradient></defs>'
    return svg(bg_squircle() + body + planet(cx, cy, r, ring, rw, WHITE, gap, "#121317", "url(#orb)", face))


# ---- 案 A: 光る体（金の光の輪郭）・白い目と口・白の輪 -----------------------------------------
def icon_a(small=False):
    cx, cy, r = 512, 500, 250
    glow = (
        '<defs><radialGradient id="glow" cx="0.5" cy="0.5" r="0.5">'
        f'<stop offset="0.55" stop-color="{GOLD}" stop-opacity="0.55"/><stop offset="1" stop-color="{GOLD}" stop-opacity="0"/></radialGradient>'
        '<radialGradient id="orbA" cx="0.4" cy="0.35" r="0.7"><stop offset="0" stop-color="#FFD58F"/>'
        f'<stop offset="1" stop-color="#E8A748"/></radialGradient></defs>'
        f'<circle cx="{cx}" cy="{cy}" r="{r * 1.45}" fill="url(#glow)"/>'
    )
    face = eyes(cx, cy - 16, 96, 104, 40, 34, WHITE) + f'<circle cx="{cx}" cy="{cy + 58}" r="15" fill="{WHITE}"/>'
    return svg(bg_squircle() + glow + planet(cx, cy, r, (512, 548, 400, 112, -22), 30, WHITE, 16, "#E8A748", "url(#orbA)", face))


# ---- トレイ（Windows）: 地なし。金の体に濃い金の縁、目は墨、輪は濃い金。ライト・ダークの両方で見える ----
def tray_win(px):
    # 16 の格子で描いて px に拡大（@2x は 32）
    s = px / 16
    cx, cy, r = 8 * s, 7.6 * s, 5.0 * s
    ring = (8 * s, 8.6 * s, 7.4 * s, 2.3 * s, -20)
    face = eyes(cx, cy - 0.2 * s, 1.9 * s, 1.9 * s, 1.0 * s, 1.15 * s, "#24160A")
    body = f'<circle cx="{cx}" cy="{cy}" r="{r + 0.5 * s}" fill="{GOLD_DEEP}"/>'
    return svg(body + planet(cx, cy, r, ring, 1.3 * s, GOLD_DEEP, 0.0, GOLD_DEEP, GOLD, face), px)


# ---- トレイ（Mac のテンプレート）: 黒一色＋透明。目と輪の手前のすき間は抜く ----
def tray_mac(px):
    s = px / 16
    cx, cy, r = 8 * s, 7.6 * s, 5.0 * s
    back, front = ring_parts(8 * s, 8.6 * s, 7.4 * s, 2.3 * s, -20)
    rw = 1.3 * s
    eye = eyes(cx, cy - 0.2 * s, 1.9 * s, 1.9 * s, 1.0 * s, 1.15 * s, "#000")
    return svg(
        f'<defs><clipPath id="inbody"><circle cx="{cx}" cy="{cy}" r="{r + 0.5}"/></clipPath>'
        '<mask id="m" maskUnits="userSpaceOnUse">'
        f'<rect width="{px}" height="{px}" fill="#fff"/>{eye}'
        f'<path d="{front}" stroke="#000" stroke-width="{rw + 2 * 0.9 * s}" fill="none" clip-path="url(#inbody)"/></mask></defs>'
        f'<g mask="url(#m)"><path d="{back}" stroke="#000" stroke-width="{rw}" stroke-linecap="round" fill="none"/>'
        f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="#000"/></g>'
        f'<path d="{front}" stroke="#000" stroke-width="{rw}" stroke-linecap="round" fill="none"/>',
        px,
    )


def render(svg_text, px):
    png = resvg_py.svg_to_bytes(svg_string=svg_text, width=px, height=px)
    return Image.open(io.BytesIO(bytes(png))).convert("RGBA")


def render_icon(make, px):
    return render(make(small=px <= 32), px)


def main():
    TRAY.mkdir(parents=True, exist_ok=True)
    SHOTS.mkdir(parents=True, exist_ok=True)
    cand = SRC / "candidates"
    cand.mkdir(exist_ok=True)

    # 元の SVG を残す
    (SRC / "icon.svg").write_text(icon_b(), encoding="utf-8")
    (SRC / "icon-small.svg").write_text(icon_b(small=True), encoding="utf-8")
    (SRC / "tray.svg").write_text(tray_win(16), encoding="utf-8")
    (SRC / "trayTemplate.svg").write_text(tray_mac(16), encoding="utf-8")
    (cand / "a-glow.svg").write_text(icon_a(), encoding="utf-8")
    (cand / "b-planet.svg").write_text(icon_b(), encoding="utf-8")
    c_text = (SRC / "quiver" / "c-dots-0.svg").read_text(encoding="utf-8")

    # アプリのアイコン
    render_icon(icon_b, 1024).save(ROOT / "build" / "icon.png")
    render_icon(icon_b, 512).save(ROOT / "build" / "icon-512.png")
    ico_sizes = [16, 24, 32, 48, 64, 128, 256]
    imgs = [render_icon(icon_b, s) for s in ico_sizes]
    imgs[-1].save(ROOT / "build" / "icon.ico", format="ICO", sizes=[(s, s) for s in ico_sizes], append_images=imgs[:-1])
    # Mac: 1024 の中に 824 の体（Apple の格子の余白）
    mac = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    body = render_icon(icon_b, 824)
    mac.paste(body, (100, 100), body)
    mac.save(ROOT / "build" / "icon.icns", format="ICNS")

    # トレイ
    render(tray_win(16), 16).save(TRAY / "tray.png")
    render(tray_win(32), 32).save(TRAY / "tray@2x.png")
    tsz = [16, 20, 24, 32, 48]
    timgs = [render(tray_win(s), s) for s in tsz]
    timgs[-1].save(TRAY / "tray.ico", format="ICO", sizes=[(s, s) for s in tsz], append_images=timgs[:-1])
    render(tray_mac(16), 16).save(TRAY / "trayTemplate.png")
    render(tray_mac(32), 32).save(TRAY / "trayTemplate@2x.png")

    # 比べの画像
    sizes = [256, 64, 48, 32, 24, 16]
    rows = [
        ("A 光る体", lambda px: render(icon_a(), px)),
        ("B 平らな体＋輪（選んだ案）", lambda px: render_icon(icon_b, px)),
        ("C 粒子の体（生成のまま）", lambda px: render(c_text, px)),
        ("トレイ Windows", lambda px: render(tray_win(16 if px <= 16 else 32), min(px, 32)) if px <= 32 else None),
        ("トレイ Mac テンプレート", lambda px: render(tray_mac(16 if px <= 16 else 32), min(px, 32)) if px <= 32 else None),
    ]
    bgs = [("dark", (32, 32, 32)), ("light", (243, 243, 243))]
    colw = sum(sizes) + 24 * len(sizes) + 24
    rowh = 256 + 48
    sheet = Image.new("RGB", (colw * 2, rowh * len(rows)), (90, 90, 90))
    d = ImageDraw.Draw(sheet)
    for ri, (label, fn) in enumerate(rows):
        for bi, (bname, bg) in enumerate(bgs):
            x0, y0 = bi * colw, ri * rowh
            d.rectangle([x0, y0, x0 + colw - 3, y0 + rowh - 3], fill=bg)
            x = x0 + 24
            for s in sizes:
                im = fn(s)
                if im is not None and label.startswith("トレイ Mac") and bname == "dark":
                    # macOS は暗いメニューバーでテンプレートを白に塗り替える。その見え方で並べる
                    im = Image.merge("RGBA", (*Image.new("RGB", im.size, (255, 255, 255)).split(), im.getchannel("A")))
                if im is not None:
                    sheet.paste(im, (x, y0 + 32 + (256 - s) // 2), im)
                x += s + 24
            d.text((x0 + 6, y0 + 6), f"{label.encode('ascii', 'ignore').decode().strip() or label[:1]} / {bname} / 256 64 48 32 24 16",
                   fill=(200, 60, 60))
    sheet.save(SHOTS / "compare.png")

    # 選んだ案を実寸で（タスクバーの 2 色の地、拡大なし）＋ 拡大した 16/32
    z = Image.new("RGB", (1100, 420), (90, 90, 90))
    for bi, (_, bg) in enumerate(bgs):
        y0 = bi * 210
        ImageDraw.Draw(z).rectangle([0, y0, 1099, y0 + 207], fill=bg)
        x = 16
        for im in [render_icon(icon_b, 16), render_icon(icon_b, 32), render(tray_win(16), 16), render(tray_win(32), 32),
                   render(tray_mac(16), 16), render(tray_mac(32), 32)]:
            big = im.resize((im.width * (8 if im.width == 16 else 4),) * 2, Image.NEAREST)
            z.paste(big, (x, y0 + 40), big)
            z.paste(im, (x, y0 + 8), im)
            x += 136 + 40
    z.save(SHOTS / "chosen-small.png")


if __name__ == "__main__":
    main()
