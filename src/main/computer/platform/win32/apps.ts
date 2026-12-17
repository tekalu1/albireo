import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { helperEnvironment } from '../../env';

// Windows のアプリを名前から探す。特定のアプリ名の一覧に頼らず、日本語名・英語名・実行ファイル名の別名、
// スタートメニューのショートカット、UWP / ストアのアプリ（Get-StartApps）の順に当てる。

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

export interface KnownApp {
  id: string;
  /** 日本語名・英語名・実行ファイル名。どれで頼まれても同じアプリに当てる。 */
  names: string[];
  /** SystemRoot からの相対パス。 */
  exe?: string;
  args?: string;
  uri?: string;
  aumid?: string;
}

/** 既知のフォルダー・アプリ（固定の起動先）。 */
export const builtinAliases: Record<string, string[]> = {
  explorer: ['エクスプローラー', 'エクスプローラ', 'explorer', 'file explorer', 'ファイルエクスプローラー'],
  downloads: ['ダウンロード', 'ダウンロードフォルダー', 'ダウンロードフォルダ', 'downloads'],
  documents: ['ドキュメント', 'ドキュメントフォルダー', 'ドキュメントフォルダ', 'documents'],
  desktop: ['デスクトップ', 'desktop'],
  notepad: ['メモ帳', 'notepad', 'ノートパッド'],
  calculator: ['電卓', 'calculator', 'calc'],
  settings: ['設定', '設定アプリ', 'windowsの設定', 'windows settings', 'settings'],
  display: ['ディスプレイ設定', 'ディスプレイ', 'display settings', 'display'],
};

/** 固定の起動先ではないが、実行ファイルやストアアプリの ID が分かっているアプリ。 */
export const extraApps: KnownApp[] = [
  { id: 'paint', names: ['ペイント', 'paint', 'mspaint', 'msペイント', 'ペイントアプリ', 'ペイント3d', 'paint 3d'], exe: 'System32/mspaint.exe', aumid: 'Microsoft.Paint_8wekyb3d8bbwe!App' },
  { id: 'photos', names: ['フォト', 'photos', 'フォトアプリ', '写真'], aumid: 'Microsoft.Windows.Photos_8wekyb3d8bbwe!App' },
  { id: 'wordpad', names: ['ワードパッド', 'wordpad'], exe: 'System32/write.exe' },
  { id: 'cmd', names: ['コマンドプロンプト', 'cmd', 'command prompt'], exe: 'System32/cmd.exe' },
  { id: 'terminal', names: ['ターミナル', 'terminal', 'windows terminal', 'wt'], exe: 'System32/wt.exe' },
  { id: 'taskmgr', names: ['タスクマネージャー', 'task manager', 'taskmgr'], exe: 'System32/Taskmgr.exe' },
  { id: 'control', names: ['コントロールパネル', 'control panel', 'control'], exe: 'System32/control.exe' },
  { id: 'snippingtool', names: ['スニッピングツール', 'snipping tool', '切り取り'], exe: 'System32/SnippingTool.exe', aumid: 'Microsoft.ScreenSketch_8wekyb3d8bbwe!App' },
];

const aliasLookup = new Map<string, string>();
for (const [id, names] of Object.entries(builtinAliases)) {
  for (const name of names) aliasLookup.set(normalizeAppName(name), id);
}
for (const app of extraApps) {
  for (const name of app.names) aliasLookup.set(normalizeAppName(name), app.id);
}

/** 別名から既知のアプリ ID（destinations の id か extraApps の id）を引く。 */
export function aliasTarget(name: string): string | undefined {
  return aliasLookup.get(normalizeAppName(name));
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

/** スタートメニューに出るアプリの一覧（UWP / ストアアプリを含む）。PowerShell の Get-StartApps を使う。 */
export function listStartApps(): Promise<AppEntry[]> {
  if (cachedStartApps) return cachedStartApps;
  const promise = new Promise<AppEntry[]>(resolve => {
    try {
      const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const out = execFileSync(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
        '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | ConvertTo-Json -Compress'], {
        encoding: 'utf8', timeout: 5000, windowsHide: true, env: helperEnvironment(),
      });
      const parsed = JSON.parse(out.trim() || '[]') as unknown;
      const rows = (Array.isArray(parsed) ? parsed : [parsed]) as { Name?: unknown; AppID?: unknown }[];
      resolve(rows.flatMap(row => typeof row?.Name === 'string' && typeof row?.AppID === 'string' && row.Name && row.AppID
        ? [{ kind: 'uwp' as const, name: row.Name, appId: row.AppID }] : []));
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
