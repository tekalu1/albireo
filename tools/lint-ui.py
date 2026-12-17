"""見た目と動きの決まりを止める検査（モックの foundation/lint.py の写し。決まりは docs/ui-rules.md の 5・6）。
リポジトリの根で：npm run lint:ui  または  PYTHONUTF8=1 python tools/lint-ui.py [フォルダーかファイル ...]

引数を省くと src/renderer の全部（.ts・.tsx も JS として見る）。
見るのは .css・.js・.html の中の <style>・style="…"・<script>・SVG の色の属性。HTML の本文の文は見ない。

止めるもの（brief-common.md の 5・6）
  design  生の色（#hex・rgb()・hsl() など）・生の px は tokens*.css の外に書かない（@media の行の px はよい）
          点線（dashed・dotted）、片側だけの線（border-left など・片側の inset の影）
          色付きの淡い面（差し色を透明と混ぜた背景）、色の丸（差し色の小さな丸）、色の付いた焦点の輪
          面の色のトークンにベージュ系を置かない（tokens*.css の --c-*）
  motion  CSS の transition・animation・@keyframes、CSS の中の生の時間（ms・s）
          JS の setTimeout・setInterval の数を直に書く、duration・delay の数を直に書く（0 はよい）、JS の文字列の時間

その行だけ外すとき：その行に「design-ignore: 理由」か「motion-ignore: 理由」を書く。
"""
from __future__ import annotations

import colorsys
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
ROOT = REPO / "src" / "renderer"
SKIP_DIRS = {"dist", "_t", "research", "tools", "node_modules", "shots", ".git"}
# src/pleiad は Pleiad（OzEngineJP/pleiad）の画面の写し。中身を Pleiad のまま保つ決まり（src/pleiad/README.md）なので、
# この検査に合わせて書き換えない。Pleiad の色と動きは Pleiad の決まり（packages/design-tokens/tokens.css・tests/lint-design.mjs・lint-motion.mjs）で
# 検査済み。引数で渡されても見ない。Albireo につなぐ所（src/renderer/pleiad-adapter）はこの検査の対象のまま。
PLEIAD_COPY = REPO / "src" / "pleiad"
EXTS = {".css", ".js", ".html", ".htm", ".ts", ".tsx"}

ACCENT = r"--c-(?:human|ai|danger|ok|warn)(?:-hi)?"
SURFACE = re.compile(r"--c-(?:page|bg|panel|raised(?:-2)?|field(?:-hi)?|btn(?:-hi)?|app|desk-\d|glass|hover|press)$")

RE_HEX = re.compile(r"(?<![\w&$-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])")
RE_FUNC_COLOR = re.compile(r"\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.]")
RE_NAMED = re.compile(r"(?:^|[\s:,(])(?:white|black|red|green|blue|gray|grey|silver|beige|ivory|wheat|tan|linen|cornsilk|bisque|navy|teal|orange|yellow|purple|pink|brown)(?=\s*[;,)!]|\s*$)", re.I)
RE_PX = re.compile(r"(?<![\w.$-])-?\d*\.?\d+px\b")
RE_CSS_TIME = re.compile(r"(?<![\w.$-])\d*\.?\d+m?s\b")
RE_DASHED = re.compile(r"\b(?:dashed|dotted)\b")
RE_ONE_SIDE = re.compile(r"\bborder-(?:left|right|top|bottom|inline-start|inline-end|block-start|block-end)(?:-(?:width|style|color))?\s*:\s*(?!0\b|none\b)")
RE_INSET = re.compile(r"\binset\s+(\S+)\s+(\S+)")
RE_TRANSITION = re.compile(r"(?:^|[;{\s])(?:transition(?:-[a-z]+)?|animation(?:-[a-z]+)?)\s*:")
RE_KEYFRAMES = re.compile(r"@(?:-webkit-)?keyframes\b")
RE_TIMER = re.compile(r"\bset(?:Timeout|Interval)\((?:[^;]*?),\s*\d+(?:\.\d+)?\s*\)")
RE_DUR = re.compile(r"\b(?:duration|delay|repeatDelay)\s*:\s*(?!0(?![.\d]))\d*\.?\d+")
RE_JS_TIME = re.compile(r"[\"'`]\s*\d*\.?\d+m?s\s*[\"'`]")
RE_SVG_COLOR = re.compile(r"\b(?:fill|stroke|stop-color|color|flood-color|lighting-color)\s*=\s*([\"'])(#[0-9a-fA-F]{3,8}|rgba?\([^\"']*\))\1")


