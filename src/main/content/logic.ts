// コンテンツの窓の決まり（Electron に触らない。tests/unit/content で試す）。持ち主：単位 E。
// - 出すときの入れ替え：ピン無しの窓は 1 枚（中身が入れ替わる）。alongside なら並べる（ピン無しは 3 枚まで）
// - 書き込みを AI に送る文：Pleiad の web/comment-text.mjs（PR #1390）と同じ形（コメント n 件を 1 通で）
import type { AnnotationComment, ContentWindowState } from '@shared/content';

export const MAX_UNPINNED_ALONGSIDE = 3;

/** 新しい窓を出すとき、どの窓と入れ替えるか（無ければ undefined） */
export function pickReplace(wins: ContentWindowState[], alongside = false): string | undefined {
  const unpinned = wins.filter((w) => !w.pinned).sort((a, b) => a.openedAt - b.openedAt);
  if (!unpinned.length) return undefined;
  if (!alongside) return unpinned[unpinned.length - 1]!.id;
  return unpinned.length >= MAX_UNPINNED_ALONGSIDE ? unpinned[0]!.id : undefined;
}

/** AI が閉じてよい窓と、閉じずにピンを指す窓に分ける（id が無ければ全部が対象） */
export function splitClose(wins: ContentWindowState[], id?: string): { close: string[]; keep: string[] } {
  const target = id ? wins.filter((w) => w.id === id) : wins;
  return { close: target.filter((w) => !w.pinned).map((w) => w.id), keep: target.filter((w) => w.pinned).map((w) => w.id) };
}

// ---------- 書き込みを AI へ送る文（Pleiad の comment-text.mjs の写し。画像だけに絞る） ----------
type Locale = 'ja' | 'en';
const WORDS = {
  ja: {
    col: ['左', '', '右'], row: ['上', '', '下'], center: '中央',
    image: '画像', area: '範囲', point: '点',
    onlyComments: '（コメントだけを送りました）',
    onlyMarks: '（画像に書き込みました。添えた画像を見てください）',
    noText: '（ひとことなし。ここを見直してほしい）',
    head: (n: number) => `[コメント ${n} 件]`,
    item: (n: number, where: string, text: string) => `- コメント ${n}（${where}）: ${text}`,
    quote: (s: string) => `「${s}」`,
    sep: '・',
    of: (kind: string, what: string) => `${kind}の${what}`,
    box: (parts: string[]) => `（${parts.join('・')}）`,
    x: 'x', y: 'y', w: '幅', h: '高さ',
  },
  en: {
    col: ['left', '', 'right'], row: ['top', '', 'bottom'], center: 'center',
    image: 'image', area: 'area', point: 'point',
    onlyComments: '(Sent comments only)',
    onlyMarks: '(I marked up the image; see the attached image)',
    noText: '(no note; please review this spot)',
    head: (n: number) => `[Comments: ${n}]`,
    item: (n: number, where: string, text: string) => `- Comment ${n} (${where}): ${text}`,
    quote: (s: string) => `"${s}"`,
    sep: ' · ',
    of: (kind: string, what: string) => `${what} on the ${kind}`,
    box: (parts: string[]) => `(${parts.join(', ')})`,
    x: 'x', y: 'y', w: 'w', h: 'h',
  },
};
const EDGE_LOW = 0.36;
const EDGE_HIGH = 0.64;
const pct = (v: number): string => `${Math.round(v * 100)}%`;
const third = (v: number): number => (v < EDGE_LOW ? 0 : v > EDGE_HIGH ? 2 : 1);

/** 画像のどのあたりか（左上・中央…）。中心で決める */
export function place(c: Pick<AnnotationComment, 'x' | 'y' | 'w' | 'h'>, locale: Locale): string {
  const w = WORDS[locale];
  const col = w.col[third(c.x + c.w / 2)], row = w.row[third(c.y + c.h / 2)];
  if (!col && !row) return w.center;
  if (locale === 'en') return [row, col].filter(Boolean).join('-');
  return `${col}${row}`;
}

/** 長い位置：名前・画像の範囲か点・場所（割合） */
export function whereLong(c: AnnotationComment, name: string, locale: Locale): string {
  const w = WORDS[locale];
  const area = c.w > 0 && c.h > 0;
  const parts = [`${w.x} ${pct(c.x)}`, `${w.y} ${pct(c.y)}`, ...(area ? [`${w.w} ${pct(c.w)}`, `${w.h} ${pct(c.h)}`] : [])];
  const sep = locale === 'en' ? ' ' : '';
  return name + w.sep + w.of(w.image, area ? w.area : w.point) + w.sep + place(c, locale) + sep + w.box(parts);
}

/** 送る文。本文 + 空行 + [コメント N 件] + 1 コメント 1 行。コメントが無ければ本文（空なら書き込みの印だけと書く） */
export function annotationMessage(note: string, comments: AnnotationComment[], name: string, locale: Locale): string {
  const w = WORDS[locale];
  const body = String(note ?? '').replace(/\s+$/, '');
  if (!comments.length) return body.trim() ? body : w.onlyMarks;
  const text = body.trim() ? body : w.onlyComments;
  return [text, '', w.head(comments.length), ...comments.map((c, i) => {
    const t = String(c.text ?? '').trim().replace(/\r\n?|\n/g, ' ');
    return w.item(i + 1, whereLong(c, name, locale), t ? w.quote(t) : w.noText);
  })].join('\n');
}
