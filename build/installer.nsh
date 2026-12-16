; Albireo のインストーラーの足し分（手本は Pleiad の build/installer.nsh の customInstall。移行の処理は要らないので省いた）。
; ショートカットに AUMID を付ける。付けないと、タスクバーと通知が Albireo として解決されない
!macro customInstall
  ${if} ${FileExists} "$newStartMenuLink"
    WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
  ${endIf}
  ${if} ${FileExists} "$newDesktopLink"
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
  ${endIf}
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
!macroend
