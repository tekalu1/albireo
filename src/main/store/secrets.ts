// 秘密情報（API キーなど）の保存。Pleiad と同じく Electron の safeStorage で暗号化する
// （Windows は DPAPI、Mac は Keychain）。置き場：<userData>/secrets.json。
// - ファイルには { name: { enc: base64, updatedAt, user?, usedAt? } } だけを書く。平文は書かない。
// - レンダラーには値も、値の一部（末尾の字）も返さない（secrets:list は名前と時刻だけ）。値は本体の中でだけ getSecret で読む。
// - safeStorage が使えないとき（Linux の鍵束なしなど）は保存を断る（平文で書かない）。
import { app, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { SecretMeta, SecretName } from '@shared/settings';

type Entry = { enc: string; updatedAt: number; user?: string; usedAt?: number };

/** ログイン情報の名前の頭（settings.js の LOGIN と同じ） */
export const LOGIN_PREFIX = 'login:';
const isLogin = (name: string) => name.startsWith(LOGIN_PREFIX);
type File = Record<string, Entry>;

export const secretsPath = (): string => join(app.getPath('userData'), 'secrets.json');

function read(path = secretsPath()): File {
  if (!existsSync(path)) return {};
  let f: File;
  try { f = JSON.parse(readFileSync(path, 'utf8')) as File; } catch { return {}; }
  // 前の版はキーの末尾 4 文字（hint）も書いていた。読むときに捨て、次に書くときにファイルから消える（次の版でこの行を消す）
  for (const e of Object.values(f)) delete (e as Entry & { hint?: string }).hint;
  return f;
}

function write(f: File, path = secretsPath()): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(f, null, 2));
  renameSync(`${path}.tmp`, path);
}

/**
 * 保存する。ログイン情報は、value が空ならユーザー名だけを替える（設定の［編集］で「差し替えるときだけ入力」）。
 */
export function setSecret(name: SecretName, value: string, user?: string, path = secretsPath()): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('safeStorage is not available on this system');
  const v = value.trim();
  const f = read(path);
  const old = f[name];
  if (!v) {
    if (!isLogin(name) || !old) throw new Error('empty secret');
    f[name] = { ...old, updatedAt: Date.now(), ...(user ? { user } : {}) };
    write(f, path);
    return;
  }
  f[name] = {
    enc: safeStorage.encryptString(v).toString('base64'), updatedAt: Date.now(),
    ...(user ? { user } : {}), ...(old?.usedAt ? { usedAt: old.usedAt } : {}),
  };
  write(f, path);
}

/** AI がログイン情報を入れた（fill_secret）。設定の「最後の入力」に出す */
export function markSecretUsed(name: SecretName, path = secretsPath()): void {
  const f = read(path);
  const e = f[name];
  if (!e) return;
  f[name] = { ...e, usedAt: Date.now() };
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
  return Object.entries(read(path)).map(([name, e]) => ({
    name, updatedAt: e.updatedAt,
    ...(e.user ? { user: e.user } : {}), ...(e.usedAt ? { usedAt: e.usedAt } : {}),
  }));
}
