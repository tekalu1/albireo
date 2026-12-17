import { app } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

type Target = { filename: string; bytes: number; sha256: string };
const version = '0.39.1';
const targets: Record<string, Target> = {
  'win32-x64': { filename: 'agent-browser-win32-x64.exe', bytes: 17922560,
    sha256: 'af1ff5f2afd5c187fb50ac3bbc1e7114baadc180d67cef63f644af9031be5049' },
  'darwin-arm64': { filename: 'agent-browser-darwin-arm64', bytes: 15803440,
    sha256: 'cc18fac41d9dc9821918340a136e643286ea05544c4dd35671b796f1a874cdef' },
  'darwin-x64': { filename: 'agent-browser-darwin-x64', bytes: 17441576,
    sha256: '339cb9aa6dfd404856cf938df34cd3b4779c61dfd57fc257be11b14fd1a885f9' },
};
const target = (platform = process.platform, arch = process.arch) => targets[`${platform}-${arch}`];
export const supported = (platform = process.platform, arch = process.arch) => !!target(platform, arch);
export const total = (platform = process.platform, arch = process.arch) => target(platform, arch)?.bytes ?? 0;
export const url = (platform = process.platform, arch = process.arch) => {
  const t = target(platform, arch);
  return t && 'https://github.com/vercel-labs/agent-browser/releases/download/v' + version + '/' + t.filename;
};
export const localPath = (platform = process.platform, arch = process.arch) => {
  const t = target(platform, arch);
  return t && join(app.getPath('userData'), 'computer', version, t.filename);
};

export function verified(path: string, platform = process.platform, arch = process.arch) {
  const t = target(platform, arch);
  return !!t && existsSync(path) && statSync(path).size === t.bytes &&
    createHash('sha256').update(readFileSync(path)).digest('hex') === t.sha256;
}

/** 同梱済みならダウンロードしない。実行前に必ず固定版の中身を確認する。 */
export function browserExecutable(platform = process.platform, arch = process.arch) {
  const t = target(platform, arch);
  if (!t) return;
  const bundled = join(app.getAppPath().replace(/\.asar$/, '.asar.unpacked'), 'node_modules/agent-browser/bin', t.filename);
  return [bundled, localPath(platform, arch)!].find(path => verified(path, platform, arch));
}
