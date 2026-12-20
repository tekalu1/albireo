// 画面の一時ホワイトボード（外のアプリの上のオーバーレイ）の絵と幾何。画面（overlay の窓）と本体の試験の両方から使う。
// 色・太さ・字の大きさはここに書かない。画面がトークン（tokens.css の --c-mk-*・--sz-mk-*）を読んで BoardStyle で渡す。
// 線はどの地の上でも見えるよう、外の縁（edge）・白い縁取り（paper）・色の線の 3 重で描く（角丸・丸端）。
import type { ScreenColor, ScreenInk, ScreenMark } from './computer';

export interface Box { x: number; y: number; w: number; h: number }

/** 描く形の値（画面がトークンから読む） */
export interface BoardStyle {
  colors: Record<ScreenColor, string>;
  /** 白い縁取りと札の地 */
  paper: string;
  /** 縁取りの外の薄い縁（白い地の上でも縁取りが分かる） */
  edge: string;
  /** 札の字 */
  text: string;
  /** 色の線の太さ・縁取りを含めた太さ・外の縁の幅（縁取りの両側に足す） */
  stroke: number;
  halo: number;
  rim: number;
  /** 矢印の頭の長さ */
  head: number;
  /** 札の字の大きさ・左右と上下の余白・角・図形との間・札の枠の太さ・札の最大の幅 */
  font: number;
  padX: number;
  padY: number;
  radius: number;
  gap: number;
  ring: number;
  pillMax: number;
  family: string;
}

/** 札に出す文の長さの上限（AI が長い文を渡しても画面を塞がない） */
export const LABEL_MAX = 160;
/** 札の行の数の上限（超えた分は … で切る） */
export const LABEL_LINES = 4;

const r1 = (n: number) => Math.round(n * 10) / 10;
export const escapeXml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

// ---------- 箱 ----------
export function union(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of boxes) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
const ptsBox = (pts: number[][]): Box => union(pts.map(([x = 0, y = 0]) => ({ x, y, w: 0, h: 0 }))) ?? { x: 0, y: 0, w: 0, h: 0 };

/** AI の印の囲み（札は含めない） */
export function markBox(m: ScreenMark): Box {
  if (m.shape === 'pencil' && m.points?.length) return ptsBox(m.points);
  if (m.shape === 'arrow') return ptsBox([[m.x, m.y], [m.x2 ?? m.x, m.y2 ?? m.y]]);
  if (m.shape === 'rect' || m.shape === 'circle' || m.shape === 'underline') {
    const w = m.w ?? 0, h = m.h ?? 0;
    return { x: Math.min(m.x, m.x + w), y: Math.min(m.y, m.y + h), w: Math.abs(w), h: Math.abs(h) };
  }
  return { x: m.x, y: m.y, w: 0, h: 0 };
}
/** 人の描き足しの囲み */
export function inkBox(item: ScreenInk): Box {
  return item.t === 'rect' ? { x: item.x, y: item.y, w: item.w, h: item.h } : ptsBox(item.pts);
}
export const center = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/**
 * 星から見た向き（-1〜1。右・下が正）。キャラの setLook に渡す。
 * 近すぎる（near 以内）ときは正面（0, 0）
 */
export function lookAt(target: { x: number; y: number }, from: { x: number; y: number }, near = 1): { x: number; y: number } {
  const dx = target.x - from.x, dy = target.y - from.y;
  const len = Math.hypot(dx, dy);
  if (!(len > near)) return { x: 0, y: 0 };
  return { x: Math.round(dx / len * 1000) / 1000, y: Math.round(dy / len * 1000) / 1000 };
}

/** 縮み絵の切り出しの決まり（src/renderer/pleiad-adapter/MainNotes.tsx の cropThumb と同じ。承認済み 05-annotation の 05-4） */
export const THUMB_PAD = 0.6;
export const THUMB_MIN_SHARE = 0.35;
/**
 * 線の囲み（box）の周りを、元の絵（W×H）の縦横比で切り出す範囲。小さな線でも周りが分かるよう、幅は元の MIN_SHARE までは入れる。
 * 線が無ければ絵全体
 */
export function thumbCrop(box: Box | null, W: number, H: number, pad = THUMB_PAD, minShare = THUMB_MIN_SHARE): Box {
  if (!box || !(W > 0) || !(H > 0)) return { x: 0, y: 0, w: Math.max(0, W), h: Math.max(0, H) };
  const pw = box.w * (1 + pad), ph = box.h * (1 + pad);
  const ratio = W / H;
  const fw = Math.min(W, Math.max(pw, ph * ratio, W * minShare)), fh = Math.min(H, fw / ratio);
  const x = Math.min(Math.max(0, box.x + box.w / 2 - fw / 2), W - fw);
  const y = Math.min(Math.max(0, box.y + box.h / 2 - fh / 2), H - fh);
  return { x, y, w: fw, h: fh };
}