class Lint:
    def __init__(self) -> None:
        self.hits: list[tuple[Path, int, str, str]] = []

    def add(self, path: Path, line: int, kind: str, msg: str, raw: str) -> None:
        tag = "design-ignore:" if kind == "design" else "motion-ignore:"
        if tag in raw:
            return
        self.hits.append((path, line, kind, msg))


def strip_css_comments(text: str) -> str:
    # 行の数を保ったまま /* … */ を消す
    return re.sub(r"/\*.*?\*/", lambda m: re.sub(r"[^\n]", " ", m.group(0)), text, flags=re.S)


def strip_js_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", lambda m: re.sub(r"[^\n]", " ", m.group(0)), text, flags=re.S)
    # // の行の残り（URL の :// は消さない）
    return re.sub(r"(^|[^:\\\"'`])//[^\n]*", lambda m: m.group(1), text)


def css_blocks(text: str):
    """（選択子, 中身, 中身の始まりの行）を返す。入れ子（@media）の中も平らに見る"""
    for m in re.finditer(r"([^{}]*)\{([^{}]*)\}", text):
        start = text.count("\n", 0, m.start(2))
        yield m.group(1).strip(), m.group(2), start


def check_css(lint: Lint, path: Path, css: str, raw_lines: list[str], base: int, is_tokens: bool) -> None:
    clean = strip_css_comments(css)
    lines = clean.split("\n")
    in_media = False
    for i, ln in enumerate(lines):
        n = base + i
        raw = raw_lines[n] if n < len(raw_lines) else ln
        s = ln.strip()
        if not s:
            continue
        if s.startswith("@media") or s.startswith("@container") or s.startswith("@supports"):
            in_media = True
        if not is_tokens:
            if RE_HEX.search(ln) or RE_FUNC_COLOR.search(ln):
                lint.add(path, n + 1, "design", "生の色。tokens*.css の --c-* を使う", raw)
            elif RE_NAMED.search(ln) and ":" in ln:
                lint.add(path, n + 1, "design", "色の名前を直に書いている。--c-* を使う", raw)
            if RE_PX.search(ln) and not (s.startswith("@media") or s.startswith("@container")):
                lint.add(path, n + 1, "design", "生の px。--sp-*・--sz-*・--r-*・--fs-* を使う", raw)
            if RE_CSS_TIME.search(ln) and not s.startswith("@"):
                lint.add(path, n + 1, "motion", "生の時間。--dur-* か motion のばねを使う", raw)
        if RE_DASHED.search(ln):
            lint.add(path, n + 1, "design", "点線は使わない", raw)
        if RE_ONE_SIDE.search(ln):
            lint.add(path, n + 1, "design", "片側だけの線は使わない。面の明るさの差と隙間で分ける", raw)
        for m in RE_INSET.finditer(ln):
            a, b = m.group(1), m.group(2)
            if not (a == "0" and b == "0"):
                lint.add(path, n + 1, "design", "片側の inset の影（片側だけの線）は使わない", raw)
        if RE_TRANSITION.search(ln):
            lint.add(path, n + 1, "motion", "CSS の transition・animation は使わない。motion で動かす", raw)
        if RE_KEYFRAMES.search(ln):
            lint.add(path, n + 1, "motion", "@keyframes は使わない。motion で動かす", raw)

    # 規則のかたまりごとに見るもの
    for sel, body, start in css_blocks(clean):
        n = base + start
        raw = raw_lines[n] if n < len(raw_lines) else ""
        decl = {}
        for d in body.split(";"):
            if ":" in d:
                k, v = d.split(":", 1)
                decl[k.strip().lower()] = v.strip()
        bg = decl.get("background", "") + " " + decl.get("background-color", "")
        # 色付きの淡い面：差し色を透明や低い割合と混ぜた背景
        if re.search(ACCENT, bg) and re.search(r"color-mix\(", bg):
            if re.search(r"transparent", bg) or re.search(rf"var\({ACCENT}\)\s+(?:[0-4]?\d(?:\.\d+)?)%", bg):
                lint.add(path, n + 1, "design", f"色付きの淡い面（{sel}）。面は灰の段で分ける", raw + body)
        # 色の丸：差し色の小さな丸
        small = r"var\(--(?:sp-[0-3]|sz-(?:dot|meter-bar|sz-hair))\)"
        if re.search(rf"var\({ACCENT}\)", bg) and re.search(r"50%|--r-pill", decl.get("border-radius", "")) \
                and re.search(small, decl.get("width", "")) and re.search(small, decl.get("height", "")):
            lint.add(path, n + 1, "design", f"色の丸（{sel}）。状態はアイコンで見せる", raw + body)
        # 色の付いた焦点の輪
        sh = decl.get("box-shadow", "") + " " + decl.get("outline", "") + " " + decl.get("outline-color", "")
        if (":focus" in sel or "--f)" in sh) and re.search(rf"var\({ACCENT}\)", sh) and "--f)" in sh:
            lint.add(path, n + 1, "design", f"焦点の輪に差し色（{sel}）。--c-focus の灰を使う", raw + body)
        if ":focus" in sel and re.search(rf"var\({ACCENT}\)", decl.get("outline", "") + decl.get("outline-color", "")):
            lint.add(path, n + 1, "design", f"焦点の輪に差し色（{sel}）。--c-focus の灰を使う", raw + body)

    # tokens*.css：面の色にベージュ系を置かない
    if is_tokens:
        for i, ln in enumerate(lines):
            for m in re.finditer(r"(--c-[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\b", ln):
                name, hx = m.group(1), m.group(2)
                if not SURFACE.search(name):
                    continue
                r, g, b = (int(hx[j:j + 2], 16) / 255 for j in (1, 3, 5))
                h, s, v = colorsys.rgb_to_hsv(r, g, b)
                if 25 / 360 <= h <= 65 / 360 and .04 <= s <= .4 and v >= .7:
                    n = base + i
                    lint.add(path, n + 1, "design", f"面の色 {name} がベージュ系。灰にする", raw_lines[n] if n < len(raw_lines) else ln)


