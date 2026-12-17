# 作業中の画面の直し（承認済みモック agent-ui の 01〜05）の比べの絵：モックの ToBe（docs/shots/agent-ui/mockup）と
# 実装（docs/shots/agent-ui/app）を並べる。stop-compare.py と同じ組み方。
#   python tests/shots/agent-ui-compare.py  → docs/shots/agent-ui/compare/*.png
# モックの絵は tests/shots/agent-ui-mock-shots.py が撮った ToBe の枠。実装の絵は tests/shots/agent-ui-shots.mjs が撮ったもの。
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.join(os.path.dirname(__file__), '..', '..', 'docs', 'shots', 'agent-ui')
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
    'wide': (0, 140, 464, 680),      # パネルと、その左に出る添付の一覧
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


H = 420  # 比べの行の高さ（モックの枠と実装の切り出しを揃える）
for theme in ('dark', 'light'):
    rows = [
        ('01 札に title', '01-orb-title', '01-orb-title', 'toast'),
        ('01 長い title（… で切る）', '01-orb-long', '01-orb-long', 'toast'),
        ('02 借りる知らせ（数えない）', '02-orb-toast-now', '02-orb-toast-now', 'toast'),
        ('03 ログイン（吹き出し）', '03-orb-typed', '03-orb-typed', 'toast'),
        ('03 ログイン（パネル）', '03-panel-typed', '03-panel-typed', 'panel'),
        ('04 確認を渡す（吹き出し）', '04-orb-ask', '04-orb-ask', 'toast'),
        ('04 確認を渡す（パネル）', '04-panel-ask', '04-panel-ask', 'panel'),
        ('05 縮み絵（吹き出し）', '05-orb-sent', '05-orb-sent', 'toast'),
        ('05 縮み絵（パネル）', '05-panel-sent', '05-panel-sent', 'panel'),
    ]
    table(f'作業中の画面の直し {theme}', ['モック ToBe', 'Albireo 100%'],
          [(n, [mock(f'{theme}-{m}'), app(f'{theme}-{a}', crop=c)]) for n, m, a, c in rows],
          f'01-agent-ui-{theme}-vs-mockup.png', h=H)
    # ホバー・押した瞬間・止めた後（モックの枠は無いので実装だけを並べる）
    rows = [
        ('01 長い title にホバー（全文）', '01-orb-long-hover', 'toast'), ('01 止めた後', '01-orb-stopped', 'toast'),
        ('02 ■ にホバー', '02-orb-toast-hover', 'toast'), ('02 ■ を押した瞬間', '02-orb-toast-press', 'toast'),
        ('02 動かした（返した）', '02-orb-toast-back', 'toast'), ('02 借り直し', '02-orb-toast-again', 'toast'),
        ('03 ［保存］にホバー', '03-panel-save-hover', 'panel'), ('03 ［保存］を押した瞬間', '03-panel-save-press', 'panel'),
        ('03 入れ直し', '03-panel-failed', 'panel'), ('03 保存の後', '03-panel-after', 'panel'),
        ('04 ［終わった］にホバー', '04-orb-done-hover', 'toast'), ('04 ［終わった］を押した瞬間', '04-orb-done-press', 'toast'),
        ('04 ［終わった］の後', '04-panel-after', 'panel'),
        ('05 縮み絵にホバー', '05-panel-thumb-hover', 'panel'), ('05 縮み絵を押した瞬間', '05-panel-thumb-press', 'panel'),
        ('05 止めた後', '05-panel-stopped', 'panel'), ('05 3 枚以上（+N）', '05-panel-many', 'panel'),
        ('05 +N にホバー', '05-panel-more-hover', 'panel'), ('05 添付の一覧', '05-panel-list', 'wide'),
    ]
    for i in range(0, len(rows), 7):
        part = rows[i:i + 7]
        table(f'ホバー・押した瞬間・止めた後 {theme}（{i // 7 + 1}）', [f'Albireo {s}%' for s in (100, 150, 200)],
              [(n, [app(f'{theme}-{a}', s, c) for s in (100, 150, 200)]) for n, a, c in part],
              f'02-states-{theme}-{i // 7 + 1}.png', h=H)
