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
  /** 色の線の太さ・縁取りを含めた太さ・外の縁の幅（縁取りの両側に足す）。hit は人の書き込みを選ぶ当たりの幅 */
  stroke: number;
  halo: number;
  rim: number;
  hit?: number;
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
  /** AI の枠（rect）・丸（circle）を外側へ広げる余白（文字の際を指されても線が字に乗らない）。省くと広げない */
  aiPad?: number;
  /** 声で別の印を指している間の、ほかの AI の印の濃さ（既定 DIM_OPACITY） */
  dim?: number;
  /** 複数の印を待っている・読み終えたときの落ち着いた濃さ（画面が読む。いまの絵では使わない） */
  calm?: number;
}

/** 札に出す役割の見出しの長さの上限（comment のほか。画面の文の丸写しで図を塞がない） */
export const ROLE_LABEL_MAX = 14;
/** comment の札の長さの上限 */
export const COMMENT_LABEL_MAX = 48;
/** 声で別の印を指している間の、ほかの印の濃さの既定（tokens.css の --op-mk-dim と同じ） */
export const DIM_OPACITY = 0.16;
/** 札の文を 1 行にして max 字に丸める（超えたら max-1 字と …） */
export function clampLabel(label: string, max: number): string {
  const text = label.replace(/\s+/g, ' ').trim();
  const chars = [...text];
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : text;
}

/** 札に出す文の長さの上限（AI が長い文を渡しても画面を塞がない） */
export const LABEL_MAX = 160;
/** 札の行の数の上限（超えた分は … で切る） */
export const LABEL_LINES = 4;

