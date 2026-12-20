// AI の印の扱い（electron に頼らない部分。試験から直に呼ぶ）。持ち主：単位 E。
// 印の形は @shared/content-marks の markGeometry で決め、ここは「AI から来た印を整える」「描き方（append・replace・clear）」
// 「戻る所の要約（focus）」「画像に描き込む SVG」を受け持つ。
import { MARK_COLORS, MARK_SHAPES, type ContentDrawMode, type ContentMark, type ContentStep, type MarkColor } from '@shared/content';
import { markGeometry } from '@shared/content-marks';
import { ROLE_LABEL_MAX, clampLabel, placeLabel, textWidth } from '@shared/screen-board';
import type { ScreenDetail } from '@shared/screen-detail';

/** 1 回に受ける印の数・えんぴつの点の数・文字の長さの上限（多すぎる指定で窓が重くならないように） */
export const MARKS_LIMIT = 64;
export const POINTS_LIMIT = 2000;
const LABEL_CHARS = 80;
const TEXT_CHARS = 200;

/**
 * 画像に描き込むときの 8 色（Pleiad の web/tokens.css の明るいテーマの --tag-* と --ink。画像は窓のテーマによらず同じ絵にする）。
 * ページの層（AiLayer.tsx）と HTML の層は、同じ名前の CSS 変数・この表を使う。
 */
export const MARK_HEX: Record<MarkColor, string> = {
  red: '#cf4d4d', orange: '#d9822b', yellow: '#c9a227', green: '#3f9b6c', blue: '#3a77c9', purple: '#8a5cc7', pink: '#c95b9b', ink: '#1c2247',
};
const HALO = '#ffffff';

const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const posInt = (v: unknown) => { const n = finite(v); return n !== undefined && n >= 1 ? Math.floor(n) : undefined; };

/** AI から来た印を整える（知らない形は捨て、色は 8 色に、数は数に）。置き場所の無い印は捨てる */
export function normalizeMarks(raw: unknown): ContentMark[] {
  if (!Array.isArray(raw)) return [];
  const out: ContentMark[] = [];
  for (const r of raw.slice(0, MARKS_LIMIT)) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const shape = MARK_SHAPES.find((s) => s === o['shape']);
    if (!shape) continue;
    const m: ContentMark = { shape, color: MARK_COLORS.find((c) => c === o['color']) ?? 'red' };
    for (const k of ['x', 'y', 'w', 'h', 'x2', 'y2'] as const) { const v = finite(o[k]); if (v !== undefined) m[k] = v; }
    const line = posInt(o['line']), endLine = posInt(o['endLine']);
    if (line !== undefined) { m.line = line; if (endLine !== undefined && endLine > line) m.endLine = endLine; }
    const selector = str(o['selector'], TEXT_CHARS), targetText = str(o['targetText'], TEXT_CHARS);
    // 番号の横の見出しは 1 行・短く（文字に重ねない。長い説明は comment の札か声で）。comment の札の文はそのまま
    const raw = str(o['label'], LABEL_CHARS);
    const label = raw && shape !== 'comment' ? clampLabel(raw, ROLE_LABEL_MAX) : raw;
    if (selector) m.selector = selector;
    if (targetText) m.targetText = targetText;
    if (label) m.label = label;
    if (Array.isArray(o['points'])) {
      const pts = (o['points'] as unknown[]).slice(0, POINTS_LIMIT)
        .filter((q): q is [number, number] => Array.isArray(q) && finite(q[0]) !== undefined && finite(q[1]) !== undefined)
        .map((q) => [q[0], q[1]] as [number, number]);
      if (pts.length) m.points = pts;
    }
    const anchored = m.line !== undefined || !!m.selector || !!m.targetText;
    const placed = anchored || (m.x !== undefined && m.y !== undefined) || (shape === 'pencil' && !!m.points?.length);
    if (shape === 'pencil' && !m.points?.length) continue;
    if (placed) out.push(m);
  }
  return out;
}

/** step を整える。null は「消す」、undefined は「変えない」 */
export function normalizeStep(raw: unknown): ContentStep | null | undefined {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const current = posInt(o['current']), total = posInt(o['total']);
  if (current === undefined || total === undefined) return undefined;
  const title = str(o['title'], LABEL_CHARS);
  return { current: Math.min(current, total), total, ...(title ? { title } : {}) };
}

export interface MarkState {
  marks?: ContentMark[];
  step?: ContentStep;
  /** 描くたびに増える番号（ページが同じ描き込みを 2 度動かさないため・画像の版） */
  drawSeq?: number;
  /** 直近の描き込みで、その印まで送るか */
  scroll?: boolean;
  /** 直近の描き込みで新しく描いた最初の印の添字 */
  focusIndex?: number;
  /** 直近に指した所の要約 */
  focus?: string;
  /** 話している箇所の印の番号（[[point:N]]。null・省略は指していない） */
  activeIndex?: number | null;
  /** 指すたびに増える番号 */
  pointSeq?: number;
}

/** 描き方に従って印を替える（state をその場で書き換える）。新しく描いた印の数を返す */
export function applyDraw(state: MarkState, marks: ContentMark[], opts: { mode?: ContentDrawMode; scroll?: boolean; step?: ContentStep | null }): number {
  const mode = opts.mode ?? 'append';
  const before = mode === 'append' ? (state.marks ?? []) : [];
  const added = mode === 'clear' ? [] : marks;
  const next = [...before, ...added].slice(-MARKS_LIMIT);
  state.marks = next.length ? next : undefined;
  state.focusIndex = Math.max(0, next.length - added.length);
  state.scroll = opts.scroll !== false && added.length > 0;
  state.drawSeq = (state.drawSeq ?? 0) + 1;
  // 描き直したら、前の印の番号での指差しは外す（番号が替わる）
  if (mode !== 'append') state.activeIndex = null;
  if (opts.step === null) state.step = undefined;
  else if (opts.step) state.step = opts.step;
  if (added.length) state.focus = focusOf(added);
  else if (mode === 'clear') state.focus = undefined;
  return added.length;
}