// ---------- 札 ----------
/** 字の幅の見積もり（CJK は字の大きさ、ほかは 0.6 倍）。SVG の文字の幅は描くまで分からないので札の幅はこれで決める */
export function textWidth(s: string, font: number): number {
  let w = 0;
  for (const ch of s) w += (ch.codePointAt(0) ?? 0) >= 0x2e80 ? font : font * 0.6;
  return w;
}
/** 札の最大の幅で行に分ける（LABEL_LINES を超えたら … で切る） */
export function wrapLabel(label: string, font: number, max: number): string[] {
  const text = label.replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX);
  const lines: string[] = [];
  let cur = '';
  for (const ch of text) {
    if (cur && textWidth(cur + ch, font) > max) { lines.push(cur); cur = ''; if (lines.length === LABEL_LINES) break; }
    cur += ch;
  }
  if (lines.length < LABEL_LINES && cur) lines.push(cur);
  else if (lines.length === LABEL_LINES && (cur || lines.join('').length < text.length)) {
    const last = lines[LABEL_LINES - 1]!;
    lines[LABEL_LINES - 1] = last.slice(0, Math.max(0, last.length - 1)) + '…';
  }
  return lines;
}

interface Pill { x: number; y: number; w: number; h: number; lines: string[] }
function pillSize(label: string, st: BoardStyle): { w: number; h: number; lines: string[] } {
  const lines = wrapLabel(label, st.font, st.pillMax - 2 * st.padX);
  const lh = st.font * 1.3;
  const w = Math.max(...lines.map((l) => textWidth(l, st.font)), st.font) + 2 * st.padX;
  return { w, h: lines.length * lh + 2 * st.padY, lines };
}
/** 図形（box）の上に札を置く。上に入らなければ下。左右は画面の中へ */
function pillNear(box: Box, label: string, st: BoardStyle, size: { w: number; h: number }): Pill {
  const p = pillSize(label, st);
  let y = box.y - st.gap - p.h;
  if (y < 0) y = box.y + box.h + st.gap;
  y = Math.min(Math.max(0, y), Math.max(0, size.h - p.h));
  const x = Math.min(Math.max(0, box.x), Math.max(0, size.w - p.w));
  return { x, y, ...p };
}
function pillSvg(p: Pill, color: string, st: BoardStyle): string {
  const lh = st.font * 1.3;
  const rx = Math.min(st.radius, p.h / 2);
  const text = p.lines.map((l, i) =>
    `<text x="${r1(p.x + st.padX)}" y="${r1(p.y + st.padY + lh * (i + 0.5))}" fill="${st.text}" font-family="${escapeXml(st.family)}" font-weight="600" font-size="${r1(st.font)}" dominant-baseline="central">${escapeXml(l)}</text>`).join('');
  return `<g class="pill">` +
    `<rect x="${r1(p.x)}" y="${r1(p.y)}" width="${r1(p.w)}" height="${r1(p.h)}" rx="${r1(rx)}" fill="none" stroke="${st.edge}" stroke-width="${r1(st.ring + 2 * st.rim)}"/>` +
    `<rect x="${r1(p.x)}" y="${r1(p.y)}" width="${r1(p.w)}" height="${r1(p.h)}" rx="${r1(rx)}" fill="${st.paper}" stroke="${color}" stroke-width="${r1(st.ring)}"/>` +
    text + `</g>`;
}

// ---------- 線 ----------
/** 1 つの形の線（d か要素の頭）。3 重に描くため、属性の無い形で返す */
type Geo = { tag: 'path'; d: string } | { tag: 'rect'; x: number; y: number; w: number; h: number; rx: number } | { tag: 'ellipse'; cx: number; cy: number; rx: number; ry: number };
const pathOf = (pts: number[][]) => pts.length === 1
  ? `M${r1(pts[0]![0]!)} ${r1(pts[0]![1]!)}l0 0`
  : pts.map(([x = 0, y = 0], i) => `${i ? 'L' : 'M'}${r1(x)} ${r1(y)}`).join('');

