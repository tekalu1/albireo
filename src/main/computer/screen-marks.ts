// screen_annotate の引数の読み取りと、座標を overlay の窓（対象の画面）の DIP へ直す計算。electron を読まない（試験から直接呼ぶ）。
// 座標の決まり: 0〜1 は対象の画面の割合。1 を超える値は直前の screenshot の画像の画素（画像 → 物理座標 → DIP）。
// 撮影が無いときは、1 を超える値を対象の画面の DIP とみなす。
import { SCREEN_COLORS, SCREEN_SHAPES, type ScreenColor, type ScreenMark, type ScreenShape } from '@shared/computer';
import { COMMENT_LABEL_MAX, ROLE_LABEL_MAX, clampLabel } from '@shared/screen-board';

export const MARKS_MAX = 20;
/** 鉛筆の点の数の上限 */
export const POINTS_MAX = 500;
export type AnnotateMode = 'replace' | 'append' | 'point';
export const ANNOTATE_MODES: readonly AnnotateMode[] = ['replace', 'append', 'point'];

/** AI が渡す印（座標は変換の前） */
export interface RawMark {
  shape: ScreenShape;
  color: ScreenColor;
  x: number; y: number;
  w?: number; h?: number;
  x2?: number; y2?: number;
  points?: [number, number][];
  label?: string;
}

export interface Rect { x: number; y: number; width: number; height: number }
/** 直前の screenshot（Pleiad の ctx.binding.shot と同じ形。origin は物理座標） */
export interface Shot {
  display?: number;
  scale: number;
  origin: { x: number; y: number };
  width: number;
  height: number;
  /** ラベルを置くときだけ読む。ターンが終わったら座標だけ残す */
  jpeg?: Uint8Array;
}
export interface Frame {
  /** 対象の画面の DIP の範囲（overlay の窓の範囲） */
  bounds: Rect;
  /** 対象の画面の撮影（無ければ画素の座標は DIP とみなす） */
  shot?: Shot | null;
  /** 物理座標 → DIP（Windows は screen.screenToDipPoint、Mac は同じ値） */
  toDip?: (p: { x: number; y: number }) => { x: number; y: number };
}

const fail = (what: string): never => { throw new Error(`screen_annotate: ${what}`); };
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
function num(v: unknown, name: string, optional = false): number | undefined {
  if (v === undefined && optional) return undefined;
  if (!finite(v)) fail(`${name} must be a number`);
  return v as number;
}

/** 引数を読む。足りない・形の違うものは理由付きの Error（AI が直せるよう英語で短く） */
export function parseAnnotate(args: Record<string, unknown>): { mode: AnnotateMode; marks: RawMark[] } {
  const mode = (args.mode ?? 'replace') as AnnotateMode;
  if (!ANNOTATE_MODES.includes(mode)) fail(`mode must be one of ${ANNOTATE_MODES.join(', ')}`);
  const list = args.marks;
  if (!Array.isArray(list) || list.length < 1 || list.length > MARKS_MAX) fail(`marks must have 1 to ${MARKS_MAX} items`);
  const marks = (list as unknown[]).map((raw, i): RawMark => {
    if (!raw || typeof raw !== 'object') fail(`marks[${i}] must be an object`);
    const m = raw as Record<string, unknown>;
    const shape = m.shape as ScreenShape;
    if (!SCREEN_SHAPES.includes(shape)) fail(`marks[${i}].shape must be one of ${SCREEN_SHAPES.join(', ')}`);
    const color = (m.color ?? 'red') as ScreenColor;
    if (!SCREEN_COLORS.includes(color)) fail(`marks[${i}].color must be one of ${SCREEN_COLORS.join(', ')}`);
    const out: RawMark = { shape, color, x: num(m.x, `marks[${i}].x`)!, y: num(m.y, `marks[${i}].y`)! };
    for (const k of ['w', 'h', 'x2', 'y2'] as const) {
      const v = num(m[k], `marks[${i}].${k}`, true);
      if (v !== undefined) out[k] = v;
    }
    if ((shape === 'rect' || shape === 'circle') && (out.w === undefined || out.h === undefined)) fail(`marks[${i}] (${shape}) needs w and h`);
    if (shape === 'underline' && out.w === undefined) fail(`marks[${i}] (underline) needs w`);
    if (shape === 'arrow' && (out.x2 === undefined || out.y2 === undefined)) fail(`marks[${i}] (arrow) needs x2 and y2`);
    if (m.points !== undefined) {
      if (!Array.isArray(m.points) || m.points.length > POINTS_MAX
        || !m.points.every((p) => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]))) fail(`marks[${i}].points must be up to ${POINTS_MAX} [x, y] pairs`);
      out.points = (m.points as [number, number][]).map(([x, y]) => [x, y]);
    }
    if (shape === 'pencil' && !out.points?.length) fail(`marks[${i}] (pencil) needs points`);
    if (m.label !== undefined) {
      if (typeof m.label !== 'string') fail(`marks[${i}].label must be a string`);
      // comment のほかは 1 行・ROLE_LABEL_MAX 字の役割の見出し（画面の文を写した長い札で図を塞がない）
      const label = clampLabel(m.label as string, shape === 'comment' ? COMMENT_LABEL_MAX : ROLE_LABEL_MAX);
      if (label) out.label = label;
    }
    if (shape === 'comment' && !out.label) fail(`marks[${i}] (comment) needs label`);
    return out;
  });
  return { mode, marks };
}

