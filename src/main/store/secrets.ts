// 秘密情報（API キーなど）の保存。Pleiad と同じく Electron の safeStorage で暗号化する
// （Windows は DPAPI、Mac は Keychain）。置き場：<userData>/secrets.json。
// - ファイルには { name: { enc: base64, hint: 末尾4文字, updatedAt, user? } } だけを書く。平文は書かない。
// - レンダラーには値を返さない（secrets:list は名前と hint だけ）。値は本体の中でだけ getSecret で読む。
// - safeStorage が使えないとき（Linux の鍵束なしなど）は保存を断る（平文で書かない）。
import { app, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { SecretMeta, SecretName } from '@shared/settings';

type Entry = { enc: string; hint: string; updatedAt: number; user?: string };
type File = Record<string, Entry>;

export const secretsPath = (): string => join(app.getPath('userData'), 'secrets.json');

function read(path = secretsPath()): File {
  if (!existsSync(path)) return {};
  try { return JSON.parse(readFileSync(path, 'utf8')) as File; } catch { return {}; }
}

function write(f: File, path = secretsPath()): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(f, null, 2));
  renameSync(`${path}.tmp`, path);
}

/** 画面に出すのは末尾 4 文字だけ（8 文字に満たない値は何も出さない。短い値の大半が見えてしまうため） */
export function maskHint(value: string): string {
  return value.length >= 8 ? value.slice(-4) : '';
}

export function setSecret(name: SecretName, value: string, user?: string, path = secretsPath()): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('safeStorage is not available on this system');
  const v = value.trim();
  if (!v) throw new Error('empty secret');
  const f = read(path);
  f[name] = { enc: safeStorage.encryptString(v).toString('base64'), hint: maskHint(v), updatedAt: Date.now(), ...(user ? { user } : {}) };
  write(f, path);
}

/** 本体の中でだけ使う。ログに出さない */
export function getSecret(name: SecretName, path = secretsPath()): string | undefined {
  const e = read(path)[name];
  if (!e) return process.env[name] || undefined; // 開発中は環境変数（op run で渡す）でもよい
  try { return safeStorage.decryptString(Buffer.from(e.enc, 'base64')); } catch { return undefined; }
}

/** 鍵があるか（環境変数も含む）。値は返さない */
export function hasSecret(name: SecretName, path = secretsPath()): boolean {
  return !!read(path)[name] || !!process.env[name];
}

export function deleteSecret(name: SecretName, path = secretsPath()): void {
  const f = read(path);
  delete f[name];
  write(f, path);
}

export function listSecrets(path = secretsPath()): SecretMeta[] {
  return Object.entries(read(path)).map(([name, e]) => ({ name, hint: e.hint, updatedAt: e.updatedAt, ...(e.user ? { user: e.user } : {}) }));
}
