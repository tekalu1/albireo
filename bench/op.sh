#!/usr/bin/env bash
# 鍵を子のプロセスの環境変数にだけ渡して走らせる（値は表示しない・ファイルに書かない）。
# 鍵の取り方（上から順に）：
#   1. FIREWORKS_API_KEY がもう環境にある（Pleiad の秘密情報からシェルに渡された）→ そのまま使う
#   2. ALBIREO_BENCH_KEY_REF、無ければ ~/albireo-bench-work/key-ref（1 行の op:// の参照）を
#      1Password の op run で解く（OP_SERVICE_ACCOUNT_TOKEN か、デスクトップのアプリとの連携が要る）
#   OP : op.exe の場所（PATH に無いとき。無ければ winget の既定の場所を探す）
# 例：bash bench/op.sh node bench/run.mjs --version 0.1.21
set -euo pipefail
# 開発の環境の NODE_OPTIONS が本体に混ざらないように外す（hook.cjs は run.mjs が付ける）
unset NODE_OPTIONS
if [ -n "${FIREWORKS_API_KEY:-}" ]; then
  exec "$@"
fi
REF_FILE="$HOME/albireo-bench-work/key-ref"
if [ -z "${ALBIREO_BENCH_KEY_REF:-}" ] && [ -f "$REF_FILE" ]; then
  ALBIREO_BENCH_KEY_REF="$(tr -d '\r\n' < "$REF_FILE")"
fi
: "${ALBIREO_BENCH_KEY_REF:?no key: set FIREWORKS_API_KEY, ALBIREO_BENCH_KEY_REF or ~/albireo-bench-work/key-ref}"
if [ -z "${OP:-}" ]; then
  if command -v op >/dev/null 2>&1; then OP=op
  else OP="$(ls -d "${LOCALAPPDATA:-$HOME/AppData/Local}"/Microsoft/WinGet/Packages/AgileBits.1Password.CLI_*/op.exe 2>/dev/null | head -1)"
  fi
fi
: "${OP:?op (1Password CLI) not found}"
export FIREWORKS_API_KEY="$ALBIREO_BENCH_KEY_REF"
exec "$OP" run -- "$@"
