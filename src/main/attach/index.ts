// 星へドロップした添付（ファイル・画像・選択したテキスト）を持つ。持ち主：単位 A。
// 画面はドロップしたものをここへ渡し、ここが写しを userData/attachments に置いて一覧を持つ。
// 送る頼み（文字・声の両方が通る content/pleiad-host.ts の sendWithNotes）が takePending で pending を used に移し、
// 返事が終わったら（止めた・失敗したときも）used を空にして、画面の惑星を星へ戻す。
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { nativeImage } from 'electron';
import {
  ATTACH_FILE_BYTES, ATTACH_ITEM_LIMIT, ATTACH_TEXT_CHARS,
  type AttachAddReq, type AttachItem, type AttachRejection, type AttachState,
} from '@shared/attach';
import type { SentPicture } from '@shared/content';
import { sentDir } from '../content/sent-dir';
import { handle, broadcast } from '../ipc/handle';
import { loadSettings } from '../store/settings';
import { setDropHandler } from '../windows/main-window';
import { attachKind, attachPrelude, textAttachName } from './compose';

/** 本体の中だけで持つ 1 件（写しのパスと、選択したテキストの本文） */
type Stored = AttachItem & { path?: string; text?: string; truncated?: boolean };

let pending: Stored[] = [];
let used: Stored[] = [];

/** 頼みの行に出す縮み絵の高さ（px。既存の縮み絵と同じ大きさに揃える） */
const THUMB_HEIGHT = 88;

const publicItem = ({ id, kind, name, size, thumb }: Stored): AttachItem => ({
  id, kind, name,
  ...(size === undefined ? {} : { size }),
  ...(thumb ? { thumb } : {}),
});
const state = (): AttachState => ({ pending: pending.map(publicItem), used: used.map(publicItem) });
function changed(): void { broadcast('attach:changed', state()); }

/** 写しのファイル名（元の名前は末尾に残す） */
function copyName(name: string): string {
  const ext = extname(name);
  const stem = basename(name, ext);
  return `drop-${Date.now()}-${randomUUID().slice(0, 8)}-${stem}${ext}`;
}

/** 画像の縮み絵（data: の URL）。読めない形式（webp など）は無しで、画面は種類のアイコンを出す */
function thumbOf(path: string): string | undefined {
  try {
    const img = nativeImage.createFromPath(path);
    if (img.isEmpty()) return undefined;
    const small = img.getSize().height > THUMB_HEIGHT ? img.resize({ height: THUMB_HEIGHT }) : img;
    return small.toDataURL();
  } catch { return undefined; }
}

/**
 * ファイルのパスとテキストを受け取る。id は画面から渡されたもの（無ければ本体で振る）。
 * 画面から渡されたときは縮み絵を画面が持つので thumb は付けず、本体がドロップを受けたとき（macOS）だけ付ける。
 */
function accept(
  files: { id?: string; path: string }[], texts: { id?: string; text: string }[], withThumb: boolean,
): { items: AttachItem[]; rejected: AttachRejection[] } {
  const dir = sentDir();
  const items: Stored[] = [];
  const rejected: AttachRejection[] = [];
  const room = () => pending.length + items.length < ATTACH_ITEM_LIMIT;
  if (files.length || texts.length) mkdirSync(dir, { recursive: true });
  for (const f of files) {
    const name = basename(f.path || '');
    if (!f.path || !name) { rejected.push({ name: name || '?', reason: 'unreadable' }); continue; }
    if (!room()) { rejected.push({ name, reason: 'tooMany' }); continue; }
    try {
      const st = statSync(f.path);
      if (!st.isFile()) { rejected.push({ name, reason: 'unreadable' }); continue; }
      if (st.size > ATTACH_FILE_BYTES) { rejected.push({ name, reason: 'tooLarge' }); continue; }
      const dest = join(dir, copyName(name));
      copyFileSync(f.path, dest);
      const kind = attachKind(name);
      const thumb = withThumb && kind === 'image' ? thumbOf(dest) : undefined;
      items.push({ id: f.id ?? randomUUID(), kind, name, path: dest, size: st.size, ...(thumb ? { thumb } : {}) });
    } catch { rejected.push({ name, reason: 'unreadable' }); }
  }
  for (const tx of texts) {
    const name = textAttachName(loadSettings().lang);
    if (!room()) { rejected.push({ name, reason: 'tooMany' }); continue; }
    const raw = tx.text.trim();
    if (!raw) continue;
    const truncated = raw.length > ATTACH_TEXT_CHARS;
    items.push({
      id: tx.id ?? randomUUID(), kind: 'text', name, size: raw.length,
      text: truncated ? raw.slice(0, ATTACH_TEXT_CHARS) : raw, ...(truncated ? { truncated } : {}),
    });
  }
  if (items.length) { pending.push(...items); changed(); }
  return { items: items.map(publicItem), rejected };
}

