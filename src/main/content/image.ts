// 窓に出す画像を読む（data: の URL・http(s)・PC のファイル）。持ち主：単位 E。
// 画面の側はバイト列を同じ origin の URL（pleiad-host.ts の api/raw）で受ける（書き込みの PNG を作るときに canvas を汚さないため）。
import { net } from 'electron';
import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 窓に出す画像（バイト列・種類・px・名前） */
export interface ContentImage { bytes: Buffer; mime: string; w: number; h: number; name: string }

const MAX_BYTES = 20 * 1024 * 1024;
const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
};

/** PNG・JPEG の頭から画像の px を読む（読めなければ 0。画面の側で測る） */
export function imageSize(buf: Buffer): { w: number; h: number } {
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1]!;
      const len = buf.readUInt16BE(i + 2);
      // SOF0〜SOF15（DHT・JPG・DAC を除く）に大きさがある
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      i += 2 + len;
    }
  }
  return { w: 0, h: 0 };
}

function fromBuffer(buf: Buffer, mime: string, name: string): ContentImage {
  if (buf.length > MAX_BYTES) throw new Error('画像が大きすぎます（20 MB まで）');
  const { w, h } = imageSize(buf);
  return { bytes: buf, mime, w, h, name };
}

/** 道具に渡された画像（data: の URL・http(s) の URL・ファイルのパス）を読む */
export async function loadContentImage(src: string, name?: string): Promise<ContentImage> {
  const s = src.trim();
  const m = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/is.exec(s);
  if (m) return fromBuffer(Buffer.from(m[2]!, 'base64'), m[1]!, name || 'image');
  if (/^https?:\/\//i.test(s)) {
    const res = await net.fetch(s);
    if (!res.ok) throw new Error(`画像を取れませんでした（${res.status}）`);
    const mime = (res.headers.get('content-type') || '').split(';')[0]!.trim() || MIME[extname(new URL(s).pathname).toLowerCase()] || 'image/png';
    if (!mime.startsWith('image/')) throw new Error(`画像ではありません（${mime}）`);
    return fromBuffer(Buffer.from(await res.arrayBuffer()), mime, name || basename(new URL(s).pathname) || 'image');
  }
  const path = s.startsWith('file:') ? fileURLToPath(s) : s;
  const mime = MIME[extname(path).toLowerCase()];
  if (!mime) throw new Error(`読めない画像の形式です（${extname(path) || '拡張子なし'}）`);
  if ((await stat(path)).size > MAX_BYTES) throw new Error('画像が大きすぎます（20 MB まで）');
  return fromBuffer(await readFile(path), mime, name || basename(path));
}