def check_js(lint: Lint, path: Path, js: str, raw_lines: list[str], base: int) -> None:
    clean = strip_js_comments(js)
    for i, ln in enumerate(clean.split("\n")):
        n = base + i
        raw = raw_lines[n] if n < len(raw_lines) else ln
        if not ln.strip():
            continue
        strs = " ".join(re.findall(r"\"[^\"\n]*\"|'[^'\n]*'|`[^`\n]*`", ln))
        if RE_HEX.search(strs) or RE_FUNC_COLOR.search(strs):
            lint.add(path, n + 1, "design", "JS の中の生の色。トークンを読む（ui.num や getComputedStyle）", raw)
        if RE_PX.search(strs):
            lint.add(path, n + 1, "design", "JS の中の生の px。トークンを読む", raw)
        if RE_DASHED.search(strs):
            lint.add(path, n + 1, "design", "点線は使わない", raw)
        if re.search(r"\btransition\s*[=:]|\.style\.transition\b|@keyframes", ln):
            lint.add(path, n + 1, "motion", "CSS の transition・@keyframes は使わない。motion で動かす", raw)
        if RE_TIMER.search(ln):
            lint.add(path, n + 1, "motion", "setTimeout・setInterval の数を直に書いている。ui.sec(\"--dur-…\") から作る", raw)
        if RE_DUR.search(ln):
            lint.add(path, n + 1, "motion", "duration・delay の数を直に書いている。ばね（ui.move）か --dur-* を使う", raw)
        if RE_JS_TIME.search(ln):
            lint.add(path, n + 1, "motion", "JS の文字列の時間。--dur-* を使う", raw)


