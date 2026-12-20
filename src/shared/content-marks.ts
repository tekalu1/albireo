// AI の印（ContentMark）の形を決める所。持ち主：単位 E。
// 画像に描き込む SVG（main の content/marks.ts）・タブの中のページの AI の層（renderer の pleiad-adapter/AiLayer.tsx）・
// HTML の iframe の中の層（main の content/html-marks.ts が iframe に入れる）の 3 か所が、同じ形で描くために使う。
// markGeometry は iframe へ関数の文字（toString）のまま渡すので、外の名前（import・ほかの関数・定数）を中で使わないこと。
import type { ContentMark } from './content';

/** 文書の座標の箱（左上と幅・高さ。単位は文書・画像の px） */
export interface MarkBox { x: number; y: number; w: number; h: number }

export type MarkAnchor = MarkBox & { table?: boolean };

/** 描く大きさ（文書の px）。pad＝箱の周りの余白、head＝矢じりの長さ、reach＝行・要素を指す矢印の長さ */
export interface MarkUnit { pad: number; head: number; reach: number }

export interface MarkDrawn {
  /** 線（SVG の path の d）。comment は線が無い */
  paths: string[];
  /** 印の始まり（箱の左上・矢印の始まり・えんぴつの最初の点）。画像の番号の札を置く所 */
  start: [number, number];
  /** 番号と説明の札を置く点（札の左の端の真ん中。tagAlign が right なら札の右の端） */
  tag: [number, number];
  tagAlign: 'left' | 'right';
  /** 印が占める範囲（送る先を決める） */
  area: MarkBox;
}

/**
 * 印に出ている番号（comment を除いた順。1 始まり）から marks の添字を引く。無ければ -1。
 * [[point:N]] の N はこの番号（人が見ている番号と同じ）
 */
export function markIndexOf(marks: readonly ContentMark[], n: number): number {
  let k = 0;
  for (let i = 0; i < marks.length; i++) {
    if (marks[i]!.shape === 'comment') continue;
    if (++k === n) return i;
  }
  return -1;
}

/**
 * 印の線と札の位置を決める。anchor は行・要素・語句の箱（無ければ null で、座標は文書の全体の中）。doc は文書の全体の大きさ。
 * 座標は 0〜1 なら枠（anchor か文書）の割合、1 より大きいと枠の左上からの px。
 */
