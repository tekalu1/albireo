import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import type { WindowTarget } from '../types';
import { mac } from './index';

// macOS で名前・パス・URL・コマンドを OS の手段（open -a / open / シェル）で開き、窓を確認する。
// アプリ名の固定一覧は持たない。

export interface MacLaunchApi {
  open(args: string[], signal: AbortSignal): Promise<void>;
  run(command: string, signal: AbortSignal): Promise<void>;
  windows(): WindowTarget[];
  exists?(path: string): boolean;
  waitMs?: number;
  pollMs?: number;
}

export type MacLaunchPlan = { kind: 'open'; args: string[] } | { kind: 'command'; command: string };

const uriScheme = /^(?:https?|file|mailto|ftp|ssh|tel|x-apple\.systempreferences|ms-settings):/i;
const shellBuiltin = /^(?:open|osascript|defaults|launchctl|killall|pkill|screencapture|caffeinate|softwareupdate|say|mdfind)\b|[|&;<>$`\n]/i;

export function expandHome(value: string) {
  return value.replace(/^~(?=\/|$)/, homedir());
}

/** 入力を open に渡す引数か、シェルで実行するコマンドかに分ける。 */
export function planMacLaunch(target: string, exists: (path: string) => boolean = existsSync): MacLaunchPlan {
  const text = target.trim();
  const path = expandHome(text);
  if (exists(path)) return { kind: 'open', args: [path] };
  if (uriScheme.test(text)) return { kind: 'open', args: [text] };
  if (/\.app\/?$/i.test(path) && /^(?:\/|~|\.)/.test(text)) return { kind: 'open', args: [path] };
  if (shellBuiltin.test(text)) return { kind: 'command', command: text };
  if (/^(?:\/|\.{1,2}\/|~\/)/.test(text)) {
    // パスの後ろに引数が続くならコマンドとして実行する（/usr/bin/say hello など）。
    const first = text.startsWith('"') ? text.slice(1).split('"')[0] : text.split(/\s+/)[0];
    if (!/\s/.test(text) || (first && exists(expandHome(first)))) return { kind: 'open', args: [path] };
    return { kind: 'command', command: text };
  }
  return { kind: 'open', args: ['-a', text] };
}

function spawnRun(file: string, args: string[], signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason ?? new Error('AbortError')); return; }
    const child = spawn(file, args, { stdio: 'ignore', windowsHide: true });
    const stop = () => { if (!child.killed) child.kill(); };
    signal.addEventListener('abort', stop, { once: true });
    child.on('error', error => { signal.removeEventListener('abort', stop); reject(error); });
    child.on('close', code => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) reject(signal.reason ?? new Error('AbortError'));
      else if (code === 0) resolve();
      else reject(new Error(`exit ${code}`));
    });
  });
}

function defaultApi(): MacLaunchApi {
  return {
    open: (args, signal) => spawnRun('/usr/bin/open', args, signal),
    run: (command, signal) => spawnRun('/bin/sh', ['-lc', command], signal),
    windows: () => mac.windows(),
  };
}

function matchesName(win: WindowTarget, name: string) {
  const q = name.trim().toLowerCase();
  if (!q) return false;
  return (win.app ?? '').toLowerCase().includes(q) || win.title.toLowerCase().includes(q);
}

/** アプリ名・パス・URL・コマンドを開き、新しい窓（または同じアプリの既存の窓）を確認して返す。 */
export async function launchMac(target: string, signal: AbortSignal, options: Partial<MacLaunchApi> = {}): Promise<WindowTarget> {
  const api = { ...defaultApi(), ...options };
  const exists = api.exists ?? existsSync;
  const waitMs = options.waitMs ?? 8000;
  const pollMs = options.pollMs ?? 100;
  const plan = planMacLaunch(target, exists);
  const before = api.windows();
  const seen = new Set(before.map(w => w.hwnd));
  const fail = (error?: unknown) => {
    const existing = before.find(w => plan.kind === 'open' && plan.args[0] === '-a' && matchesName(w, plan.args[1]));
    if (existing) return existing;
    if (error instanceof Error && error.name === 'AbortError') throw error;
    if (signal.aborted) throw signal.reason ?? new Error('AbortError');
    throw new Error('computer.openUnverified');
  };
  try {
    if (plan.kind === 'command') await api.run(plan.command, signal);
    else await api.open(plan.args, signal);
  } catch (error) {
    return fail(error);
  }
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    if (signal.aborted) fail();
    const fresh = api.windows().find(w => !seen.has(w.hwnd));
    if (fresh) return fresh;
    await pause(Math.min(pollMs, Math.max(1, until - Date.now())), undefined, { signal });
  }
  return fail();
}
