# MSI の Pleiad のルーティンへの指示（写し）

ルーティン「Albireo の版ごとのベンチマーク」（毎日 04:30、bot `albireo-bench`）に渡している指示。
鍵の参照（op://…）と op.exe の場所は、手元のルーティンにだけ書き、ここには書かない。

---

tekalu1/albireo の新しい Release を見つけたら、PC 操作のベンチマークを回して、結果の PR を main 向けに出す。

1. `C:\Users\<user>\work\albireo-release-bench`（main を取り込んだ worktree）で `git fetch origin` をして、次を走らせる：
   ```bash
   ALBIREO_BENCH_KEY_REF='<手元の参照>' OP='<op.exe>' node bench/auto.mjs --sandbox
   ```
   最後の 1 行の JSON の state を見る。
   - `no-new`：新しい版なし。「新しい版なし（<版>）」とだけ書いて終わる。
   - `postponed`：人が使っている（`user-active`）か、メモ帳・ペイント・電卓が開いている（`apps-open`）。「見送り（理由）」と書いて終わる。明日また見る。
   - `failed`：理由と、走らせた出力の最後の 30 行をスレッドに書いて終わる。直さない。
   - `committed`：次へ。
2. JSON の worktree で、remote-write-guard の skill を走らせ、秘密・個人情報・要らないファイルが無いかを確かめる。
   commit に入っているのは `bench/results/<版>.jsonl` と `docs/bench/releases.md` だけのはず。
3. `git push -u origin <branch>` → `gh pr create -R tekalu1/albireo --base main` で PR を出す。merge はしない。CI も待たない。
   PR の本文：版・AI ごとの成功の数・前の版と比べて成功が 2 回以上減った頼み・余計な変化が出た頼み・シェル入力が増えた頼み。
4. PR の URL と、3 の比べた結果をスレッドに書く。

決まり：
- 画面を使うのは 1 の間だけ（合計でおよそ 1 時間半）。途中で人が PC を触り始めたら、止めて「中断」と書く。
- 製品のプロンプトや道具を、点を上げるために変えない。ベンチマークの判定も、結果を見て緩めない。
- 人の Albireo の設定（%APPDATA%\Albireo）には触らない。鍵の値は表示・記録しない。
