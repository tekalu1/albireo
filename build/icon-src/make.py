"""Albireo のアイコンを SVG から書き出す。

元: QuiverAI arrow-2.5 の生成（quiver/c-dots-0.svg。粒でできた体＋細い輪）を土台に、
顔をふだんの姿（src/renderer/foundation/character.js の BASE。縦長の楕円の開いた目・にっこりの口）に描き直し、
粒の色をトークンの金に揃えたもの。
48px 以下は粒が潰れるので、C の見た目（暗い地に金の粒の縁・白い目・横の細い輪）を保って抽象化した版を使う。
候補 S1（縁だけ粒・中は暗い琥珀で塗る）・S2（金で塗る・墨の目）・S3（大きな粒を少し）を compare.png で比べ、S1 を選んだ。
実行: uv run --no-project --with resvg-py --with pillow python build/icon-src/make.py
出力:
  build/icon.png（1024）・build/icon-512.png・build/icon.ico（16〜48 は小さい用、64〜256 は C）・build/icon.icns
  build/installerSidebar.bmp（164×314）・build/installerHeader.bmp（150×57）（NSIS のインストーラーの絵）
  resources/tray/tray.ico・tray.png・tray@2x.png（Windows）・trayTemplate.png・trayTemplate@2x.png（Mac）
  docs/shots/icon/compare.png・chosen-small.png
"""
import colorsys
import io
import math
import re
from pathlib import Path

import resvg_py
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "build" / "icon-src"
TRAY = ROOT / "resources" / "tray"
SHOTS = ROOT / "docs" / "shots" / "icon"

# トークン（src/renderer/foundation/tokens.looks.css の gold）
GOLD = "#F2B45C"       # --art-topaz 242 180 92
WHITE = "#FFF6E8"      # --art-white 255 246 232
INK = "#0E0F12"
GOLD_HSV = colorsys.rgb_to_hsv(0xF2 / 255, 0xB4 / 255, 0x5C / 255)

# ふだんの顔（character.js の BASE。球の半径を 1 とした顔の座標。y は上向き）
EYE_X, EYE_Y, EYE_W, EYE_H = 0.33, 0.10, 0.075, 0.12
MOUTH_Y, MOUTH_W, MOUTH_CURVE = -0.30, 0.15, 1.6


def svg(body, size=1024, vb=None):
    vb = vb or size
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 {vb} {vb}">{body}</svg>'


def face(cx, cy, r, color, k=1.0, mouth_w=None, glow=False):
    """ふだんの顔。k は目と口を大きくする倍率（小さいサイズ用）。"""
    ew, eh = EYE_W * r * k, EYE_H * r * k
    ex = EYE_X * r * (1 + (k - 1) * 0.25)
    ey = cy - EYE_Y * r
    out = ""
    if glow:
        out += ('<defs><radialGradient id="eg"><stop offset="0" stop-color="#FFE2A8" stop-opacity="0.55"/>'
                '<stop offset="1" stop-color="#FFB542" stop-opacity="0"/></radialGradient></defs>')
        for s in (-1, 1):
            out += f'<circle cx="{cx + s * ex:.2f}" cy="{ey:.2f}" r="{eh * 2.6:.2f}" fill="url(#eg)"/>'
    for s in (-1, 1):
        out += (f'<rect x="{cx + s * ex - ew:.2f}" y="{ey - eh:.2f}" width="{2 * ew:.2f}" height="{2 * eh:.2f}" '
                f'rx="{ew:.2f}" fill="{color}"/>')
    mw = (mouth_w or MOUTH_W) * r * k
    my = cy - MOUTH_Y * r * (1 + (k - 1) * 0.15)
    lift = MOUTH_CURVE * (mw / r) ** 2 * r  # 端の持ち上がり
    sw = max(0.05 * r * k, 0.028 * r)
    out += (f'<path d="M{cx - mw:.2f} {my - lift:.2f}Q{cx:.2f} {my + lift:.2f} {cx + mw:.2f} {my - lift:.2f}" '
            f'stroke="{color}" stroke-width="{sw:.2f}" stroke-linecap="round" fill="none"/>')
    return out