function add({ files, texts }: AttachAddReq): { items: AttachItem[]; rejected: AttachRejection[] } {
  return accept(files, texts, false);
}

/** 本体が受けたドロップ（macOS）。受け取れなかったものは画面へ知らせる */
export function addDropped(files: string[], texts: string[]): void {
  const { rejected } = accept(files.map((path) => ({ path })), texts.map((text) => ({ text })), true);
  if (rejected.length) broadcast('attach:rejected', rejected);
}

function remove(id: string): void {
  const i = pending.findIndex((x) => x.id === id);
  if (i < 0) return;
  const [it] = pending.splice(i, 1);
  // 写しはまだ送っていないので消す（送ったものは記録が指すので残す）
  if (it.path) { try { unlinkSync(it.path); } catch { /* もう無い */ } }
  changed();
}

export interface TakenAttach {
  /** 画像として AI に渡す写しのパス（req.attachments に足す） */
  images: string[];
  /** 頼みの行に出す縮み絵 */
  sent: SentPicture[];
  /** 本文の後ろに添える文（ファイルと選択したテキスト。画像だけなら空） */
  prelude: string;
}

/**
 * 送る頼みに、まだ送っていない添付を合わせる（pending → used）。無ければ null。
 * fresh は新しい頼み（false は作業中に足した頼み・言い足しで、前の頼みの惑星をそのまま残す）。
 * 新しい頼みなら、前の頼みで使った惑星を手放す（添付が無い頼みでも手放す）
 */
export function takePending(fresh = true): TakenAttach | null {
  if (!pending.length) {
    if (fresh && used.length) clearUsed();
    return null;
  }
  const items = pending;
  pending = [];
  used = fresh ? [...items] : [...used, ...items];
  const lang = loadSettings().lang;
  const dir = sentDir();
  mkdirSync(dir, { recursive: true });
  const images: string[] = [];
  const sent: SentPicture[] = [];
  for (const it of items) {
    if (it.kind === 'image' && it.path) {
      images.push(it.path);
      const thumb = thumbOf(it.path);
      sent.push({ path: it.path, name: it.name, kind: 'image', ...(thumb ? { thumb } : {}), comments: 0 });
    } else if (it.kind === 'file' && it.path) {
      sent.push({ path: it.path, name: it.name, kind: 'file', comments: 0 });
    } else if (it.kind === 'text' && it.text !== undefined) {
      // 縮み絵を押したときに開き直せるよう、送った本文を .txt に残す（content/index.ts の fileContent が読む）
      const path = join(dir, `text-${Date.now()}-${randomUUID().slice(0, 8)}.txt`);
      try {
        writeFileSync(path, it.text, 'utf8');
        sent.push({ path, name: it.name, kind: 'text', comments: 0 });
      } catch { /* 開き直せないが、本文は AI に渡る */ }
    }
  }
  const prelude = attachPrelude(items, lang);
  changed();
  return { images, sent, prelude };
}

/** 返事を片付けた（字幕が消えた）。送った添付の惑星を星へ戻す */
function clearUsed(): void {
  if (!used.length) return;
  used = [];
  changed();
}

export function registerAttach(): void {
  // macOS では本体がドラッグを見張ってドロップを受ける（src/main/windows/main-window.ts）
  setDropHandler((files, texts) => addDropped(files, texts));
  handle('attach:add', (req) => add(req));
  handle('attach:remove', ({ id }) => remove(id));
  handle('attach:list', () => state());
  // 画面が返事を片付けたとき（字幕が消えたとき）。走っている頼みが終わっただけでは手放さない
  handle('attach:release', () => clearUsed());
}
