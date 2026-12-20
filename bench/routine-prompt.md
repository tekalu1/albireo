# 委譲の子への依頼文（測定用の PC で動く）

ルーティン（依頼元の PC の Pleiad）が、新しい版を見に行くたびに測定用の PC に子を立て、次の「---」から下をそのまま渡す。
鍵の値はここにも依頼文にも書かない（Pleiad の秘密情報か、測定用の PC の手元の 1Password の参照から渡る）。

---

tekalu1/albireo に新しい Release が出ていたら、その版で「AI が PC をどれだけうまく操作できるか」のベンチマークを回して、結果の PR を main 向けに出してください。
新しい版が無い・今は回せないときは、そう報告するだけで終わりです。報告は日本語で。

## 作業の場所（測定用の PC）

- 起点の checkout：`%USERPROFILE%\work\albireo-release-bench`（ここの `bench/auto.mjs` を走らせる。毎回 1-1 で origin/main にそろえる。手でファイルを書き換えたり、枝で作業したりしない）
- 結果を作る worktree：`%USERPROFILE%\work\albireo-bench-auto`（auto.mjs が毎回作り直す。枝は `bench/results-<版>`）
- 作業の置き場（リポジトリの外）：`%USERPROFILE%\albireo-bench-work`（ダウンロードした版・走らせた記録）
- 鍵：シェルの環境変数 `FIREWORKS_API_KEY` があればそれ、無ければ `OP_SERVICE_ACCOUNT_TOKEN` と `albireo-bench-work\key-ref`（1Password の参照）を `bench/op.sh` が使う。値は表示しない・ファイルに書かない。

## 1. 走らせる

bash で、2 つに分けて流す。

1-1. 起点の checkout を origin/main にそろえる（auto.mjs・`bench/lib/check-results.mjs`・`bench/lib/win.ps1` は checkout の側のものが動く。古いままだと、新しい項目で結果の形の確かめが落ちる）：

```bash
cd ~/work/albireo-release-bench
git status --porcelain
```

- 何か出たら（手元の変更・まだ commit していないファイル）、消さずにここで止めて、「失敗（checkout-dirty）」と、出た行を報告して終わり。
- 何も出なければ、続けて：

```bash
git fetch -q origin && git checkout -q --detach origin/main && git log --oneline -1
```

- 失敗したら、ここで止めて「失敗（checkout）」と、出たエラーを報告して終わり。

1-2. 測る：

```bash
cd ~/work/albireo-release-bench
node bench/auto.mjs --sandbox > ~/albireo-bench-work/auto.log 2>&1
tail -n 1 ~/albireo-bench-work/auto.log
```

- 回すときは 1〜3 時間かかる。シェルのツールで裏のジョブとして走らせ、終わるまで待つ（出力はパイプに通さず、ファイルに書く）。
- 最後の 1 行は JSON：`{"state": ..., "version": ..., "why": ..., "worktree": ..., "branch": ...}`

## 2. state ごとにすること

- `no-new`：その版はもう測ってある。念のため `gh pr list -R tekalu1/albireo --head bench/results-<版> --state all` を見る。
  - 枝があるのに PR が無ければ（前の回で PR だけ失敗した）、下の 3 の PR を出す。
  - それ以外は「新しい版なし（<版>）」と報告して終わり。
- `postponed`：人が PC を使っている（`user-active`：最後のキー・マウスから 30 分たっていない）か、メモ帳・ペイント・電卓が開いている（`apps-open`）。
  - 「見送り（<版>・<理由>）」と報告して終わり。次の回にまた見る。待ったり、アプリを閉じたりしない。
- `failed`：「失敗（<版>・<why>）」と、`auto.log` の最後の 40 行を報告して終わり。
  - 直さない。もう一度走らせない。鍵・パス・ユーザー名が出ていたら、その部分は伏せて写す。
- `committed`：3 へ。
- `partial`（why `sandbox-failed`）：画面で直接の分は測って commit してあり、Windows Sandbox の分だけが欠けた（結果のファイルには欠けの印の行、releases.md には「欠け（sandbox-failed）」が入っている）。
  - committed と同じく 3 へ。PR の本文と報告に「Windows Sandbox の分は欠け（sandbox-failed）」と書き、`auto.log` の Sandbox の段の行（`starting Windows Sandbox` から後）を添える。
  - Sandbox を直さない。Sandbox だけを走らせ直さない。

## 3. push と PR（committed・partial のとき）

1. JSON の `worktree` で `git show --stat HEAD` を見る。変わっているのが `bench/results/<版>.jsonl` と `docs/bench/releases.md` の 2 つだけかを確かめる。ほかがあれば push せず、「失敗（<版>・unexpected-files）」と報告。
   続けて、worktree の根で `python -X utf8 tools/lint-publish.py` と `python -X utf8 tools/lint-publish.py --commits origin/main..HEAD` を流し、どちらも OK かを確かめる（公開前の検査。CI でも同じものが走る）。引っかかれば push せず、「失敗（<版>・lint-publish）」と、当たったファイル・行・種類を報告。
2. `git push -u origin bench/results-<版>`
3. `gh pr create -R tekalu1/albireo --base main --head bench/results-<版> --title "bench: <版> の PC 操作のベンチマークの結果"`
   - 本文は `docs/bench/releases.md` の <版> の表をもとに、短く：
     - AI ごとの成功の数
     - 前の版と比べて成功が 2 回以上減った頼み
     - 余計な変化（「頼んでいない変化なし」が ✗）が出た頼み
     - シェルでのマウス・キーの入力が増えた頼み
   - 前の版の結果が無ければ「比べる版なし」と書く。
4. merge はしない。CI も待たない。

## 報告（最後の返事）

1 行目に結果を書く：`新しい版なし` / `見送り` / `失敗` / `PR を出した` / `PR を出した（Sandbox は欠け）`（と版）。
続けて、PR の URL と、3-3 で比べた結果を書く。

## 決まり

- 画面を使うのは 1 の間だけ。auto.mjs が人の不在を確かめてから使う。自分で画面を操作しない。
- 製品のプロンプトや道具を、点を上げるために変えない。ベンチマークの判定も、結果を見て緩めない。コードを直したくなったら、直さずに報告に書く。
- 人の Albireo の設定（`%APPDATA%\Albireo`）には触らない。
- 結果のファイルには数と決まった記号だけを入れる（auto.mjs が確かめる）。画面写し・個人のパス・ユーザー名・鍵を入れない。
- main に直接 push しない。PR を出したら終わり。
