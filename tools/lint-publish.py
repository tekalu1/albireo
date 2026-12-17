#!/usr/bin/env python3
"""公開前の検査（公開してはいけないものが入ったら止める）。

リポジトリの根で：npm run lint:publish  または  PYTHONUTF8=1 python -X utf8 tools/lint-publish.py [--root フォルダー]
コミットを見る：python -X utf8 tools/lint-publish.py --commits base..head（作者・コミッターの名前とメール、本文。CI の PR で流す）

止めるもの
  path    画面写しの置き場（docs/shots/・docs/verify/）と、docs/ の下の docs/images/ 以外の画像
  term    個人の名前・社名・別の製品の名前・作業のパスに使う語・アカウントの ID
  shape   鍵・トークンの形（fw_・sk-・ops_・ghp_・AIza・op:// の実の参照など）、個人のホームのパス、メール、測定用 PC の名前

語の一覧はリポジトリに置かない（一覧そのものが個人の情報になるため）。次の順に探す：
  1. --terms <ファイル>
  2. 環境変数 ALBIREO_PUBLISH_TERMS_FILE（ファイルのパス）
  3. 環境変数 ALBIREO_PUBLISH_TERMS（語を改行かカンマで並べたもの）
一覧は 1 行に 1 語。空行と # で始まる行は見ない。
  - 英数字の語: 小文字にしてから比べる。メールの @ より前・ドメイン・ . _ + - で区切った部分も見る
  - CJK の語: 漢字・ひらがな・かたまりの連続から、その文字数の窓を全部見る

一覧が無いとき
  - 手元（CI でない）: 名前の検査（term）だけを飛ばし、ほかの検査（path・shape）は続ける
  - CI（環境変数 CI か GITHUB_ACTIONS が true）: 落とす（secret から渡し忘れを止める）
  - CI では secret を環境変数 ALBIREO_PUBLISH_TERMS に渡す（例: ALBIREO_PUBLISH_TERMS: ${{ secrets.PUBLISH_DENY_TERMS }}）

当たったときは、ファイルと行と種類だけを出す（語そのものは出さない）。
src/pleiad/ は Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の公開されている写しなので見ない。
止める語に当たっても、直してはいけない（写しは Pleiad のまま保つ）。
"""
from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent

# 見ない場所（公開されている Pleiad の写しと、この検査そのもの）
ALLOW_PREFIXES = ("src/pleiad/",)
ALLOW_FILES = {"NOTICE", "tools/lint-publish.py"}

# 置き場の決まり
BANNED_PATH_PREFIXES = ("docs/shots/", "docs/verify/")
BANNED_PATH_PARTS = ("/docs/shots/", "/docs/verify/")
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".heic", ".avif"}
ALLOWED_IMAGE_PREFIX = "docs/images/"

TOKEN_RX = re.compile(r"[A-Za-z0-9][A-Za-z0-9._%+@-]*")
CJK_RX = re.compile(r"[぀-ヿ㐀-䶿一-鿿豈-﫿]+")

# 個人のホームのパスのうち、一般的な見本の名前は見逃す
USER_ALLOW = {
    "x", "a", "me", "user", "users", "tester", "test", "example", "sample", "shared", "public",
    "runner", "runneradmin", "default", "admin", "alice", "bob", "you", "yourname", "name",
}
EMAIL_DOMAIN_ALLOW = {"example.com", "example.org", "anthropic.com", "github.com", "users.noreply.github.com", "izs.me"}


def _rx(pattern: str, flags: int = 0) -> re.Pattern[str]:
    return re.compile(pattern, flags)


