; Albireo のインストーラーの足し分（手本は Pleiad の build/installer.nsh の customInstall。移行の処理は要らないので省いた）。
; ダイアログのフォントで枠の縦横比が変わるため、絵は高さに合わせて縦横比を保って拡縮する。
; 右上の絵はアンインストール時も同じ設定を引き継ぐ。左の絵は個別に指定する。
!define MUI_HEADERIMAGE_BITMAP_STRETCH AspectFitHeight
!define MUI_WELCOMEFINISHPAGE_BITMAP_STRETCH AspectFitHeight
!define MUI_UNWELCOMEFINISHPAGE_BITMAP_STRETCH AspectFitHeight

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
