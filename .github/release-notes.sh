#!/usr/bin/env bash
# GitHub Release の本文を標準出力に書く（release.yml の release と release-mac から呼ぶ）。
#   bash .github/release-notes.sh                         Mac の成果物がまだ無いとき（Mac は「組み立て中」と書く）
#   bash .github/release-notes.sh assets/signing-mac.txt  Mac の成果物を足したとき（署名・公証の状態を書く）
set -euo pipefail

signing_mac="${1:-}"
signed=""
if [ -z "$signing_mac" ]; then
  mac="組み立て中（できしだい、このリリースに足します）"
else
  signed="$(sed -n 's/^mac_signed=//p' "$signing_mac")"
  notarized="$(sed -n 's/^mac_notarized=//p' "$signing_mac")"
  if [ "$signed" = "true" ] && [ "$notarized" = "true" ]; then
    mac="署名あり・公証あり"
  elif [ "$signed" = "true" ]; then
    mac="署名あり・公証なし"
  else
    mac="署名なし（Apple の証明書が未設定。初回の起動で確認が出ることがあります）"
  fi
fi

echo "## 署名"
echo ""
echo "- Windows: 署名なし"
echo "- macOS: $mac"
echo ""
echo "## 更新"
echo ""
echo "- 新しい版は、起動中に裏で確かめてダウンロードします。パネルの見出し・トレイ・設定の［再起動して更新］を押すと、再起動して入れ替わります（AI が作業中なら終わってから自動で再起動します）。押さなくても、次に Albireo を終了したときに入ります。"
if [ "$signed" = "false" ]; then
  echo "- 署名のない Mac 版は自動で入れ替えられません。［ダウンロード］を押して GitHub のページから dmg を入れ直してください。"
fi
