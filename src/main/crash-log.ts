// 本体（main）で起きた例外の控え。窓もトレイも出ない・落ちたように見えるときに原因を追えるよう、<userData>/logs/main.log に足す。
import { app } from 'electron';
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** 控えの上限（バイト）。越えたら 1 つ前に退避して書き直す */
const LOG_MAX_BYTES = 512 * 1024;

export function crashLogPath(): string {
  return join(app.getPath('userData'), 'logs', 'main.log');
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.stack ?? `${error.name}: ${error.message}`;
  if (typeof error === 'string') return error;
  try { return JSON.stringify(error); } catch { return String(error); }
}

/** 1 件足す。書けなくてもアプリの動きは止めない */
export function logCrash(kind: string, error: unknown): void {
  try {
    const file = crashLogPath();
    mkdirSync(dirname(file), { recursive: true });
    try { if (statSync(file).size > LOG_MAX_BYTES) renameSync(file, `${file}.old`); } catch { /* まだ無い・退避できない */ }
    appendFileSync(file, `[${new Date().toISOString()}] ${kind}: ${describe(error)}\n`);
  } catch { /* 控えを書けなくても止めない */ }
}

/**
 * 受け止めていない拒否と例外を控える。
 * uncaughtException は Electron の既定のダイアログの代わりに showError で利用者の言葉の一言を出し、動きは止めない（既定と同じ）
 */
export function installCrashLog(showError: (error: unknown) => void): void {
  process.on('unhandledRejection', (reason) => logCrash('unhandledRejection', reason));
  process.on('uncaughtException', (error) => {
    logCrash('uncaughtException', error);
    showError(error);
  });
}
