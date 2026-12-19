// system prompt に足す、Albireo の道具の案内の文（electron に触れない純粋な部分。index.ts の computerGuide が並べる）。

/**
 * PowerShell の使い方。既定のシェル（Git Bash）から powershell.exe を直接呼ぶと、日本語の Windows では出力が cp932 で返り、
 * UIA の名前もエラーの文面も化ける。シェルの道具の shell: "powershell" は出力を UTF-8 にそろえて走らせる（Pleiad の core/host-shell.mjs）
 */
export function powershellGuide(lc: string): string {
  return lc === 'en'
    ? 'To run PowerShell (UIA scripts, Windows APIs), set shell: "powershell" and pass the script directly as command, including multiple lines. Bash can expand $_ in powershell -Command. Do not call powershell.exe from the default bash: its output is not UTF-8 and non-ASCII text (window names, error messages) comes back garbled.'
    : 'PowerShell（UIA のスクリプトや Windows の API）は、シェルの道具に shell: "powershell" を指定し、複数行でも command にそのまま渡す。Bash 内で powershell -Command を使うと $_ が展開される。既定の bash から powershell.exe を直接呼ばない（出力が UTF-8 にならず、窓の名前やエラーの日本語が文字化けする）。';
}