def recolor(hexcol):
    rgb = [int(hexcol[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    h, s, v = colorsys.rgb_to_hsv(*rgb)
    if s < 0.15:  # 白・黒はそのまま
        return hexcol
    r, g, b = colorsys.hsv_to_rgb(GOLD_HSV[0], min(s, GOLD_HSV[1] + 0.06), min(v, 0.97))
    return "#%02X%02X%02X" % (round(r * 255), round(g * 255), round(b * 255))


def bg_squircle(size=1024, r=228, halo=0.0):
    s = ('<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">'
         '<stop offset="0" stop-color="#16171C"/><stop offset="1" stop-color="#0A0B0E"/></linearGradient>'
         '<radialGradient id="halo" cx="0.5" cy="0.48" r="0.45">'
         f'<stop offset="0" stop-color="{GOLD}" stop-opacity="{halo}"/>'
         f'<stop offset="1" stop-color="{GOLD}" stop-opacity="0"/></radialGradient></defs>'
         f'<rect width="{size}" height="{size}" rx="{r}" fill="url(#bg)"/>')
    if halo:
        s += f'<rect width="{size}" height="{size}" rx="{r}" fill="url(#halo)"/>'
    return s


# ---- 大きい版（64px 以上）: 案 C の生成を土台に、顔をふだんの姿へ ----------------------------
def icon_large():
    s = (SRC / "quiver" / "c-dots-0.svg").read_text(encoding="utf-8")
    inner = s[s.index(">", s.index("<svg")) + 1: s.rindex("</svg>")]
    drop = []
    for m in re.finditer(r"<(path|circle)\b[^>]*/>", inner):
        t = m.group(0)
        if 'fill="#0B0C0D"' in t and t.startswith("<path"):        # 生成の地（自前の地に揃える）
            drop.append(m.span())
        elif re.search(r'fill="url\(#paint[12]_', t):              # 閉じた目の位置の光
            drop.append(m.span())
        elif 'stroke="#FFF9E7"' in t:                              # 閉じた目と口
            drop.append(m.span())
    for a, b in reversed(drop):
        inner = inner[:a] + inner[b:]
    inner = re.sub(r"#[0-9A-Fa-f]{6}\b", lambda m: recolor(m.group(0).upper()), inner)
    # 生成の球: 中心 (256, 241)・半径 140（縁の粒から測った値）
    # 512 四方の中央まで、輪・体・顔をまとめて下げる。
    cy = 241
    dy = 256 - cy
    f = face(256, cy, 140, WHITE, k=1.05, glow=True)
    return svg(bg_squircle() + f'<g transform="scale(2) translate(0 {dy})">{inner}{f}</g>')


# ---- 小さい版（48px 以下）の候補。64 の格子で描く ------------------------------------------
def side_ring(cx, cy, r, w, color, uid):
    """C と同じ、体の左右にだけ見える細い傾いた輪。"""
    rx, ry, rot = r * 1.5, r * 0.44, -10
    return (f'<defs><mask id="out{uid}" maskUnits="userSpaceOnUse"><rect width="64" height="64" fill="#fff"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{r + w * 1.3:.2f}" fill="#000"/></mask></defs>'
            f'<ellipse cx="{cx}" cy="{cy + r * 0.12:.2f}" rx="{rx:.2f}" ry="{ry:.2f}" transform="rotate({rot} {cx} {cy})" '
            f'stroke="{color}" stroke-width="{w:.2f}" fill="none" mask="url(#out{uid})"/>')


def rim_dots(cx, cy, r, n, dr, color):
    out = ""
    for i in range(n):
        a = 2 * math.pi * i / n - math.pi / 2
        out += f'<circle cx="{cx + r * math.cos(a):.2f}" cy="{cy + r * math.sin(a):.2f}" r="{dr:.2f}" fill="{color}"/>'
    return out


def small(kind, with_bg, mono=False):
    """kind: s1 / s2 / s3。with_bg: アプリのアイコン（暗い角丸の地）か、トレイ（地なし）か。mono: Mac のテンプレート。"""
    cx, cy = 32, 32
    r = 19.5 if with_bg else 22.5
    gold, white = ("#000", None) if mono else (GOLD, WHITE)
    body = bg_squircle(64, 14) if with_bg else ""
    ring = side_ring(cx, cy, r, 2.6 if not with_bg else 2.2, "#000" if mono else "#E0A048", kind)
    if kind == "s1":  # 縁だけ粒、中は暗い琥珀で塗る、白い目
        fill = ("#000" if mono else "url(#core)")
        body += ('<defs><radialGradient id="core" cx="0.5" cy="0.42" r="0.62"><stop offset="0" stop-color="#9A611E"/>'
                 '<stop offset="1" stop-color="#3A240C"/></radialGradient></defs>')
        body += ring + f'<circle cx="{cx}" cy="{cy}" r="{r * 0.88:.2f}" fill="{fill}"/>' + rim_dots(cx, cy, r * 0.9, 18, r * 0.12, gold)
        fc = white
    elif kind == "s2":  # 金で塗る、墨の目
        body += ('<defs><radialGradient id="core" cx="0.4" cy="0.35" r="0.75"><stop offset="0" stop-color="#F8C97E"/>'
                 f'<stop offset="1" stop-color="#E29C3E"/></radialGradient></defs>')
        body += ring + f'<circle cx="{cx}" cy="{cy}" r="{r:.2f}" fill="{"#000" if mono else "url(#core)"}"/>'
        fc = INK
    else:  # s3: 大きな粒を少し
        body += ring
        step = r * 0.36
        for j in range(-3, 4):
            for i in range(-3, 4):
                x = cx + (i + (0.5 if j % 2 else 0)) * step
                y = cy + j * step * 0.87
                d = math.hypot(x - cx, y - cy)
                if d < r * 0.98:
                    body += f'<circle cx="{x:.2f}" cy="{y:.2f}" r="{step * 0.36:.2f}" fill="{gold}"/>'
        fc = white
    if mono:  # 目と口を抜く
        f = face(cx, cy, r, "#000", k=1.9, mouth_w=0.2)
        return svg(f'<defs><mask id="m" maskUnits="userSpaceOnUse"><rect width="64" height="64" fill="#fff"/>{f}</mask></defs>'
                   f'<g mask="url(#m)">{body}</g>', 64)
    return svg(body + face(cx, cy, r, fc, k=1.9, mouth_w=0.2), 64)


CHOSEN = "s1"


def render(svg_text, px):
    png = resvg_py.svg_to_bytes(svg_string=svg_text, width=px, height=px)
    return Image.open(io.BytesIO(bytes(png))).convert("RGBA")


def app_icon(px):
    return render(small(CHOSEN, True) if px <= 48 else LARGE, px)


def white_template(im):
    return Image.merge("RGBA", (*Image.new("RGB", im.size, (255, 255, 255)).split(), im.getchannel("A")))


LARGE = icon_large()

# ---- インストーラーの絵（NSIS の MUI。24 ビット BMP の決まり） ----------------------------
def dark_panel(w, h, icon_px, xy):
    """アイコンと同じ暗い地（上 #16171C → 下 #0A0B0E、金の淡い光）に C のキャラ（開いた目）を置く。"""
    im = Image.new("RGB", (w, h))
    px = im.load()
    top, bot, gold = (0x16, 0x17, 0x1C), (0x0A, 0x0B, 0x0E), (0xF2, 0xB4, 0x5C)
    cx, cy, rad = w / 2, h * 0.46, max(w, h) * 0.55
    for y in range(h):
        t = y / max(h - 1, 1)
        base = [top[i] + (bot[i] - top[i]) * t for i in range(3)]
        for x in range(w):
            k = max(0.0, 1 - math.hypot(x - cx, y - cy) / rad) ** 2 * 0.16
            px[x, y] = tuple(round(base[i] + (gold[i] - base[i]) * k) for i in range(3))
    icon = render(LARGE, icon_px)
    im.paste(icon, xy, icon)
    return im


def main():
    TRAY.mkdir(parents=True, exist_ok=True)
    SHOTS.mkdir(parents=True, exist_ok=True)
    cand = SRC / "candidates"
    cand.mkdir(exist_ok=True)
    for old in list(cand.glob("*.svg")) + [SRC / "icon-small.svg"]:
        old.unlink(missing_ok=True)

    # 元の SVG を残す
    (SRC / "icon.svg").write_text(LARGE, encoding="utf-8")
    (SRC / "icon-small.svg").write_text(small(CHOSEN, True), encoding="utf-8")
    (SRC / "tray.svg").write_text(small(CHOSEN, False), encoding="utf-8")
    (SRC / "trayTemplate.svg").write_text(small(CHOSEN, False, mono=True), encoding="utf-8")
    for k in ("s1", "s2", "s3"):
        (cand / f"small-{k}.svg").write_text(small(k, True), encoding="utf-8")

    # アプリのアイコン
    app_icon(1024).save(ROOT / "build" / "icon.png")
    app_icon(512).save(ROOT / "build" / "icon-512.png")
    ico_sizes = [16, 24, 32, 48, 64, 128, 256]
    imgs = [app_icon(s) for s in ico_sizes]
    imgs[-1].save(ROOT / "build" / "icon.ico", format="ICO", sizes=[(s, s) for s in ico_sizes], append_images=imgs[:-1])
    mac = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    b = render(LARGE, 824)
    mac.paste(b, (100, 100), b)
    mac.save(ROOT / "build" / "icon.icns", format="ICNS")

    # インストーラーの絵（左の縦長 164×314・右上の横長 150×57）
    side, head = 116, 41
    dark_panel(164, 314, side, ((164 - side) // 2, (314 - side) // 2)).save(ROOT / "build" / "installerSidebar.bmp", format="BMP")
    dark_panel(150, 57, head, (150 - head - 8, (57 - head) // 2)).save(ROOT / "build" / "installerHeader.bmp", format="BMP")

    # トレイ
    tw = small(CHOSEN, False)
    tm = small(CHOSEN, False, mono=True)
    render(tw, 16).save(TRAY / "tray.png")
    render(tw, 32).save(TRAY / "tray@2x.png")
    tsz = [16, 20, 24, 32, 48]
    timgs = [render(tw, s) for s in tsz]
    timgs[-1].save(TRAY / "tray.ico", format="ICO", sizes=[(s, s) for s in tsz], append_images=timgs[:-1])
    render(tm, 16).save(TRAY / "trayTemplate.png")
    render(tm, 32).save(TRAY / "trayTemplate@2x.png")

    # 比べの画像: 行ごとに、暗い地（#202020）と明るい地（#F3F3F3）
    sizes = [256, 128, 64, 48, 32, 24, 16]
    rows = [("C large (64+)", lambda px: render(LARGE, px), sizes)]
    for k in ("s1", "s2", "s3"):
        rows.append((f"small {k}{' (chosen)' if k == CHOSEN else ''} / app", lambda px, k=k: render(small(k, True), px), [48, 32, 24, 16]))
        rows.append((f"small {k} / tray", lambda px, k=k: render(small(k, False), px), [48, 32, 24, 16]))
    rows.append(("tray Mac template (chosen)", lambda px: render(small(CHOSEN, False, mono=True), px), [32, 16]))
    rows.append(("app icon as shipped (ico)", app_icon, sizes))
    bgs = [("dark", (32, 32, 32)), ("light", (243, 243, 243))]
    colw = sum(sizes) + 20 * len(sizes) + 24
    hs = [max(sz) + 40 for _, _, sz in rows]
    sheet = Image.new("RGB", (colw * 2, sum(hs)), (90, 90, 90))
    d = ImageDraw.Draw(sheet)
    y0 = 0
    for (label, fn, sz), h in zip(rows, hs):
        for bi, (bname, bg) in enumerate(bgs):
            x0 = bi * colw
            d.rectangle([x0, y0, x0 + colw - 3, y0 + h - 3], fill=bg)
            x = x0 + 24
            for s in sz:
                im = fn(s)
                if "Mac" in label and bname == "dark":
                    im = white_template(im)  # macOS は暗いメニューバーでテンプレートを白に塗る
                sheet.paste(im, (x, y0 + 26 + (max(sz) - s) // 2), im)
                x += s + 20
            d.text((x0 + 6, y0 + 6), f"{label} / {bname} / " + " ".join(map(str, sz)), fill=(220, 60, 60))
        y0 += h
    sheet.save(SHOTS / "compare.png")

    # 小さい候補の拡大（実寸を上に、8 倍・4 倍を下に）
    z = Image.new("RGB", (1700, 2 * 230), (90, 90, 90))
    for bi, (_, bg) in enumerate(bgs):
        yb = bi * 230
        ImageDraw.Draw(z).rectangle([0, yb, 1699, yb + 227], fill=bg)
        x = 12
        for k in ("s1", "s2", "s3"):
            for withbg in (True, False):
                im = render(small(k, withbg), 16)
                big = im.resize((128, 128), Image.NEAREST)
                z.paste(im, (x, yb + 8), im)
                z.paste(big, (x, yb + 32), big)
                im = render(small(k, withbg), 32)
                big = im.resize((128, 128), Image.NEAREST)
                z.paste(im, (x + 136, yb + 0), im)
                z.paste(big, (x + 136, yb + 32), big)
                x += 280
    z.save(SHOTS / "chosen-small.png")


if __name__ == "__main__":
    main()
