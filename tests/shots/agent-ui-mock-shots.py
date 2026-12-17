# 作業中の画面の直し（承認済みモック agent-ui）の比べの絵に使う、モックの ToBe の枠の写し。
#   モックを http で出しておき（例：モックのフォルダーで python -m http.server 8765 --bind 127.0.0.1）、
#   python tests/shots/agent-ui-mock-shots.py [モックの URL の頭]  → docs/shots/agent-ui/mockup/<テーマ>-<名前>.png
# ページを agent-browser で開き（?state=…&shot=1&theme=…）、ToBe の枠（[data-desk]）を画面に入れて撮り、枠の四角で切り出す。
# モックはリポジトリに入れない（置き場は人の手元）。撮った絵も docs/shots（git の外）に置く。
import json
import shutil
import os
import subprocess
import sys
import time
from PIL import Image

BASE = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765/agent-ui').rstrip('/')
ROOT = os.path.join(os.path.dirname(__file__), '..', '..', 'docs', 'shots', 'agent-ui')
OUT = os.path.join(ROOT, 'mockup')
TMP = os.path.join(ROOT, 'mockup', '_page.png')
os.makedirs(OUT, exist_ok=True)

# (名前, ページ, 状態, 枠)
PLAN = [
    ('01-orb-title', '01-activity', 'read', 'c1to'),
    ('01-orb-long', '01-activity', 'long', 'c1to'),
    ('02-orb-toast-now', '02-borrow', 'borrow', 'c1to'),
    ('03-orb-typed', '03-login', 'typed', 'c3a'),
    ('03-panel-typed', '03-login', 'typed', 'c3ap'),
    ('04-orb-ask', '04-captcha', 'ask', 'c1to'),
    ('04-panel-ask', '04-captcha', 'ask', 'c4to'),
    ('05-orb-sent', '05-annotation', 'thinking', 'c1to'),
    ('05-panel-sent', '05-annotation', 'operating', 'c2to'),
]


# Windows の agent-browser は .cmd のことがあるので、場所を探して直に呼ぶ（シェルを通すと URL の & が切れる）
AB = shutil.which('agent-browser')


def ab(*args):
    # agent-browser のデーモンは出力を握ったまま残ることがあるので、出力はファイルに受ける
    with open(os.path.join(OUT, '_ab.txt'), 'w', encoding='utf-8') as f:
        subprocess.run([AB, *args], stdout=f, stderr=subprocess.STDOUT, timeout=60)
    with open(os.path.join(OUT, '_ab.txt'), encoding='utf-8', errors='replace') as f:
        return f.read()


ab('set', 'viewport', '1400', '1000')
for theme in ('dark', 'light'):
    for name, page, state, desk in PLAN:
        ab('open', f'{BASE}/{page}/index.html?state={state}&shot=1&theme={theme}')
        time.sleep(3)
        js = ("(() => { const d = document.querySelector('[data-desk=\"%s\"]'); d.scrollIntoView({ block: 'center' });"
              " const r = d.getBoundingClientRect(); return JSON.stringify({ x: r.left, y: r.top, w: r.width, h: r.height, iw: innerWidth }); })()" % desk)
        ab('eval', js)
        time.sleep(1.2)
        out = ab('eval', js)
        line = next((l for l in out.splitlines() if '{' in l), '')
        rect = json.loads(json.loads(line) if line.startswith('"') else line)
        ab('screenshot', TMP)
        im = Image.open(TMP).convert('RGB')
        k = im.width / rect['iw']
        box = tuple(round(v * k) for v in (rect['x'], rect['y'], rect['x'] + rect['w'], rect['y'] + rect['h']))
        im.crop(box).save(os.path.join(OUT, f'{theme}-{name}.png'))
        print(theme, name, box)
os.remove(TMP)
os.remove(os.path.join(OUT, '_ab.txt'))
