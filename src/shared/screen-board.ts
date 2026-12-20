// 画面の一時ホワイトボード（外のアプリの上のオーバーレイ）の絵と幾何。画面（overlay の窓）と本体の試験の両方から使う。
// 色・太さ・字の大きさはここに書かない。画面がトークン（tokens.css の --c-mk-*・--sz-mk-*）を読んで BoardStyle で渡す。
// 線はどの地の上でも見えるよう、外の縁（edge）・白い縁取り（paper）・色の線の 3 重で描く（角丸・丸端）。
import { hasDetail, type ScreenDetail } from './screen-detail';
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
  /** 画面では実際に使う太字で幅を測る */
  measureTag?: (text: string) => number;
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
/** 字の幅の見積もり（CJK は字の大きさ、ほかは 0.6 倍）。複数行の札や実測できない場合に使う */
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

type Size = { w: number; h: number };
const expand = (b: Box, d: number): Box => ({ x: b.x - d, y: b.y - d, w: b.w + 2 * d, h: b.h + 2 * d });

/** 枠の外側に次の行や隣の列があるときは、そちらの余白を詰める。 */
function drawBox(m: ScreenMark, b: Box, targets: Box[], st: BoardStyle, size: Size, detail?: ScreenDetail): Box {
  const pad = st.aiPad ?? 0;
  if (!(pad > 0) || (m.shape !== 'rect' && m.shape !== 'circle')) return b;
  const edge = st.halo / 2 + st.rim;
  const room = (strip: Box) => hasDetail(detail, size, strip) ? Math.min(pad, edge + st.rim) : pad;
  const inset = Math.min(pad, st.padY + edge);
  const span = pad + edge - inset;
  let left = room({ ...b, x: b.x - pad - edge, w: span });
  let right = room({ ...b, x: b.x + b.w + inset, w: span });
  let top = room({ ...b, y: b.y - pad - edge, h: span });
  let bottom = room({ ...b, y: b.y + b.h + inset, h: span });
  // 隣の印と隙間を半分ずつ使い、両側の縁取りも収める。指定された範囲は縮めない。
  for (const other of targets) {
    const dx = Math.max(b.x - other.x - other.w, other.x - b.x - b.w);
    const dy = Math.max(b.y - other.y - other.h, other.y - b.y - b.h);
    const limit = Math.max(edge, Math.max(dx, dy) / 2 - edge - st.rim);
    if (limit >= pad || Math.max(dx, dy) < 0) continue;
    if (dx > dy) {
      if (other.x < b.x) left = Math.min(left, limit); else right = Math.min(right, limit);
    } else {
      if (other.y < b.y) top = Math.min(top, limit); else bottom = Math.min(bottom, limit);
    }
  }
  const x0 = Math.max(0, b.x - left), y0 = Math.max(0, b.y - top);
  const x1 = Math.min(size.w, b.x + b.w + right), y1 = Math.min(size.h, b.y + b.h + bottom);
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

function markGeo(m: ScreenMark, st: BoardStyle, b: Box): Geo[] {
  if (m.shape === 'pencil') return [{ tag: 'path', d: pathOf(m.points?.length ? m.points : [[m.x, m.y]]) }];
  if (m.shape === 'point') return [];
  if (m.shape === 'rect') return [{ tag: 'rect', ...b, rx: Math.min(st.radius, b.w / 2, b.h / 2) }];
  if (m.shape === 'circle') {
    const { x: cx, y: cy } = center(b);
    const rx = Math.max(b.w / 2, st.stroke), ry = Math.max(b.h / 2, st.stroke);
    // 横長の文などで楕円が文字の四隅を横切る場合だけ、丸みを残して辺を伸ばす。
    const target = expand(markBox(m), st.halo / 2 + st.rim);
    const dx = Math.max(cx - target.x, target.x + target.w - cx);
    const dy = Math.max(cy - target.y, target.y + target.h - cy);
    if (st.aiPad && Math.hypot(dx / rx, dy / ry) > 1) {
      // 角から文字までの横・縦の隙間を a, d として、(r-a)² + (r-d)² = r² まで丸められる。
      const a = Math.max(0, rx - dx), d = Math.max(0, ry - dy);
      return [{ tag: 'rect', ...b, rx: Math.min(rx, ry, a + d + Math.sqrt(2 * a * d)) }];
    }
    return [{ tag: 'ellipse', cx, cy, rx, ry }];
  }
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

type Point = [number, number];
const nearest = (b: Box, x: number, y: number): Point => [
  Math.min(Math.max(x, b.x), b.x + b.w), Math.min(Math.max(y, b.y), b.y + b.h),
];

/** comment の札の置き場所と、指す点から札へ引く線の終わり（入力欄を同じ所へ置くために画面と絵で同じ計算を使う） */
export function commentLayout(x0: number, y0: number, label: string, st: BoardStyle, size: { w: number; h: number }, input?: { w: number; h: number }): { pill: Pill; leader: [Point, Point] } {
  const p = input ? { ...input, lines: [] } : pillSize(label || '…', st);
  let x = x0 + st.gap, y = y0 - st.gap - p.h;
  if (y < 0) y = y0 + st.gap;
  if (x + p.w > size.w) x = x0 - st.gap - p.w;
  x = Math.min(Math.max(0, x), Math.max(0, size.w - p.w));
  y = Math.min(Math.max(0, y), Math.max(0, size.h - p.h));
  const pill = { x, y, ...p };
  return { pill, leader: [[x0, y0], nearest(pill, x0, y0)] };
}

/** 人のコメントは編集中の入力欄と同じ位置に描く。 */
function commentShapeSvg(x: number, y: number, label: string, color: string, st: BoardStyle, size: { w: number; h: number }, hot = false): string {
  const at = commentLayout(x, y, label, st, size);
  const width = hot ? { edge: 2 * (st.halo + 2 * st.rim), halo: 2 * st.halo + st.rim } : undefined;
  return strokes([{ tag: 'path', d: pathOf(at.leader) }], color, st, width) + pillSvg(at.pill, color, st, width?.halo);
}

/** AI の札はすべての形と、先に置いた札を避ける。人の札は入力欄と同じ位置のまま。 */
interface LabelSpace {
  size: Size;
  blocks: Box[];
  detail?: ScreenDetail;
}
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

type Placement = Pill & { leader?: [Point, Point] };

/** まず各辺の中央と両端。入らない場合は、辺の中央からまっすぐ引き出せる余白を探す。 */
export function placeLabel(box: Box, p: Omit<Pill, 'x' | 'y'>, st: Pick<BoardStyle, 'gap' | 'ring' | 'rim' | 'pillMax'>, space: LabelSpace, comment = false): Placement | undefined {
  const { size, blocks, detail } = space;
  const gap = st.gap, edge = st.ring;
  const { x, y, w, h } = box;
  const positions = (start: number, span: number, length: number, bound: number) => {
    const middle = start + (span - length) / 2;
    const clamp = (v: number) => Math.max(edge, Math.min(v, bound - length - edge));
    return [middle, start, start + span - length].map(clamp);
  };
  const xs = positions(x, w, p.w, size.w), ys = positions(y, h, p.h, size.h);
  const limit = comment ? Math.max(size.w, size.h) : st.pillMax;
  for (let d = gap; d <= limit; d += Math.max(1, gap)) {
    // 左右なら前後の行を塞がず、狭い行間でも見出しを省かずに済む。
    const candidates = [
      { x: x + w + d, y: ys[0]! }, { x: x - d - p.w, y: ys[0]! },
      { x: xs[0]!, y: y - d - p.h }, { x: xs[0]!, y: y + h + d },
    ];
    if (d === gap) {
      for (const top of ys.slice(1)) candidates.push({ x: x + w + d, y: top }, { x: x - d - p.w, y: top });
      for (const left of xs.slice(1)) candidates.push({ x: left, y: y - d - p.h }, { x: left, y: y + h + d });
    }
    for (const at of candidates) {
      const pill: Placement = { ...at, ...p };
      const bounds = expand(pill, edge);
      if (bounds.x < 0 || bounds.y < 0 || bounds.x + bounds.w > size.w || bounds.y + bounds.h > size.h) continue;
      const clear = expand(pill, gap - st.rim);
      if (blocks.some(b => overlaps(clear, b)) || hasDetail(detail, size, bounds)) continue;
      if (d > gap || comment) {
        const from = nearest(box, at.x + p.w / 2, at.y + p.h / 2);
        const to = nearest(pill, ...from);
        const line = expand(ptsBox([from, to]), st.rim);
        // コメントは本文の一点を指せる。枠からの引き出し線は本文も横切らない。
        if (blocks.some(b => b !== box && overlaps(line, b)) || (!comment && hasDetail(detail, size, line))) continue;
        pill.leader = [from, to];
        blocks.push(line);
      }
      blocks.push(pill);
      return pill;
    }
  }
}

const leaderSvg = (p: Placement, color: string, st: BoardStyle) =>
  p.leader ? geoSvg({ tag: 'path', d: pathOf(p.leader) }, paintOf(color, st.rim)) : '';

/** 番号と役割の見出しの小さな札（色の地に白い字・細い白い縁。1 行）。 */
function tagSvg(pill: Pill, color: string, st: BoardStyle): string {
  const { x, y, w, h } = pill;
  return `<g class="mk-tag">` +
    `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="${r1(h / 2)}" fill="${color}" stroke="${st.paper}" stroke-width="${r1(st.ring)}"/>` +
    `<text x="${r1(x + w / 2)}" y="${r1(y + h / 2)}" text-anchor="middle" fill="${st.paper}" font-family="${escapeXml(st.family)}" font-weight="700" font-size="${r1(st.font)}" dominant-baseline="central">${escapeXml(pill.lines[0]!)}</text></g>`;
}

function labelSvg(m: ScreenMark, box: Box, color: string, st: BoardStyle, space: LabelSpace, n?: number): string {
  const at = m.shape === 'arrow' ? { x: m.x, y: m.y, w: 0, h: 0 } : box;
  if (n !== undefined) {
    const tag = (text: string) => placeLabel(at, {
      w: Math.max(st.font, st.measureTag?.(text) ?? textWidth(text, st.font)) + 2 * st.padX,
      h: st.font * 1.3 + 2 * st.padY, lines: [text],
    }, st, space);
    // 見出しまで置けないときは番号だけ。それも入らなければ線を残す。
    const heading = clampLabel(m.label ?? '', ROLE_LABEL_MAX);
    const pill = (heading ? tag(`${n} · ${heading}`) : undefined) ?? tag(String(n));
    return pill ? leaderSvg(pill, color, st) + tagSvg(pill, color, st) : '';
  }
  if (!m.label?.trim()) return '';
  const pill = placeLabel(at, pillSize(m.label, st), st, space, m.shape === 'comment');
  return pill ? leaderSvg(pill, color, st) + pillSvg(pill, color, st) : '';
}

/** AI の印 1 つ。n を渡すと、長い白い札の代わりに番号と役割の見出しの小さな札を付ける */
function markSvg(m: ScreenMark, box: Box, st: BoardStyle, space: LabelSpace, n?: number): string {
  if (m.shape === 'point') return '';
  const color = st.colors[m.color] ?? st.colors.red;
  const lines = strokes(markGeo(m, st, box), color, st);
  const label = labelSvg(m, box, color, st, space, n);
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
  detail?: ScreenDetail;
  /** 上部のパレットなど、文字が隠れる場所 */
  reserved?: Box[];
  /** hover・キーで選んだ人の書き込み（0 始まり）。太い縁で示す */
  hotHuman?: number | null;
}

/**
 * 書き込みの全部を 1 枚の SVG にする。size は窓の DIP の大きさ（viewBox）。out は出す画素の大きさ（画面の写しに焼き込むときは写しの大きさ）。
 * AI の印の上に人の線を重ねる。activeIndex が 1〜印の数なら、その印をくっきり、ほかの AI の印を薄く（st.dim）描く
 */
export function boardSvg(layers: BoardLayers, size: { w: number; h: number }, st: BoardStyle, out: { w: number; h: number } = size): string {
  const active = typeof layers.activeIndex === 'number' && layers.activeIndex >= 1 && layers.activeIndex <= layers.ai.length ? layers.activeIndex : null;
  const targets = layers.ai.map(markBox);
  const boxes = layers.ai.map((m, i) => drawBox(m, targets[i]!, targets, st, size, layers.detail));
  const blocks = [...boxes, ...(layers.reserved ?? [])];
  if (boxes.length) for (const item of layers.human) blocks.push(inkBox(item, st, size));
  const space = { size, blocks, detail: layers.detail };
  const ai = layers.ai.map((m, i) => {
    const svg = markSvg(m, boxes[i]!, st, space, layers.numbered && m.shape !== 'comment' && m.shape !== 'point' ? i + 1 : undefined);
    if (active === null || !svg) return svg;
    return i + 1 === active ? `<g class="mk-active" opacity="1">${svg}</g>` : `<g class="mk-dim" opacity="${Math.round((st.dim ?? DIM_OPACITY) * 100) / 100}">${svg}</g>`;
  });
  const body = ai.join('') + layers.human.map((item, i) => inkSvg(item, st, size, layers.hotHuman === i)).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${r1(out.w)}" height="${r1(out.h)}" viewBox="0 0 ${r1(size.w)} ${r1(size.h)}">${body}</svg>`;
}
