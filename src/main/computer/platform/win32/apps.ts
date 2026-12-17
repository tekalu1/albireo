import { execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { helperEnvironment } from '../../env';

// Windows のアプリを OS の一覧から探す。特定のアプリ名の一覧は持たず、
// スタートメニューのショートカットと、スタートメニューに出るアプリ（Get-StartApps）を名前で引く。

export type AppEntry =
  | { kind: 'shortcut'; name: string; path: string }
  | { kind: 'uwp'; name: string; appId: string };

/** 比較用にそろえる。全角・半角、大文字・小文字、空白、.exe、引用符の違いを無視する。 */
export function normalizeAppName(name: string) {
  return name.normalize('NFKC').toLowerCase()
    .replace(/\.exe$/i, '')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[「」『』"'“”‘’]/g, '');
}

/** スタートメニューのショートカットがある場所（利用者と全利用者）。 */
export function startMenuDirs(env: NodeJS.ProcessEnv = process.env) {
  const dirs: string[] = [];
  if (env.APPDATA) dirs.push(join(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
  if (env.ProgramData) dirs.push(join(env.ProgramData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
  return dirs;
}

/** スタートメニューの .lnk を集める。 */
export function scanShortcuts(dirs: string[] = startMenuDirs()): AppEntry[] {
  const out: AppEntry[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { walk(path, depth + 1); continue; }
      if (!/\.lnk$/i.test(entry.name)) continue;
      const name = entry.name.replace(/\.lnk$/i, '').trim();
      if (!name || /^(?:uninstall|アンインストール|readme|ヘルプ|help)/i.test(name)) continue;
      out.push({ kind: 'shortcut', name, path });
    }
  };
  for (const dir of dirs) walk(dir, 0);
  return out;
}

let cachedStartApps: Promise<AppEntry[]> | undefined;

/** スタートメニューに出るアプリの一覧（UWP / ストアアプリを含む）。PowerShell の Get-StartApps を使う。
 *  起動の待ち時間を止めないよう非同期で呼び、結果をキャッシュする。 */
export function listStartApps(): Promise<AppEntry[]> {
  if (cachedStartApps) return cachedStartApps;
  const promise = new Promise<AppEntry[]>(resolve => {
    const finish = (out: string | undefined) => {
      try {
        const parsed = JSON.parse((out ?? '').trim() || '[]') as unknown;
        const rows = (Array.isArray(parsed) ? parsed : [parsed]) as { Name?: unknown; AppID?: unknown }[];
        resolve(rows.flatMap(row => typeof row?.Name === 'string' && typeof row?.AppID === 'string' && row.Name && row.AppID
          ? [{ kind: 'uwp' as const, name: row.Name, appId: row.AppID }] : []));
      } catch {
        resolve([]);
      }
    };
    try {
      const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      execFile(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
        '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | ConvertTo-Json -Compress'], {
        encoding: 'utf8', timeout: 5000, windowsHide: true, env: helperEnvironment(),
      }, (error, out) => finish(error ? undefined : out));
    } catch {
      resolve([]);
    }
  });
  cachedStartApps = promise;
  // 失敗をキャッシュし続けず、次の依頼でもう一度試す。
  void promise.then(list => { if (!list.length) cachedStartApps = undefined; });
  return promise;
}

/** 名前が一番よく合う項目を選ぶ（完全一致 > 前方一致 > 部分一致、同じなら短い名前）。 */
export function matchApp(query: string, entries: AppEntry[]): AppEntry | undefined {
  const q = normalizeAppName(query);
  if (!q) return undefined;
  let best: { entry: AppEntry; score: number; length: number } | undefined;
  for (const entry of entries) {
    const name = normalizeAppName(entry.name);
    if (!name) continue;
    const score = name === q ? 3 : name.startsWith(q) ? 2 : name.includes(q) ? 1 : 0;
    if (!score) continue;
    if (!best || score > best.score || (score === best.score && name.length < best.length)) {
      best = { entry, score, length: name.length };
    }
  }
  return best?.entry;
}
