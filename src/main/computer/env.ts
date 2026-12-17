import { createHash } from 'node:crypto';
import { join } from 'node:path';

// Pleiad のブラウザーの接続先やモデルの鍵を補助プロセスへ渡さない。
// Mac・Linux で補助プロセスが動くのに要る変数（HOME・TMPDIR・USER・LANG・PATH など）も通す。
export function helperEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|HOME|TMPDIR|TEMP|TMP|USER|LOGNAME|LANG|LC_ALL|SHELL|TZ|__CF_USER_TEXT_ENCODING|XDG_CONFIG_HOME|XDG_CACHE_HOME|XDG_DATA_HOME|XDG_STATE_HOME|USERPROFILE|APPDATA|LOCALAPPDATA|SYSTEMROOT|SYSTEMDRIVE|PROGRAMDATA|WINDIR|PROGRAMFILES|PROGRAMFILES\(X86\)|COMSPEC)$/i.test(key)));
}

/** agent-browser の専用セッションの接続先。人の Chrome には接続しない。 */
export function sessionEnvironment(dir: string): NodeJS.ProcessEnv {
  return {
    ...helperEnvironment(),
    AGENT_BROWSER_SESSION: 'albireo-' + createHash('sha256').update(dir).digest('hex').slice(0,12),
    AGENT_BROWSER_SOCKET_DIR: join(dir,'socket'),
    AGENT_BROWSER_PROFILE: join(dir,'chrome'),
  };
}