SECRET_RULES: list[tuple[str, re.Pattern[str]]] = [
    ("secret_fw", _rx(r"\bfw_[A-Za-z0-9_-]{16,}")),
    ("secret_sk", _rx(r"\bsk-(?:ant-|or-)?[A-Za-z0-9_-]{20,}")),
    ("secret_ops", _rx(r"\bops_[A-Za-z0-9_-]{16,}")),
    ("secret_gh", _rx(r"\bgh[opsur]_[A-Za-z0-9]{20,}")),
    ("secret_gh_pat", _rx(r"github_pat_[A-Za-z0-9_]{20,}")),
    ("secret_aiza", _rx(r"\bAIza[0-9A-Za-z_-]{35}")),
    ("secret_aws", _rx(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("secret_slack", _rx(r"\bxox[baprs]-[A-Za-z0-9-]{10,}")),
    ("secret_npm", _rx(r"\bnpm_[A-Za-z0-9]{36}\b")),
    ("secret_private_key", _rx(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("secret_jwt", _rx(r"\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}")),
    ("secret_op_ref", _rx(r"op://[a-z0-9]{20,}/")),
    ("secret_google_oauth", _rx(r"\bya29\.[0-9A-Za-z_-]{20,}")),
    ("secret_stripe", _rx(r"\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,}")),
]

WIN_USER_RX = _rx(r"(?i)(?:\b[A-Z]:|/c)[\\/]+Users[\\/]+([A-Za-z0-9._-]+)")
MAC_USER_RX = _rx(r"(?<![A-Za-z0-9_.-])/Users/([A-Za-z0-9._-]+)")
DEV_DRIVE_RX = _rx(r"(?i)(?<![A-Za-z0-9])D:[\\/]+dev[\\/]")
SCRATCH_RX = _rx(r"(?<![A-Za-z0-9])_scratch(?![A-Za-z0-9])")
PC_NAME_RX = _rx(r"(?<![.\w-])" + "M" + "SI" + r"(?![.\w])")
EMAIL_RX = _rx(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
IMAGE_TAIL = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".bmp", ".svg")


def is_cjk(s: str) -> bool:
    return CJK_RX.fullmatch(s) is not None


class Terms:
    """語の一覧（リポジトリの外から読む）。"""

    def __init__(self, words: set[str] | None = None, cjk: dict[int, set[str]] | None = None):
        self.words = words or set()
        self.cjk = cjk or {}

    @classmethod
    def parse(cls, text: str) -> "Terms":
        words: set[str] = set()
        cjk: dict[int, set[str]] = {}
        for raw in text.splitlines():
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            for part in line.split(","):
                term = part.strip()
                if not term or term.startswith("#"):
                    continue
                if is_cjk(term):
                    cjk.setdefault(len(term), set()).add(term)
                else:
                    words.add(term.lower())
        return cls(words, cjk)

    def __bool__(self) -> bool:
        return bool(self.words or self.cjk)


def in_ci() -> bool:
    return os.environ.get("GITHUB_ACTIONS", "").lower() == "true" or os.environ.get("CI", "").lower() == "true"


def load_terms(cli_file: str | None) -> tuple[Terms | None, str]:
    """(語の一覧, 説明)。一覧が無ければ (None, 理由)。"""
    if cli_file:
        p = Path(cli_file)
        if not p.exists():
            raise SystemExit("NG: --terms のファイルが見つからない")
        return Terms.parse(p.read_text(encoding="utf-8")), "--terms"
    env_file = os.environ.get("ALBIREO_PUBLISH_TERMS_FILE", "").strip()
    if env_file:
        p = Path(env_file)
        if not p.exists():
            raise SystemExit("NG: ALBIREO_PUBLISH_TERMS_FILE のファイルが見つからない")
        return Terms.parse(p.read_text(encoding="utf-8")), "ALBIREO_PUBLISH_TERMS_FILE"
    env_text = os.environ.get("ALBIREO_PUBLISH_TERMS", "")
    if env_text.strip():
        t = Terms.parse(env_text.replace(",", "\n"))
        if t:
            return t, "ALBIREO_PUBLISH_TERMS"
    return None, ""


def ascii_candidates(tok: str):
    t = tok.lower()
    yield t
    if "@" in t:
        local, _, domain = t.partition("@")
        yield local
        yield domain
        parts = re.split(r"[._+-]", local)
    else:
        parts = re.split(r"[._+-]", t)
    for part in parts:
        if part:
            yield part


def scan_text(text: str, terms: Terms | None) -> list[str]:
    """1 行の中の当たり。種類の名前だけ返す（語そのものは返さない）。"""
    found: list[str] = []
    if terms:
        for m in TOKEN_RX.finditer(text):
            for cand in set(ascii_candidates(m.group(0))):
                if cand in terms.words:
                    found.append("term")
        if terms.cjk:
            for m in CJK_RX.finditer(text):
                run = m.group(0)
                for length, hashes in terms.cjk.items():
                    for i in range(len(run) - length + 1):
                        if run[i:i + length] in hashes:
                            found.append("term")
    for name, rx in SECRET_RULES:
        if rx.search(text):
            found.append(name)
    for m in WIN_USER_RX.finditer(text):
        if m.group(1).lower() not in USER_ALLOW:
            found.append("path_win_user")
    for m in MAC_USER_RX.finditer(text):
        if m.group(1).lower() not in USER_ALLOW:
            found.append("path_mac_user")
    if DEV_DRIVE_RX.search(text):
        found.append("path_dev_drive")
    if SCRATCH_RX.search(text):
        found.append("path_scratch")
    if PC_NAME_RX.search(text):
        found.append("pc_name")
    for m in EMAIL_RX.finditer(text):
        addr = m.group(0).lower()
        if addr.endswith(IMAGE_TAIL):
            continue
        domain = addr.rpartition("@")[2]
        if domain not in EMAIL_DOMAIN_ALLOW:
            found.append("email")
    # 同じ行に同じ当たりがいくつも出ても 1 つにまとめる
    seen: list[str] = []
    for f in found:
        if f not in seen:
            seen.append(f)
    return seen


def scan_path(path: str, terms: Terms | None) -> list[str]:
    """ファイルの名前に語が入っていないか。"""
    if not terms:
        return []
    found = []
    for m in TOKEN_RX.finditer(path):
        for cand in set(ascii_candidates(m.group(0))):
            if cand in terms.words:
                found.append("term")
    return found


def list_files(root: Path) -> list[str]:
    git = root / ".git"
    if git.exists():
        r = subprocess.run(["git", "-C", str(root), "ls-files", "-z"], capture_output=True)
        if r.returncode == 0:
            return [p for p in r.stdout.decode("utf-8", "replace").split("\0") if p]
    skip = {".git", "node_modules", "out", "release", "dist", "temporary"}
    out: list[str] = []
    for p in sorted(root.rglob("*")):
        if p.is_file() and not (set(p.relative_to(root).parts) & skip):
            out.append(p.relative_to(root).as_posix())
    return out


def path_rule_hits(path: str) -> list[str]:
    hits = []
    slashed = "/" + path
    if path.startswith(BANNED_PATH_PREFIXES) or any(part in slashed for part in BANNED_PATH_PARTS):
        hits.append("path_shots_dir")
    ext = Path(path).suffix.lower()
    if path.startswith("docs/") and ext in IMAGE_EXTS and not path.startswith(ALLOWED_IMAGE_PREFIX):
        hits.append("path_image_outside_docs_images")
    return hits


def check(root: Path, terms: Terms | None, terms_source: str) -> int:
    files = list_files(root)
    bad = 0
    scanned = 0
    for rel in files:
        if rel in ALLOW_FILES or rel.startswith(ALLOW_PREFIXES):
            continue
        hits = [("", h) for h in path_rule_hits(rel)]
        hits += [("", h) for h in scan_path(rel, terms)]
        p = root / rel
        try:
            data = p.read_bytes()
        except OSError:
            data = b""
        if data and b"\0" not in data[:8192]:
            scanned += 1
            text = data.decode("utf-8", "replace")
            for no, line in enumerate(text.splitlines(), 1):
                for h in scan_text(line, terms):
                    hits.append((str(no), h))
        for no, h in hits:
            bad += 1
            print("%s:%s: %s" % (rel, no or "-", h))
    if terms:
        how = "語の一覧: %s" % terms_source
    else:
        how = "語の一覧が無いので名前の検査（term）は飛ばした"
    if bad:
        print("NG: %d 件（上のファイルと行を見て直す）" % bad)
        return 1
    print("OK: %d ファイルを見て、当たりなし（%s）" % (len(files), how))
    return 0


def check_commits(root: Path, rng: str, terms: Terms | None) -> int:
    """コミットの作者・コミッターの名前とメール、本文を見る（ファイルの中身は check が見る）。
    GitHub の画面で入れた印のコミットには GitHub のプロフィール名が入るので、PR の CI で PR のコミットを見る。"""
    fmt = "%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x1e"
    r = subprocess.run(["git", "-C", str(root), "log", "--format=" + fmt, rng], capture_output=True)
    if r.returncode != 0:
        print("NG: git log で %s を読めない（checkout の fetch-depth を見る）" % rng)
        return 1
    bad = 0
    commits = 0
    for rec in r.stdout.decode("utf-8", "replace").split("\x1e"):
        rec = rec.strip("\r\n")
        if not rec:
            continue
        sha, an, ae, cn, ce, body = rec.split("\0", 5)
        commits += 1
        fields = [("author", an), ("author_email", ae), ("committer", cn), ("committer_email", ce)]
        fields += [("message:%d" % no, line) for no, line in enumerate(body.splitlines(), 1)]
        for name, text in fields:
            for h in scan_text(text, terms):
                bad += 1
                print("commit %s: %s: %s" % (sha[:7], name, h))
    if bad:
        print("NG: コミットに %d 件（上のコミットと場所を見て、作者か本文を直す）" % bad)
        return 1
    print("OK: %d コミットを見て、当たりなし" % commits)
    return 0


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description="公開前の検査（語の一覧はリポジトリの外から読む）")
    ap.add_argument("--root", default=str(REPO), help="見るフォルダー（既定はこのリポジトリの根）")
    ap.add_argument("--terms", default=None, help="語の一覧のファイル（リポジトリの外に置く。既定は ALBIREO_PUBLISH_TERMS_FILE / ALBIREO_PUBLISH_TERMS）")
    ap.add_argument("--commits", default=None, metavar="RANGE", help="ファイルの代わりに、git の範囲（base..head）のコミットの作者・メール・本文を見る")
    args = ap.parse_args(argv)
    terms, source = load_terms(args.terms)
    if terms is None:
        if in_ci():
            print("NG: CI では語の一覧が要る（secret PUBLISH_DENY_TERMS を環境変数 ALBIREO_PUBLISH_TERMS に渡す）")
            return 1
        source = ""
    if args.commits:
        return check_commits(Path(args.root), args.commits, terms)
    return check(Path(args.root), terms, source)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
