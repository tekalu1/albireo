// Pleiad のブラウザーの接続先やモデルの鍵を補助プロセスへ渡さない。
export function helperEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|SYSTEMROOT|SYSTEMDRIVE|PROGRAMDATA|WINDIR|PROGRAMFILES|PROGRAMFILES\(X86\)|COMSPEC)$/i.test(key)));
}
