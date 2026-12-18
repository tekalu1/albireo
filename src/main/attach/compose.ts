// 星へドロップした添付を、AI に渡す文と種類に直す。electron に触れない（tests/unit/main/attach.test.ts）。
// エージェントへ送る文なので、辞書ではなくここで固定し、会話の言語（loadSettings().lang）で選ぶ（Pleiad の comment-text.mjs と同じ）。
import type { AttachKind } from '@shared/attach';

const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;

/** 画像は今までどおり画像として AI に渡す。それ以外は写しのパスを本文に添える */
export function attachKind(name: string): AttachKind {
  return IMAGE_EXT.test(name) ? 'image' : 'file';
}

/** 選択したテキストの表示名（画面の添付の行と惑星の名前に使う） */
export function textAttachName(lang: string): string {
  return lang === 'en' ? 'Selected text' : '選択したテキスト';
}

export interface PreludeItem {
  kind: AttachKind;
  name: string;
  path?: string;
  text?: string;
  /** 長いため先頭だけを添えた */
  truncated?: boolean;
}

const WORDS = {
  ja: {
    files: '[添付ファイル]',
    file: (name: string, path: string) => `- ${name}: ${path}`,
    text: '[添付のテキスト]',
    clipped: (n: number) => `（長いため先頭 ${n} 文字だけを添えています）`,
    quote: (line: string) => `> ${line}`,
  },
  en: {
    files: '[Attached files]',
    file: (name: string, path: string) => `- ${name}: ${path}`,
    text: '[Attached text]',
    clipped: (n: number) => `(Only the first ${n} characters are included because the text is long.)`,
    quote: (line: string) => `> ${line}`,
  },
};

/**
 * ファイルと選択したテキストを、頼みの本文の後ろに添える文にする。
 * 画像は別に画像として渡すので、ここには書かない（Pleiad のコメントと同じく本文の後に置く）
 */
export function attachPrelude(items: PreludeItem[], lang: string): string {
  const w = lang === 'en' ? WORDS.en : WORDS.ja;
  const blocks: string[] = [];
  const files = items.filter((i) => i.kind === 'file' && i.path);
  if (files.length) blocks.push([w.files, ...files.map((f) => w.file(f.name, f.path!))].join('\n'));
  for (const t of items) {
    if (t.kind !== 'text' || t.text === undefined) continue;
    const lines = t.text.split(/\r?\n/).map((l) => w.quote(l));
    if (t.truncated) lines.push(w.clipped(t.text.length));
    blocks.push([w.text, ...lines].join('\n'));
  }
  return blocks.join('\n\n');
}

/** 本文の後ろに添える。本文が空なら添える文だけ */
export function withAttachPrelude(body: string, prelude: string): string {
  if (!prelude) return body;
  const b = body.trim();
  return b ? `${b}\n\n${prelude}` : prelude;
}