/** 印の座標の値の全部（割合かどうかの見分けに使う。幅・高さは負もありうるので絶対値） */
function values(m: RawMark): number[] {
  const v = [m.x, m.y];
  if (m.x2 !== undefined) v.push(m.x2);
  if (m.y2 !== undefined) v.push(m.y2);
  if (m.w !== undefined) v.push(Math.abs(m.w));
  if (m.h !== undefined) v.push(Math.abs(m.h));
  for (const [x, y] of m.points ?? []) v.push(x, y);
  return v;
}
/** 印の座標が全部 0〜1 なら割合（1 つでも 1 を超えれば画素）。印ごとに決める */
export const isFraction = (m: RawMark) => values(m).every((v) => v >= 0 && v <= 1);

const round = (n: number) => Math.round(n * 10) / 10;

/** 1 つの点の変換（窓の左上を 0 とする DIP） */
export function pointToLocal(x: number, y: number, fraction: boolean, f: Frame): { x: number; y: number } {
  const b = f.bounds;
  if (fraction) return { x: round(x * b.width), y: round(y * b.height) };
  if (!f.shot) return { x: round(x), y: round(y) };
  const phys = { x: f.shot.origin.x + x / f.shot.scale, y: f.shot.origin.y + y / f.shot.scale };
  const dip = (f.toDip ?? ((p) => p))(phys);
  return { x: round(dip.x - b.x), y: round(dip.y - b.y) };
}
/** 長さの変換（幅・高さ） */
function sizeToLocal(v: number, axis: 'x' | 'y', fraction: boolean, f: Frame): number {
  if (fraction) return round(v * (axis === 'x' ? f.bounds.width : f.bounds.height));
  const a = pointToLocal(0, 0, false, f), b = pointToLocal(axis === 'x' ? v : 0, axis === 'y' ? v : 0, false, f);
  return round(axis === 'x' ? b.x - a.x : b.y - a.y);
}

/** AI の印を overlay の窓の DIP に直す */
export function toBoardMarks(marks: RawMark[], f: Frame): ScreenMark[] {
  return marks.map((m) => {
    const fr = isFraction(m);
    const p = pointToLocal(m.x, m.y, fr, f);
    const out: ScreenMark = { shape: m.shape, color: m.color, x: p.x, y: p.y };
    if (m.w !== undefined) out.w = sizeToLocal(m.w, 'x', fr, f);
    if (m.h !== undefined) out.h = sizeToLocal(m.h, 'y', fr, f);
    if (m.x2 !== undefined || m.y2 !== undefined) {
      const q = pointToLocal(m.x2 ?? m.x, m.y2 ?? m.y, fr, f);
      out.x2 = q.x; out.y2 = q.y;
    }
    if (m.points) out.points = m.points.map(([x, y]) => { const q = pointToLocal(x, y, fr, f); return [q.x, q.y]; });
    if (m.label) out.label = m.label;
    return out;
  });
}

/** Windows は物理座標と DIP が違う（screen.screenToDipPoint）。Mac・Linux の座標はそのまま DIP */
export function dipConverter(platform: string, screenToDipPoint?: (p: { x: number; y: number }) => { x: number; y: number }) {
  return platform === 'win32' && screenToDipPoint ? (p: { x: number; y: number }) => screenToDipPoint(p) : (p: { x: number; y: number }) => p;
}
