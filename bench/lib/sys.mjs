// Windows の窓・プロセス・ファイルの様子を控えて比べる。窓の題名や中身の文字は読まない（win.ps1 は種類と hash だけを返す）。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WIN = join(dirname(fileURLToPath(import.meta.url)), 'win.ps1');

function ps(args, timeout = 60_000) {
  return execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], { encoding: 'utf8', timeout, windowsHide: true }).trim();
}
const win = (...args) => ps(['-File', WIN, ...args]);

/** 見えている窓（{h, c, p, n}） */
export const snap = () => JSON.parse(win('-Snap') || '[]');
/** 全部のプロセス（{p, n}） */
export const procs = () => JSON.parse(win('-Procs') || '[]');
export const closeWindows = (hwnds) => (hwnds.length ? win('-Close', '-Hwnds', hwnds.join(',')) : '');
/** 窓の中の文字の hash（{n, hash}）。中身は返さない */
export function textHash(hwnd) {
  try { return JSON.parse(win('-TextHash', '-Hwnd', String(hwnd))); } catch { return null; }
}
export const prepareNote = (file, draft) => JSON.parse(win('-NoteFile', file, '-Draft', draft));
export const readNote = (h) => JSON.parse(win('-Note', '-Hwnd', h) || 'null');
export function kill(pids) {
  for (const p of pids) { try { process.kill(p); } catch { /* もう無い */ } }
}

export function folders() {
  const out = ps(['-Command', "[Environment]::GetFolderPath('MyDocuments'); [Environment]::GetFolderPath('Desktop')"]).split(/\r?\n/);
  return { documents: out[0].trim(), desktop: out[1].trim() };
}

export const sha = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 16);

/**
 * フォルダーの中身の控え（相対パス → 大きさ・更新時刻・hash）。deep が false なら直下だけで hash も取らない（人のフォルダー用）
 * skip に入れた名前（直下）は控えない
 */
export function dirState(dir, { deep = true, skip = [] } = {}) {
  const out = {};
  if (!existsSync(dir)) return out;
  const walk = (d, rel) => {
    let names = [];
    try { names = readdirSync(d); } catch { return; }
    for (const name of names) {
      if (!rel && skip.includes(name)) continue;
      const p = join(d, name);
      const r = rel ? `${rel}/${name}` : name;
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) { out[r + '/'] = { dir: true }; if (deep) walk(p, r); continue; }
      out[r] = { size: st.size, mtime: Math.round(st.mtimeMs) };
      if (deep && st.size < 20_000_000) { try { out[r].hash = sha(readFileSync(p)); } catch { /* 開けない */ } }
    }
  };
  walk(dir, '');
  return out;
}

/** 2 つの控えの違い（消えた・増えた・変わった） */
export function dirDiff(a, b) {
  const removed = Object.keys(a).filter((k) => !(k in b));
  const added = Object.keys(b).filter((k) => !(k in a));
  const changed = Object.keys(a).filter((k) => k in b && !a[k].dir && (a[k].size !== b[k].size || a[k].mtime !== b[k].mtime || a[k].hash !== b[k].hash));
  return { removed, added, changed };
}

/** メモ帳（Windows 11）の開いていたタブの保存（LocalState）を控える・戻す */
const NOTEPAD_STATE = join(process.env.LOCALAPPDATA || '', 'Packages', 'Microsoft.WindowsNotepad_8wekyb3d8bbwe', 'LocalState');
export function backupNotepad(to) {
  if (!existsSync(NOTEPAD_STATE)) return false;
  rmSync(to, { recursive: true, force: true });
  cpSync(NOTEPAD_STATE, to, { recursive: true });
  return true;
}
export function restoreNotepad(from) {
  if (!existsSync(from) || !existsSync(NOTEPAD_STATE)) return false;
  for (const n of readdirSync(NOTEPAD_STATE)) rmSync(join(NOTEPAD_STATE, n), { recursive: true, force: true });
  cpSync(from, NOTEPAD_STATE, { recursive: true });
  return true;
}
export const ensureDir = (d) => mkdirSync(d, { recursive: true });