function markGeo(m: ScreenMark, st: BoardStyle): Geo[] {
  if (m.shape === 'pencil') return [{ tag: 'path', d: pathOf(m.points?.length ? m.points : [[m.x, m.y]]) }];
  const b = markBox(m);
  if (m.shape === 'rect') return [{ tag: 'rect', x: b.x, y: b.y, w: b.w, h: b.h, rx: Math.min(st.radius, b.w / 2, b.h / 2) }];
  if (m.shape === 'circle') return [{ tag: 'ellipse', cx: b.x + b.w / 2, cy: b.y + b.h / 2, rx: Math.max(b.w / 2, st.stroke), ry: Math.max(b.h / 2, st.stroke) }];
  if (m.shape === 'underline') return [{ tag: 'path', d: pathOf([[b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]) }];
  if (m.shape === 'arrow') {
    const x2 = m.x2 ?? m.x, y2 = m.y2 ?? m.y;
    const a = Math.atan2(y2 - m.y, x2 - m.x), k = st.head;
    const p = (d: number) => [x2 - k * Math.cos(a + d), y2 - k * Math.sin(a + d)];
    return [{ tag: 'path', d: pathOf([[m.x, m.y], [x2, y2]]) }, { tag: 'path', d: pathOf([p(0.5), [x2, y2], p(-0.5)]) }];
  }
  return [];
}
function inkGeo(item: ScreenInk, st: BoardStyle): Geo[] {
  if (item.t === 'rect') return [{ tag: 'rect', x: item.x, y: item.y, w: item.w, h: item.h, rx: Math.min(st.radius, item.w / 2, item.h / 2) }];
  return item.pts.length ? [{ tag: 'path', d: pathOf(item.pts) }] : [];
}
function geoSvg(g: Geo, paint: string): string {
  if (g.tag === 'path') return `<path d="${g.d}" ${paint}/>`;
  if (g.tag === 'rect') return `<rect x="${r1(g.x)}" y="${r1(g.y)}" width="${r1(g.w)}" height="${r1(g.h)}" rx="${r1(g.rx)}" ${paint}/>`;
  return `<ellipse cx="${r1(g.cx)}" cy="${r1(g.cy)}" rx="${r1(g.rx)}" ry="${r1(g.ry)}" ${paint}/>`;
}
const paintOf = (color: string, width: number) =>
  `fill="none" stroke="${color}" stroke-width="${r1(width)}" stroke-linecap="round" stroke-linejoin="round"`;
/** 外の縁・白い縁取り・色の線の 3 重 */
function strokes(geo: Geo[], color: string, st: BoardStyle): string {
  return [paintOf(st.edge, st.halo + 2 * st.rim), paintOf(st.paper, st.halo), paintOf(color, st.stroke)]
    .map((paint) => geo.map((g) => geoSvg(g, paint)).join('')).join('');
}

/** comment の札（点から札へ短い引き出しの線を付ける） */
function commentSvg(m: ScreenMark, st: BoardStyle, size: { w: number; h: number }): string {
  const color = st.colors[m.color] ?? st.colors.red;
  const p = pillSize(m.label || '…', st);
  let x = m.x + st.gap, y = m.y - st.gap - p.h;
  if (y < 0) y = m.y + st.gap;
  if (x + p.w > size.w) x = m.x - st.gap - p.w;
  x = Math.min(Math.max(0, x), Math.max(0, size.w - p.w));
  y = Math.min(Math.max(0, y), Math.max(0, size.h - p.h));
  const pill = { x, y, ...p };
  const cx = Math.min(Math.max(m.x, x), x + p.w), cy = Math.min(Math.max(m.y, y), y + p.h);
  return `<g class="mk mk-comment">${strokes([{ tag: 'path', d: pathOf([[m.x, m.y], [cx, cy]]) }], color, st)}${pillSvg(pill, color, st)}</g>`;
}

/** AI の印 1 つ */
export function markSvg(m: ScreenMark, st: BoardStyle, size: { w: number; h: number }): string {
  if (m.shape === 'comment') return commentSvg(m, st, size);
  const color = st.colors[m.color] ?? st.colors.red;
  const lines = strokes(markGeo(m, st), color, st);
  const label = m.label?.trim() ? pillSvg(pillNear(m.shape === 'arrow' ? { x: m.x, y: m.y, w: 0, h: 0 } : markBox(m), m.label, st, size), color, st) : '';
  return `<g class="mk mk-${m.shape}">${lines}${label}</g>`;
}
/** 人の描き足し 1 つ */
export function inkSvg(item: ScreenInk, st: BoardStyle): string {
  return `<g class="ink">${strokes(inkGeo(item, st), st.colors[item.c] ?? st.colors.red, st)}</g>`;
}

/**
 * 書き込みの全部を 1 枚の SVG にする。size は窓の DIP の大きさ（viewBox）。out は出す画素の大きさ（画面の写しに焼き込むときは写しの大きさ）。
 * AI の印の上に人の線を重ねる
 */
export function boardSvg(layers: { ai: ScreenMark[]; human: ScreenInk[] }, size: { w: number; h: number }, st: BoardStyle, out: { w: number; h: number } = size): string {
  const body = layers.ai.map((m) => markSvg(m, st, size)).join('') + layers.human.map((i) => inkSvg(i, st)).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${r1(out.w)}" height="${r1(out.h)}" viewBox="0 0 ${r1(size.w)} ${r1(size.h)}">${body}</svg>`;
}
