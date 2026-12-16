import { app } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const filename = 'agent-browser-win32-x64.exe';
export const total = 17922560;
const hash = 'af1ff5f2afd5c187fb50ac3bbc1e7114baadc180d67cef63f644af9031be5049';
export const url = 'https://github.com/vercel-labs/agent-browser/releases/download/v0.39.1/' + filename;
export const supported = () => process.platform === 'win32' && process.arch === 'x64';
export const localPath = () => join(app.getPath('userData'), 'computer', '0.39.1', filename);

export function verified(path: string) {
  return existsSync(path) && statSync(path).size === total &&
    createHash('sha256').update(readFileSync(path)).digest('hex') === hash;
}

/** 同梱済みならダウンロードしない。実行前に必ず固定版の中身を確認する。 */
export function browserExecutable() {
  if (!supported()) return;
  const bundled = join(app.getAppPath().replace(/\.asar$/, '.asar.unpacked'), 'node_modules/agent-browser/bin', filename);
  return [bundled, localPath()].find(verified);
}