/** 指した所の短い要約（content_list の focus。割り込みの質問の後で戻る所を AI が思い出すため） */
export function focusOf(marks: ContentMark[]): string | undefined {
  const m = marks[0];
  if (!m) return undefined;
  const where = m.line !== undefined ? (m.endLine && m.endLine > m.line ? `line ${m.line}-${m.endLine}` : `line ${m.line}`)
    : m.selector ? `selector ${m.selector}`
      : m.targetText ? `「${m.targetText}」`
        : m.x !== undefined && m.y !== undefined ? `x ${m.x}, y ${m.y}`
          : m.points?.length ? `x ${m.points[0]![0]}, y ${m.points[0]![1]}` : '';
  const text = [where, m.label ? `（${m.label}）` : ''].join('');
  return text || undefined;
}

// ---------- 画像に描き込む SVG ----------
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** 画像（px が分かるもの）に AI の印を描き込んだ SVG。線は白い縁取りの上に色で描き、番号の札と説明を添える */
export function markedSvg(image: { w: number; h: number; mime?: string; bytes: Buffer }, marks: ContentMark[], detail?: ScreenDetail): string {
  const W = image.w, H = image.h;
  const sw = Math.max(3, Math.round(Math.max(W, H) / 300));
  const r = Math.max(11, Math.round(Math.max(W, H) / 70));
  const font = Math.round(r * 1.1);
  const unit = { pad: 0, head: sw * 5, reach: r * 6 };
  const parts: string[] = [];
  const line = (d: string, color: string) =>
    `<path d="${d}" fill="none" stroke="${HALO}" stroke-width="${sw + Math.max(2, sw)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>`
    + `<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`;
  // 行・要素だけの指定は画像には描けない。先に全ての線の範囲を取り、後から描く印にも札を重ねない。
  const size = { w: W, h: H };
  const drawn = marks.filter((m) => m.shape === 'pencil' ? m.points?.length : m.x !== undefined && m.y !== undefined)
    .map((m) => ({ m, g: markGeometry(m, null, size, unit) }));
  const space = { size, blocks: drawn.map(({ g }) => g.area), detail };
  const gap = sw * 2;
  const style = { gap, ring: sw, rim: sw / 2, pillMax: gap };
  let n = 0;
  for (const { m, g } of drawn) {
    const color = MARK_HEX[m.color ?? 'red'];
    for (const d of g.paths) parts.push(line(d, color));
    if (m.shape === 'comment') {
      // 札そのもの（色の地に白い字。角を丸めた箱と、指す所の小さな三角）
      const label = esc((m.label ?? '').slice(0, LABEL_CHARS)) || '…';
      const tw = textWidth(m.label ?? '…', font) + r * 1.2, th = font * 1.9;
      const [tx, ty] = g.tag;
      const left = g.tagAlign === 'right' ? tx - tw : tx;
      parts.push(`<g><path d="M${tx} ${ty}l${r * 0.6} ${-r * 0.5}h${-r * 0.2}z" fill="${color}"/>`
        + `<rect x="${left}" y="${ty - th - r * 0.4}" width="${tw}" height="${th}" rx="${r * 0.5}" fill="${color}" stroke="${HALO}" stroke-width="${Math.max(2, sw / 2)}"/>`
        + `<text x="${left + r * 0.6}" y="${ty - th / 2 - r * 0.4}" fill="${HALO}" font-family="sans-serif" font-weight="700" font-size="${font}" dominant-baseline="central">${label}</text></g>`);
      continue;
    }
    n++;
    // point は線も札も描かない（番号だけ数える。指すのはページの層）
    if (m.shape === 'point') continue;
    // 矢印の根元・枠の外で、番号と見出しをまとめて置ける余白を探す。狭ければ番号を優先する。
    const at = m.shape === 'arrow' ? { x: g.start[0], y: g.start[1], w: 0, h: 0 } : g.area;
    const tag = (w: number) => placeLabel(at, { w, h: r * 2, lines: [] }, style, space);
    const label = m.label?.slice(0, LABEL_CHARS);
    const full = label && tag(r * 2.4 + textWidth(label, font));
    const pill = full || tag(r * 2);
    if (!pill) continue;
    const x = pill.x + r, y = pill.y + r;
    parts.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${color}" stroke="${HALO}" stroke-width="${Math.max(2, sw / 2)}"/>`,
      `<text x="${x}" y="${y}" fill="${HALO}" font-family="sans-serif" font-weight="700" font-size="${font}" text-anchor="middle" dominant-baseline="central">${n}</text>`);
    if (full) parts.push(`<text x="${x + r * 1.4}" y="${y}" fill="${color}" stroke="${HALO}" stroke-width="${Math.max(3, sw)}" paint-order="stroke" font-family="sans-serif" font-weight="700" font-size="${font}" dominant-baseline="central">${esc(label)}</text>`);
  }
  const href = `data:${image.mime};base64,${image.bytes.toString('base64')}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><image href="${href}" width="${W}" height="${H}"/>${parts.join('')}</svg>`;
}