export function markGeometry(m: ContentMark, anchor: MarkAnchor | null, doc: { w: number; h: number }, unit: MarkUnit): MarkDrawn {
  const frame = anchor ?? { x: 0, y: 0, w: doc.w, h: doc.h };
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const len = (v: number | undefined, d: number) => (v === undefined ? 0 : Math.abs(v) <= 1 ? v * d : v);
  const atX = (v: number | undefined) => frame.x + len(v, frame.w);
  const atY = (v: number | undefined) => frame.y + len(v, frame.h);
  const x = num(m.x), y = num(m.y), w = num(m.w), h = num(m.h);
  const area = anchor && x === undefined && y === undefined
    ? { x: anchor.x, y: anchor.y, w: anchor.w, h: anchor.h }
    : { x: atX(x), y: atY(y), w: len(w, frame.w), h: len(h, frame.h) };
  const p = anchor ? unit.pad : 0;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const pt = (px: number, py: number) => `${r1(px)} ${r1(py)}`;
  const paths: string[] = [];
  let start: [number, number] = [area.x, area.y];
  let tag: [number, number] = [area.x + area.w + p * 2, area.y + Math.min(area.h, unit.reach) / 2];
  const shape = m.shape;
  if (shape === 'rect') {
    // 表の行・セルは既に余白を含むので、境界に沿わせる。コードの行は縦だけ抑えて横を離す。
    const table = anchor?.table && x === undefined && y === undefined;
    const px = table ? 0 : anchor ? unit.pad * 2 : unit.pad;
    const py = table ? 0 : anchor ? (m.line !== undefined ? 1 : unit.pad * 1.5) : unit.pad;
    const bx = area.x - px, by = area.y - py, bw = area.w + px * 2, bh = area.h + py * 2;
    const r = Math.max(0, Math.min(unit.pad, bw / 2, bh / 2));
    paths.push(`M${pt(bx + r, by)}H${r1(bx + bw - r)}A${r} ${r} 0 0 1 ${pt(bx + bw, by + r)}V${r1(by + bh - r)}A${r} ${r} 0 0 1 ${pt(bx + bw - r, by + bh)}`
      + `H${r1(bx + r)}A${r} ${r} 0 0 1 ${pt(bx, by + bh - r)}V${r1(by + r)}A${r} ${r} 0 0 1 ${pt(bx + r, by)}Z`);
    const side = m.line !== undefined && bx + bw <= doc.w * 0.8;
    const rTag: [number, number] = side ? [bx + bw + unit.pad * 2, by + Math.min(bh / 2, unit.head)] : [Math.min(bx + bw - unit.pad, doc.w), by];
    return { paths, start: [bx, by], tag: rTag, tagAlign: side ? 'left' : 'right', area };
  } else if (shape === 'circle') {
    const rx = Math.max(area.w / 2 + p * 2, unit.pad), ry = Math.max(area.h / 2 + p * 2, unit.pad);
    const cx = area.x + area.w / 2, cy = area.y + area.h / 2;
    paths.push(`M${pt(cx - rx, cy)}A${r1(rx)} ${r1(ry)} 0 1 0 ${pt(cx + rx, cy)}A${r1(rx)} ${r1(ry)} 0 1 0 ${pt(cx - rx, cy)}Z`);
    return { paths, start: [area.x, area.y], tag: [Math.min(r1(cx + rx * 0.85), doc.w), r1(cy - ry)], tagAlign: 'right', area };
  } else if (shape === 'underline') {
    const uy = area.y + area.h + p / 2;
    paths.push(`M${pt(area.x, uy)}H${r1(area.x + area.w)}`);
    tag = [area.x + area.w + p * 2, uy];
  } else if (shape === 'arrow' || shape === 'line') {
    const x2 = num(m.x2), y2 = num(m.y2);
    let sx: number, sy: number, ex: number, ey: number;
    if (x2 !== undefined || y2 !== undefined) {
      sx = area.x; sy = area.y; ex = atX(x2); ey = atY(y2);
    } else if (anchor) {
      // 行・要素を指す矢印: 箱の右から指す（右に入らなければ左から）
      const cy = area.y + area.h / 2;
      // 表の語句には同じ行から短く指す。端では番号の札も入る側を使う。
      const tableArrow = anchor.table && shape === 'arrow';
      const reach = tableArrow ? unit.head : unit.reach;
      ex = area.x + area.w + p; ey = cy;
      sx = ex + reach; sy = tableArrow ? cy : cy - reach / 2;
      if (sx + (tableArrow ? unit.reach : 0) > doc.w && (!tableArrow || area.x > reach + p)) { ex = area.x - p; sx = ex - reach; }
    } else {
      sx = area.x; sy = area.y; ex = area.x + area.w; ey = area.y + area.h;
    }
    paths.push(`M${pt(sx, sy)}L${pt(ex, ey)}`);
    if (shape === 'arrow') {
      const a = Math.atan2(ey - sy, ex - sx), k = unit.head;
      const wing = (d: number) => pt(ex - k * Math.cos(a + d), ey - k * Math.sin(a + d));
      paths.push(`M${wing(0.5)}L${pt(ex, ey)}L${wing(-0.5)}`);
    }
    start = [sx, sy];
    tag = sx >= ex ? [sx + p, sy] : [sx - p, sy];
    const lx = Math.min(sx, ex), ly = Math.min(sy, ey);
    // 読み上げ中の指し手は、矢印の軸を基準にすると指す文字にかぶる。自動配置では語句の箱を基準にする。
    const focus = shape === 'arrow' && anchor && x2 === undefined && y2 === undefined ? area : { x: lx, y: ly, w: Math.abs(ex - sx), h: Math.abs(ey - sy) };
    return { paths, start, tag, tagAlign: sx >= ex ? 'left' : 'right', area: focus };
  } else if (shape === 'pencil') {
    const pts = (Array.isArray(m.points) ? m.points : [])
      .filter((q) => Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1]))
      .map((q) => [atX(q[0]), atY(q[1])] as [number, number]);
    if (pts.length) {
      // 点の間の真ん中を通る二次の曲線（えんぴつの線を滑らかにする）
      let d = `M${pt(pts[0]![0], pts[0]![1])}`;
      for (let i = 1; i < pts.length - 1; i++) {
        const [ax, ay] = pts[i]!, [bx, by] = pts[i + 1]!;
        d += `Q${pt(ax, ay)} ${pt((ax + bx) / 2, (ay + by) / 2)}`;
      }
      if (pts.length > 1) d += `L${pt(pts[pts.length - 1]![0], pts[pts.length - 1]![1])}`;
      paths.push(d);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [qx, qy] of pts) { x0 = Math.min(x0, qx); y0 = Math.min(y0, qy); x1 = Math.max(x1, qx); y1 = Math.max(y1, qy); }
      start = pts[0]!;
      tag = [x1 + p * 2, y0];
      const box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      return { paths, start, tag, tagAlign: tag[0] > doc.w * 0.85 ? 'right' : 'left', area: box };
    }
  } else {
    // comment: 線は無く、札だけ。アンカーがあれば箱の右、無ければその点
    tag = anchor ? [area.x + area.w + p * 2, area.y + Math.min(area.h, unit.reach) / 2] : [area.x, area.y];
  }
  // 右の端に入らない札は、箱の右上の内側へ寄せる
  const far = tag[0] > doc.w * 0.85;
  if (far && shape !== 'comment') return { paths, start, tag: [Math.min(area.x + area.w, doc.w), area.y - p * 2], tagAlign: 'right', area };
  return { paths, start, tag, tagAlign: far ? 'right' : 'left', area };
}