def check_file(lint: Lint, path: Path) -> None:
    text = path.read_text(encoding="utf-8")
    raw_lines = text.split("\n")
    ext = path.suffix.lower()
    is_tokens = path.name.startswith("tokens") and ext == ".css"
    if ext == ".css":
        check_css(lint, path, text, raw_lines, 0, is_tokens)
        return
    if ext in (".js", ".ts", ".tsx"):
        check_js(lint, path, text, raw_lines, 0)
        return
    # HTML：<style>・<script>・style="…"・SVG の色の属性
    for m in re.finditer(r"<style\b[^>]*>(.*?)</style>", text, flags=re.S | re.I):
        check_css(lint, path, m.group(1), raw_lines, text.count("\n", 0, m.start(1)), False)
    for m in re.finditer(r"<script\b([^>]*)>(.*?)</script>", text, flags=re.S | re.I):
        if re.search(r"\bsrc\s*=", m.group(1)) or re.search(r"type\s*=\s*[\"'](?:x-shader|text/x-)", m.group(1)):
            continue
        check_js(lint, path, m.group(2), raw_lines, text.count("\n", 0, m.start(2)))
    # <script> の外だけを見る（テンプレートの文字列の中は JS として見た）
    outside = re.sub(r"<(script|style)\b.*?</\1>", lambda m: re.sub(r"[^\n]", " ", m.group(0)), text, flags=re.S | re.I)
    for m in re.finditer(r"\sstyle\s*=\s*\"([^\"]*)\"", outside):
        n = outside.count("\n", 0, m.start(1))
        raw = raw_lines[n]
        css = m.group(1)
        if RE_HEX.search(css) or RE_FUNC_COLOR.search(css):
            lint.add(path, n + 1, "design", "style=\"\" の生の色", raw)
        if RE_PX.search(css):
            lint.add(path, n + 1, "design", "style=\"\" の生の px", raw)
        if RE_DASHED.search(css) or RE_ONE_SIDE.search(css):
            lint.add(path, n + 1, "design", "style=\"\" の点線・片側の線", raw)
        if RE_TRANSITION.search(" " + css) or RE_CSS_TIME.search(css):
            lint.add(path, n + 1, "motion", "style=\"\" の transition・時間", raw)
    for m in RE_SVG_COLOR.finditer(outside):
        n = outside.count("\n", 0, m.start())
        lint.add(path, n + 1, "design", "SVG の生の色。currentColor か class でトークンの色を付ける", raw_lines[n])


def collect(args: list[str]) -> list[Path]:
    targets = [REPO / a if not Path(a).is_absolute() else Path(a) for a in args] or [ROOT]
    files: list[Path] = []
    for t in targets:
        if t.is_file():
            if not t.resolve().is_relative_to(PLEIAD_COPY):
                files.append(t)
            continue
        for p in sorted(t.rglob("*")):
            if p.suffix.lower() not in EXTS or not p.is_file():
                continue
            if any(part in SKIP_DIRS for part in p.relative_to(REPO).parts[:-1]):
                continue
            if p.is_relative_to(PLEIAD_COPY):
                continue
            files.append(p)
    return files


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    lint = Lint()
    files = collect(sys.argv[1:])
    for f in files:
        check_file(lint, f)
    for path, line, kind, msg in lint.hits:
        print(f"{path.relative_to(REPO).as_posix()}:{line}  [{kind}] {msg}")
    d = sum(1 for h in lint.hits if h[2] == "design")
    m = sum(1 for h in lint.hits if h[2] == "motion")
    print(f"--- {len(files)} ファイル・違反 {len(lint.hits)}（design {d}・motion {m}）")
    return 1 if lint.hits else 0


if __name__ == "__main__":
    sys.exit(main())
