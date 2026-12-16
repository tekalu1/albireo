// 秘密情報（API キーなど）の保存。Pleiad と同じく Electron の safeStorage で暗号化する
// （Windows は DPAPI、Mac は Keychain）。置き場：<userData>/secrets.json。
// - ファイルには { name: { enc: base64, hint: 末尾4文字, updatedAt } } だけを書く。平文は書かない。
// - レンダラーには値を返さない（secrets:list は名前と hint だけ）。値は本体の中でだけ getSecret で読む。
// - safeStorage が使えないとき（Linux の鍵束なしなど）は保存を断る（平文で書かない）。
import { app, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { SecretMeta, SecretName } from '@shared/settings';

type Entry = { enc: string; hint: string; updatedAt: number };
type File = Record<string, Entry>;

export const secretsPath = (): string => join(app.getPath('userData'), 'secrets.json');

function read(): File {
  const p = secretsPath();
  if (!existsSync(p)) return {};
  try { return JSON.parse(readFileSync(p, 'utf8')) as File; } catch { return {}; }
}

function write(f: File): void {
  const p = secretsPath();
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(`${p}.tmp`, JSON.stringify(f, null, 2));
  renameSync(`${p}.tmp`, p);
}

export function setSecret(name: SecretName, value: string): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('safeStorage is not available on this system');
  const f = read();
  f[name] = { enc: safeStorage.encryptString(value).toString('base64'), hint: value.slice(-4), updatedAt: Date.now() };
  write(f);
}

/** 本体の中でだけ使う。ログに出さない */
export function getSecret(name: SecretName): string | undefined {
  const e = read()[name];
  if (!e) return process.env[name] || undefined; // 開発中は環境変数（op run で渡す）でもよい
  return safeStorage.decryptString(Buffer.from(e.enc, 'base64'));
}

export function deleteSecret(name: SecretName): void {
  const f = read();
  delete f[name];
  write(f);
}

export function listSecrets(): SecretMeta[] {
  return Object.entries(read()).map(([name, e]) => ({ name, hint: e.hint, updatedAt: e.updatedAt }));
}
