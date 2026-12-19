#!/usr/bin/env bash
# 鍵を 1Password から、子のプロセスの環境変数にだけ渡して走らせる（値は表示しない・ファイルに書かない）。
#   ALBIREO_BENCH_KEY_REF : Fireworks の鍵の op:// の参照（手元の設定。リポジトリには書かない）
#   OP                    : op.exe の場所（PATH に無いとき）
# 例：ALBIREO_BENCH_KEY_REF='op://<vault>/<item>/credential' bash bench/op.sh node bench/run.mjs --version 0.1.21
set -euo pipefail
: "${ALBIREO_BENCH_KEY_REF:?ALBIREO_BENCH_KEY_REF (op:// reference of the Fireworks key) is not set}"
OP="${OP:-op}"
export FIREWORKS_API_KEY="$ALBIREO_BENCH_KEY_REF"
# 開発の環境の NODE_OPTIONS が本体に混ざらないように外す（hook.cjs は run.mjs が付ける）
unset NODE_OPTIONS
exec "$OP" run -- "$@"
