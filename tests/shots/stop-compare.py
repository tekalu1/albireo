# 止める仕組みの比べの絵：モックの ToBe（docs/shots/stop/mockup）と実装（docs/shots/stop/app）を並べる。
#   python tests/shots/stop-compare.py  → docs/shots/stop/compare/*.png
# モックの絵は、モックを開いて撮ったもの（ページ全体を撮り、06 の部品の枠・01〜03 の ToBe の枠で切り出した）。
# 実装の絵は tests/shots/stop-shots.mjs が撮ったもの（窓の DIP で切り出し、倍率に合わせて拡げる）。
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.join(os.path.dirname(__file__), '..', '..', 'docs', 'shots', 'stop')
MOCK, APP, OUT = (os.path.join(ROOT, d) for d in ('mockup', 'app', 'compare'))
os.makedirs(OUT, exist_ok=True)
FONT = next((f for f in ('C:/Windows/Fonts/YuGothM.ttc', 'C:/Windows/Fonts/meiryo.ttc', '/System/Library/Fonts/Hiragino Sans GB.ttc') if os.path.exists(f)), None)
font = lambda size: ImageFont.truetype(FONT, size) if FONT else ImageFont.load_default()
BG, INK, SUB = (24, 24, 28), (236, 236, 240), (150, 150, 160)
PAD = 16

# 実装の窓（DIP 464x680）から切り出す所
CROP = {
    'orb': (0, 450, 464, 680),       # 星と吹き出し
    'toast': (0, 360, 464, 680),     # 知らせ・吹き出し・星
    'panel': (30, 140, 464, 680),    # パネル（キャラから入力欄まで）
    'comp': (30, 430, 464, 670),     # パネルの下半分（札・字幕・入力欄）
}


def app(name, scale=100, crop=None):
    im = Image.open(os.path.join(APP, f'{name}-{scale}.png')).convert('RGB')
    if crop:
        s = im.width / 464
        im = im.crop(tuple(round(c * s) for c in CROP[crop]))
    return im


def mock(name):
    return Image.open(os.path.join(MOCK, f'{name}.png')).convert('RGB')


def fit(im, h):
    return im.resize((round(im.width * h / im.height), h), Image.LANCZOS)


def table(title, cols, rows, out, h=None):
    """rows: [(行の名前, [絵, ...])]。h があれば各絵をその高さに揃える"""
    rows = [(n, [fit(i, h) if h else i for i in ims]) for n, ims in rows]
    cw = [max(r[1][c].width for r in rows) for c in range(len(cols))]
    lw = 210
    rh = [max(i.height for i in ims) for _, ims in rows]
    W = lw + sum(cw) + PAD * (len(cols) + 1)
    H = 44 + 28 + sum(rh) + PAD * (len(rows) + 1)
    sheet = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(sheet)
    d.text((PAD, 12), title, fill=INK, font=font(20))
    x = lw + PAD
    for c, name in enumerate(cols):
        d.text((x, 48), name, fill=SUB, font=font(15))
        x += cw[c] + PAD
    y = 44 + 28 + PAD
    for (name, ims), hh in zip(rows, rh):
        d.text((PAD, y + 4), name, fill=INK, font=font(15))
        x = lw + PAD
        for c, im in enumerate(ims):
            sheet.paste(im, (x, y))
            x += cw[c] + PAD
        y += hh + PAD
    sheet.save(os.path.join(OUT, out))
    print(out, sheet.size)


for theme in ('dark', 'light'):
    # 01 吹き出し（パネルを閉じているとき）：モック 06 の 8 つ
    states = ['operating', 'stop-hover', 'stop-press', 'stopped', 'go-hover', 'go-press', 'resumed', 'steer']
    names = ['作業中', '■ にホバー', '■ を押した瞬間', '止めた後', '［続ける］にホバー', '［続ける］を押した瞬間', '続けた直後', '作業中に頼みを足した']
    table(f'吹き出し（パネルを閉じているとき） {theme}', ['モック ToBe', 'Albireo 100%'],
          [(n, [mock(f'{theme}-cellsBub-{i}'), app(f'{theme}-orb-{s}', crop='orb')]) for i, (n, s) in enumerate(zip(names, states))],
          f'01-bubble-{theme}-vs-mockup.png')
    # 02 パネルの入力欄：モック 06 の 6 つ
    states = ['operating', 'stop-hover', 'typed', 'stopped', 'go-hover', 'stopped-typed']
    names = ['作業中', '■ にホバー', '作業中に打った（↑ にホバー）', '止めた後', '［続ける］にホバー', '止めた後に打った']
    table(f'パネルの入力欄 {theme}', ['モック ToBe', 'Albireo 100%'],
          [(n, [mock(f'{theme}-cellsComp-{i}'), app(f'{theme}-panel-{s}', crop='comp')]) for i, (n, s) in enumerate(zip(names, states))],
          f'02-composer-{theme}-vs-mockup.png')
    # 03 マウスを借りる知らせ：モック 03 と 06
    states = ['toast-count', 'toast-hover', 'toast-back', 'toast-again']
    names = ['借りる前に数えている', '■ にホバー（Esc）', '人がマウスを動かした', '手が止まって数え直す（モックは 03 の返した後）']
    mocks = [f'{theme}-cellsToast-0', f'{theme}-cellsToast-1', f'{theme}-cellsToast-2', f'{theme}-c3b2']
    table(f'マウスを借りる知らせ {theme}', ['モック ToBe', 'Albireo 100%'],
          [(n, [mock(m), app(f'{theme}-orb-{s}', crop='toast')]) for n, m, s in zip(names, mocks, states)],
          f'03-toast-{theme}-vs-mockup.png')
    # 04 パネル全体（モック 02 の ToBe の枠）
    rows = [('作業中', 'operating', 'operating'), ('頼みを足した', 'steer', 'steer'), ('止めた後', 'stopped', 'stopped'), ('続けた直後', 'thinking', 'resumed')]
    table(f'パネル {theme}', ['モック ToBe（02）', 'Albireo 100%'],
          [(n, [mock(f'{theme}-c2to-{m}'), app(f'{theme}-panel-{a}', crop='panel')]) for n, m, a in rows],
          f'04-panel-{theme}-vs-mockup.png')

# 05 表示倍率：同じ状態を 100・150・200% で（拡げずに等倍で並べ、字のにじみを見る）
for theme in ('dark', 'light'):
    for name, crop in (('orb-stopped', 'orb'), ('panel-typed', 'comp'), ('orb-toast-back', 'toast')):
        table(f'表示倍率 {theme} {name}（各倍率の実寸）', ['100%', '150%', '200%'],
              [(name, [app(f'{theme}-{name}', s, crop) for s in (100, 150, 200)])],
              f'05-scale-{theme}-{name}.png')