const r1 = (n: number) => Math.round(n * 10) / 10;
// 薄さは小数 2 桁まで（r1 だと 0.16 が 0.2 になる）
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
  if (m.shape === 'rect' || m.shape === 'circle' || m.shape === 'underline' || m.shape === 'point') {
    const w = m.w ?? 0, h = m.h ?? 0;
    return { x: Math.min(m.x, m.x + w), y: Math.min(m.y, m.y + h), w: Math.abs(w), h: Math.abs(h) };
  }
  return { x: m.x, y: m.y, w: 0, h: 0 };
}
/** 人の描き足しの囲み。comment は指す点だけでなく札も入れる（縮み絵で字が切れないように） */
export function inkBox(item: ScreenInk, st?: BoardStyle, size?: { w: number; h: number }): Box {
  if (item.t === 'rect') return { x: item.x, y: item.y, w: item.w, h: item.h };
  if (item.t === 'comment') {
    const point = { x: item.x, y: item.y, w: 0, h: 0 };
    if (!st || !size) return point;
    const p = commentLayout(item.x, item.y, item.text, st, size).pill;
    return union([point, { x: p.x, y: p.y, w: p.w, h: p.h }]) ?? point;
  }
  return ptsBox(item.pts);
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
/** 札の最大の幅で行に分ける（LABEL_LINES を超えたら … で切る）。Shift+Enter の改行は残す */
export function wrapLabel(label: string, font: number, max: number): string[] {
  const text = label.slice(0, LABEL_MAX);
  const lines: string[] = [];
  let cut = false;
  const pushLine = (line: string) => { if (lines.length < LABEL_LINES) lines.push(line); else cut = true; };
  for (const part of text.split('\n')) {
    if (lines.length >= LABEL_LINES) { cut = true; break; }
    const src = part.replace(/[^\S\n]+/g, ' ').trim();
    if (!src) { pushLine(''); continue; }
    let cur = '';
    for (const ch of src) {
      if (cur && textWidth(cur + ch, font) > max) {
        pushLine(cur); cur = '';
        if (lines.length === LABEL_LINES) { cut = true; break; }
      }
      cur += ch;
    }
    if (lines.length === LABEL_LINES) { cut = cut || cur.length > 0; break; }
    if (cur) pushLine(cur);
  }
  if (cut && lines.length) {
    const last = lines[LABEL_LINES - 1]!;
    lines[LABEL_LINES - 1] = last.slice(0, Math.max(0, last.length - 1)) + '…';
  }
  return lines.length ? lines : ['…'];
}

interface Pill { x: number; y: number; w: number; h: number; lines: string[] }
export function pillSize(label: string, st: BoardStyle): { w: number; h: number; lines: string[] } {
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
function pillSvg(p: Pill, color: string, st: BoardStyle, outlineWidth?: number): string {
  const lh = st.font * 1.3;
  const rx = Math.min(st.radius, p.h / 2);
  const text = p.lines.map((l, i) =>
    `<text x="${r1(p.x + st.padX)}" y="${r1(p.y + st.padY + lh * (i + 0.5))}" fill="${st.text}" font-family="${escapeXml(st.family)}" font-weight="600" font-size="${r1(st.font)}" dominant-baseline="central">${escapeXml(l)}</text>`).join('');
  return `<g class="pill">` +
    `<rect x="${r1(p.x)}" y="${r1(p.y)}" width="${r1(p.w)}" height="${r1(p.h)}" rx="${r1(rx)}" fill="none" stroke="${st.edge}" stroke-width="${r1(outlineWidth ?? st.ring + 2 * st.rim)}"/>` +
    `<rect x="${r1(p.x)}" y="${r1(p.y)}" width="${r1(p.w)}" height="${r1(p.h)}" rx="${r1(rx)}" fill="${st.paper}" stroke="${color}" stroke-width="${r1(st.ring)}"/>` +
    text + `</g>`;
}

// ---------- 線 ----------
/** 1 つの形の線（d か要素の頭）。3 重に描くため、属性の無い形で返す */
type Geo = { tag: 'path'; d: string } | { tag: 'rect'; x: number; y: number; w: number; h: number; rx: number } | { tag: 'ellipse'; cx: number; cy: number; rx: number; ry: number };
const pathOf = (pts: number[][]) => pts.length === 1
  ? `M${r1(pts[0]![0]!)} ${r1(pts[0]![1]!)}l0 0`
  : pts.map(([x = 0, y = 0], i) => `${i ? 'L' : 'M'}${r1(x)} ${r1(y)}`).join('');

/** rect・circle の描く箱。aiPad があれば外側へ広げる（窓の中に収める） */
function drawBox(m: ScreenMark, st: BoardStyle, size?: { w: number; h: number }): Box {
  const b = markBox(m);
  const pad = st.aiPad ?? 0;
  if (!(pad > 0) || (m.shape !== 'rect' && m.shape !== 'circle')) return b;
  const x0 = Math.max(0, b.x - pad), y0 = Math.max(0, b.y - pad);
  const x1 = size ? Math.min(size.w, b.x + b.w + pad) : b.x + b.w + pad, y1 = size ? Math.min(size.h, b.y + b.h + pad) : b.y + b.h + pad;
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

function markGeo(m: ScreenMark, st: BoardStyle, size?: { w: number; h: number }): Geo[] {
  if (m.shape === 'pencil') return [{ tag: 'path', d: pathOf(m.points?.length ? m.points : [[m.x, m.y]]) }];
  if (m.shape === 'point') return [];
  const b = drawBox(m, st, size);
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
function inkGeo(item: Exclude<ScreenInk, { t: 'comment' }>, st: BoardStyle): Geo[] {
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
/** 外の縁・白い縁取り・色の線の 3 重。hot のときは hover の太い縁 */
function strokes(geo: Geo[], color: string, st: BoardStyle, width?: { edge: number; halo: number }): string {
  return [paintOf(st.edge, width?.edge ?? st.halo + 2 * st.rim), paintOf(st.paper, width?.halo ?? st.halo), paintOf(color, st.stroke)]
    .map((paint) => geo.map((g) => geoSvg(g, paint)).join('')).join('');
}

/** comment の札の置き場所と、指す点から札へ引く線の終わり（入力欄を同じ所へ置くために画面と絵で同じ計算を使う） */
export function commentLayout(x0: number, y0: number, label: string, st: BoardStyle, size: { w: number; h: number }, input?: { w: number; h: number }): { pill: Pill; leader: [[number, number], [number, number]] } {
  const p = input ? { ...input, lines: [] } : pillSize(label || '…', st);
  let x = x0 + st.gap, y = y0 - st.gap - p.h;
  if (y < 0) y = y0 + st.gap;
  if (x + p.w > size.w) x = x0 - st.gap - p.w;
  x = Math.min(Math.max(0, x), Math.max(0, size.w - p.w));
  y = Math.min(Math.max(0, y), Math.max(0, size.h - p.h));
  const pill = { x, y, ...p };
  const cx = Math.min(Math.max(x0, x), x + p.w), cy = Math.min(Math.max(y0, y), y + p.h);
  return { pill, leader: [[x0, y0], [cx, cy]] };
}

/** comment の札の形（AI の印・人の書き込みで同じ） */
function commentShapeSvg(x: number, y: number, label: string, color: string, st: BoardStyle, size: { w: number; h: number }, hot = false): string {
  const at = commentLayout(x, y, label, st, size);
  const width = hot ? { edge: 2 * (st.halo + 2 * st.rim), halo: 2 * st.halo + st.rim } : undefined;
  return strokes([{ tag: 'path', d: pathOf(at.leader) }], color, st, width) + pillSvg(at.pill, color, st, width?.halo);
}

/** AI の comment の札 */
function commentSvg(m: ScreenMark, st: BoardStyle, size: { w: number; h: number }): string {
  const color = st.colors[m.color] ?? st.colors.red;
  return `<g class="mk mk-comment">${commentShapeSvg(m.x, m.y, m.label || '…', color, st, size)}</g>`;
}

/**
 * 番号と役割の見出しの小さな札（色の地に白い字・細い白い縁。1 行）。(x, y) は札の右下の角（right）か左下の角。
 * 枠の右上の外の角に置き、図の真ん中を塞がない
 */
function tagSvg(n: number, label: string | undefined, color: string, st: BoardStyle, size: { w: number; h: number }, at: { x: number; y: number; right: boolean }): string {
  const text = label?.trim() ? `${n} · ${clampLabel(label, ROLE_LABEL_MAX)}` : String(n);
  const w = textWidth(text, st.font) + 2 * st.padX, h = st.font * 1.3 + 2 * st.padY;
  let x = at.right ? at.x - w : at.x, y = at.y - h;
  if (y < 0) y = at.y;
  x = Math.min(Math.max(0, x), Math.max(0, size.w - w));
  y = Math.min(Math.max(0, y), Math.max(0, size.h - h));
  const rx = h / 2;
  return `<g class="mk-tag">` +
    `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="${r1(rx)}" fill="${color}" stroke="${st.paper}" stroke-width="${r1(st.ring)}"/>` +
    `<text x="${r1(x + st.padX)}" y="${r1(y + h / 2)}" fill="${st.paper}" font-family="${escapeXml(st.family)}" font-weight="700" font-size="${r1(st.font)}" dominant-baseline="central">${escapeXml(text)}</text></g>`;
}
/** 番号の札を置く所（枠・丸は右上の外の角、矢印は始まり、下線は右の端、えんぴつは囲みの右上） */
function tagAt(m: ScreenMark, st: BoardStyle, size: { w: number; h: number }): { x: number; y: number; right: boolean } {
  if (m.shape === 'arrow') return { x: m.x, y: m.y, right: false };
  const b = m.shape === 'rect' || m.shape === 'circle' ? drawBox(m, st, size) : markBox(m);
  if (m.shape === 'circle') return { x: b.x + b.w, y: b.y + b.h * 0.15, right: true };
  return { x: b.x + b.w, y: b.y, right: true };
}

/** AI の印 1 つ。n を渡すと、長い白い札の代わりに番号と役割の見出しの小さな札を付ける */
export function markSvg(m: ScreenMark, st: BoardStyle, size: { w: number; h: number }, n?: number): string {
  if (m.shape === 'comment') return commentSvg(m, st, size);
  if (m.shape === 'point') return '';
  const color = st.colors[m.color] ?? st.colors.red;
  const lines = strokes(markGeo(m, st, size), color, st);
  if (n !== undefined) return `<g class="mk mk-${m.shape}">${lines}${tagSvg(n, m.label, color, st, size, tagAt(m, st, size))}</g>`;
  const label = m.label?.trim()
    ? pillSvg(pillNear(m.shape === 'arrow' ? { x: m.x, y: m.y, w: 0, h: 0 } : drawBox(m, st, size), m.label, st, size), color, st) : '';
  return `<g class="mk mk-${m.shape}">${lines}${label}</g>`;
}
/** 人の描き足し 1 つ。hot は hover・キーで選んだ太い縁 */
function inkSvg(item: ScreenInk, st: BoardStyle, size: { w: number; h: number }, hot = false): string {
  const color = st.colors[item.c] ?? st.colors.red;
  const width = hot ? { edge: 2 * (st.halo + 2 * st.rim), halo: 2 * st.halo + st.rim } : undefined;
  if (item.t === 'comment') return `<g class="ink ink-comment">${commentShapeSvg(item.x, item.y, item.text, color, st, size, hot)}</g>`;
  return `<g class="ink">${strokes(inkGeo(item, st), color, st, width)}</g>`;
}

// ---------- 人の書き込みの当たり ----------
const HIT_DEFAULT = 16;
const segDist = (p: { x: number; y: number }, a: number[], b: number[]) => {
  const ax = a[0] ?? 0, ay = a[1] ?? 0, bx = b[0] ?? ax, by = b[1] ?? ay;
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
  const t = len ? Math.min(1, Math.max(0, ((p.x - ax) * dx + (p.y - ay) * dy) / len)) : 0;
  return Math.hypot(p.x - (ax + dx * t), p.y - (ay + dy * t));
};
/** 人の書き込み 1 つにポインターが当たるか（線の両側 hit/2。枠の内側は下のアプリを押せるよう当たらない） */
export function inkHit(item: ScreenInk, p: { x: number; y: number }, size: { w: number; h: number }, st: BoardStyle): boolean {
  const hit = (st.hit ?? HIT_DEFAULT) / 2;
  if (item.t === 'line') {
    const pts = item.pts;
    if (!pts.length) return false;
    if (pts.length === 1) return Math.hypot(p.x - (pts[0]![0] ?? 0), p.y - (pts[0]![1] ?? 0)) <= hit;
    return pts.some((b, i) => i > 0 && segDist(p, pts[i - 1]!, b) <= hit);
  }
  if (item.t === 'rect') {
    const x0 = Math.min(item.x, item.x + item.w), x1 = Math.max(item.x, item.x + item.w);
    const y0 = Math.min(item.y, item.y + item.h), y1 = Math.max(item.y, item.y + item.h);
    if (p.x < x0 - hit || p.x > x1 + hit || p.y < y0 - hit || p.y > y1 + hit) return false;
    return !(p.x > x0 + hit && p.x < x1 - hit && p.y > y0 + hit && p.y < y1 - hit);
  }
  const at = commentLayout(item.x, item.y, item.text, st, size);
  const q = at.pill;
  if (p.x >= q.x && p.x <= q.x + q.w && p.y >= q.y && p.y <= q.y + q.h) return true;
  return segDist(p, at.leader[0], at.leader[1]) <= hit;
}
/** 重なった所では後から描いた物に当たる。当たった人の書き込みの番号（無ければ null） */
export function topInkHit(human: ScreenInk[], p: { x: number; y: number }, size: { w: number; h: number }, st: BoardStyle): number | null {
  for (let i = human.length - 1; i >= 0; i--) if (inkHit(human[i]!, p, size, st)) return i;
  return null;
}

/** 書き込みの層。numbered は印に番号の札を付ける（画面の表示）。activeIndex（1 始まり）は声で今指している印 */
export interface BoardLayers {
  ai: ScreenMark[];
  human: ScreenInk[];
  activeIndex?: number | null;
  numbered?: boolean;
  /** hover・キーで選んだ人の書き込み（0 始まり）。太い縁で示す */
  hotHuman?: number | null;
}

/**
 * 書き込みの全部を 1 枚の SVG にする。size は窓の DIP の大きさ（viewBox）。out は出す画素の大きさ（画面の写しに焼き込むときは写しの大きさ）。
 * AI の印の上に人の線を重ねる。activeIndex が 1〜印の数なら、その印をくっきり、ほかの AI の印を薄く（st.dim）描く
 */
export function boardSvg(layers: BoardLayers, size: { w: number; h: number }, st: BoardStyle, out: { w: number; h: number } = size): string {
  const active = typeof layers.activeIndex === 'number' && layers.activeIndex >= 1 && layers.activeIndex <= layers.ai.length ? layers.activeIndex : null;
  const ai = layers.ai.map((m, i) => {
    const svg = markSvg(m, st, size, layers.numbered && m.shape !== 'comment' && m.shape !== 'point' ? i + 1 : undefined);
    if (active === null || !svg) return svg;
    return i + 1 === active ? `<g class="mk-active" opacity="1">${svg}</g>` : `<g class="mk-dim" opacity="${Math.round((st.dim ?? DIM_OPACITY) * 100) / 100}">${svg}</g>`;
  });
  const body = ai.join('') + layers.human.map((item, i) => inkSvg(item, st, size, layers.hotHuman === i)).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${r1(out.w)}" height="${r1(out.h)}" viewBox="0 0 ${r1(size.w)} ${r1(size.h)}">${body}</svg>`;
}
