// Pleiad core/voice/model-download.mjs を基に、途中からの再開と読み取り専用の参照に対応。
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { app } from 'electron';
import { STALL_LIMIT_MS } from '@shared/execution-limits';

export interface Asset { file: string; bytes: number; sha256: string; url: string }
export interface Model { dirName: string; files: readonly Asset[] }

const checks = new Map<string, { stamp: string; valid: Promise<boolean> }>();

// 起動し直すと、数 GB のモデルをまた SHA-256 で読み直していた（fast:state が数秒待つ）。
// 照合済みの印（ファイルの場所と stat の印）だけを userData に残し、変わっていなければ読み直さない。
let savedStamps: Record<string, string> | undefined;
function stampsFile(): string | undefined {
  try {
    const dir = (app as unknown as { getPath?: (name: string) => string } | undefined)?.getPath?.('userData');
    return dir ? join(dir, 'model-verify.json') : undefined;
  } catch { return undefined; }
}
function loadStamps(): Record<string, string> {
  if (savedStamps) return savedStamps;
  savedStamps = {};
  const file = stampsFile();
  if (!file || !existsSync(file)) return savedStamps;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [path, stamp] of Object.entries(raw)) if (typeof stamp === 'string') savedStamps[path] = stamp;
    }
  } catch { /* 壊れていれば照合し直す */ }
  return savedStamps;
}
function rememberValid(path: string, stamp: string): void {
  const file = stampsFile();
  if (!file) return;
  const stamps = loadStamps();
  if (stamps[path] === stamp) return;
  stamps[path] = stamp;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(stamps));
    renameSync(`${file}.tmp`, file);
  } catch { /* 書けなくても照合の結果は使う */ }
}

/** 数 GB の再検査を避ける。ファイルが変わったら必ず照合し直す。 */
export async function valid(path: string, asset: Pick<Asset, 'bytes' | 'sha256'>): Promise<boolean> {
  const info = await stat(path).catch(() => null);
  if (!info?.isFile() || info.size !== asset.bytes) return false;
  const stamp = [asset.sha256, info.ino, info.ctimeMs, info.mtimeMs].join('/');
  const last = checks.get(path);
  if (last?.stamp === stamp) return last.valid;
  if (loadStamps()[path] === stamp) {
    const verified = Promise.resolve(true);
    checks.set(path, { stamp, valid: verified });
    return verified;
  }
  const result = (async () => {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path, { highWaterMark: 1024 * 1024 })) hash.update(chunk);
    if (hash.digest('hex') !== asset.sha256) return false;
    rememberValid(path, stamp);
    return true;
  })().catch(() => { checks.delete(path); return false; });
  checks.set(path, { stamp, valid: result });
  return result;
}

export async function locate(roots: string[], spec: Model): Promise<string | undefined> {
  for (const root of roots) {
    const dir = join(root, spec.dirName);
    let complete = true;
    for (const file of spec.files) {
      if (!await valid(join(dir, file.file), file)) { complete = false; break; }
    }
    if (complete) return dir;
  }
}

/** 書き込み先は Albireo のみ。切断時には .part を残し、壊れていたら次は最初から取る。 */
export async function download(dir: string, file: Asset, report: (bytes: number) => void, request = fetch, cancel?: AbortSignal): Promise<string> {
  const dest = join(dir, file.file);
  if (await valid(dest, file)) { report(file.bytes); return dest; }
  await mkdir(dir, { recursive: true });
  const part = dest + '.part';
  let size = (await stat(part).catch(() => null))?.size ?? 0;
  if (size > file.bytes) { await rm(part); size = 0; }
  if (size < file.bytes) {
    const controller = new AbortController();
    const stop = () => controller.abort();
    if (cancel?.aborted) stop();
    cancel?.addEventListener('abort', stop, { once: true });
    let timer: NodeJS.Timeout;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), STALL_LIMIT_MS);
    };
    reset();
    try {
      const response = await request(file.url, {
        headers: size ? { Range: 'bytes=' + size + '-' } : {}, signal: controller.signal,
      });
      if (response.status === 200) size = 0;
      else if (response.status !== 206 || response.headers.get('content-range') !==
        'bytes ' + size + '-' + (file.bytes - 1) + '/' + file.bytes) {
        await response.body?.cancel();
        if (response.status === 416) await rm(part, { force: true });
        throw new Error('voice.download.network');
      }
      if (!response.body) throw new Error('voice.download.network');
      report(size);
      async function* chunks(body: AsyncIterable<Uint8Array>) {
        try {
          for await (const buffer of body) {
            if (cancel?.aborted) break;
            reset();
            size += buffer.length;
            if (size > file.bytes) throw new Error('voice.download.checksum');
            yield buffer;
            report(size);
          }
        } catch (error) {
          // 中止時も受け取った分をファイルに書き切ってから終える。
          if (!cancel?.aborted) throw error;
        }
      }
      await pipeline(chunks(response.body), createWriteStream(part, { flags: size ? 'a' : 'w' }));
    } finally {
      cancel?.removeEventListener('abort', stop);
      clearTimeout(timer!);
    }
  }
  cancel?.throwIfAborted();
  if (size !== file.bytes) throw new Error('voice.download.network');
  if (!await valid(part, file)) {
    await rm(part, { force: true });
    throw new Error('voice.download.checksum');
  }
  cancel?.throwIfAborted();
  await rename(part, dest);
  // 照合済みの結果を置き場の名前でも覚えておく（直後の locate で数 GB をまた読まない）
  const info = await stat(dest).catch(() => null);
  if (info?.isFile() && info.size === file.bytes) {
    const stamp = [file.sha256, info.ino, info.ctimeMs, info.mtimeMs].join('/');
    checks.set(dest, { stamp, valid: Promise.resolve(true) });
    rememberValid(dest, stamp);
  }
  return dest;
}
