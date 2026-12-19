# MSI の Pleiad のルーティンへの指示（写し）

ルーティン「Albireo の版ごとのベンチマーク」（毎日 04:30）に渡している指示。鍵の参照（op://…）は手元のルーティンにだけ書き、ここには書かない。

---

tekalu1/albireo の新しい Release を見つけたら、PC 操作のベンチマークを走らせて、結果の PR を main 向けに出す。

1. `gh release list -R tekalu1/albireo --exclude-drafts --exclude-pre-releases -L 5` で最新の版 <v> を見る。
   - `git fetch origin` の後、`origin/main` か `origin/bench/results-<v>` に `bench/results/<v>.jsonl` があれば、何もせずに「新しい版なし」と書いて終わる。
2. 人が使っていないかを見る。次のどれかなら、走らせずに「見送り（理由）」と書いて終わる（次の日にまた見る）。
   - 最後のキー・マウスの入力から 30 分たっていない（`powershell -File bench/lib/win.ps1 -Idle` が秒で返す）
   - メモ帳・ペイント・電卓が開いている
   - 画面を使うほかの会話（録画など）が走っている
3. 作業用の worktree（`~/work/albireo-bench-routine`）を `origin/main` から `bench/results-<v>` の枝で作る。
4. 走らせる（画面を使う。合計でおよそ 1 時間半）:
   ```bash
   cd bench && npm ci && cd ..
   node bench/prepare.mjs --version <v>
   node bench/selftest.mjs
   ALBIREO_BENCH_KEY_REF='<手元の参照>' OP='<op.exe>' bash bench/op.sh node bench/run.mjs --version <v> --reps 3
   node bench/summarize.mjs
   ```
5. 前の版と比べて、成功が 2 回以上減った頼み・余計な変化が出た頼み・シェル入力が増えた頼みを箇条書きにする。
6. remote-write-guard の skill で、秘密・個人情報・要らないファイルが無いかを確かめてから push し、
   `bench/results/<v>.jsonl` と `docs/bench/releases.md` だけの PR を main 向けに出す（名前 tekalu1・メールは noreply）。merge はしない。
7. PR の URL と、5 の箇条書きをスレッドに書く。
