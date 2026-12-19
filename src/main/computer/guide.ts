// system prompt に足す、Albireo の道具の案内の文（electron に触れない純粋な部分。index.ts の computerGuide が並べる）。

/**
 * PowerShell の使い方。既定のシェル（Git Bash）から powershell.exe を直接呼ぶと、日本語の Windows では出力が cp932 で返り、
 * UIA の名前もエラーの文面も化ける。シェルの道具の shell: "powershell" は出力を UTF-8 にそろえて走らせる（Pleiad の core/host-shell.mjs）
 */
export function powershellGuide(lc: string): string {
  return lc === 'en'
    ? 'To run PowerShell (UIA scripts, Windows APIs), use the shell tool with shell: "powershell" and put the script in a .ps1 file (Write tool) or pass it as the command. Do not call powershell.exe from the default bash: its output is not UTF-8 and non-ASCII text (window names, error messages) comes back garbled.'
    : 'PowerShell（UIA のスクリプトや Windows の API）は、シェルの道具に shell: "powershell" を指定して走らせる。既定の bash から powershell.exe を直接呼ばない（出力が UTF-8 にならず、窓の名前やエラーの日本語が文字化けする）。長いスクリプトは .ps1 に書き（ASCII だけにする）、そのファイルを shell: "powershell" で実行する。';
}
