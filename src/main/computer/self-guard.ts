// AI の PC 操作が、Albireo 自身（星・開いたパネル・吹き出し・知らせ・設定やノートなどの窓）へ入らないようにする。
// Albireo が開いたプレビューの窓は操作できるので、この判定から外す。差し込み口は pleiad-host.ts の包み（Pleiad の写しは変えない）。Windows と Mac で同じ判定にする。
//   - 座標の操作（appAt の問い合わせ・input の move/click/down/up/drag/scroll）: その点が Albireo の見えている UI の上なら断る。
//     メインの窓だけは、ポインターの位置しだいでクリックを通す・通さないを切り替える
//     （main-window.ts の pollPointer）ので、問い合わせた時点のカーソルの位置で答えが変わり、当てにならない。そのため Albireo 自身の形（見えている UI の四角）で決める。
//   - 座標の無い click・down・up は、いまのカーソルの位置で判定する。
//   - キーボードの入力（text・key・keyDown）: 前面の窓が Albireo 自身なら断る。前面がプレビューの窓なら通す。foreground の問い合わせ自体は断らない
//     （wait_until が画面を送ってよいかを見るために呼ぶだけ）。
// それ以外の点は、AI が操作している間、メインの窓がクリックを下へ通す（main-window.ts の applyHit）ので、下のアプリへ届く。
import { ComputerError } from '../../pleiad/core/computer-use/driver.mjs';

export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; width: number; height: number }

export interface Surface extends Rect {
  name?: string;
  receives?: (physical: Point) => boolean;
}

interface Action { type?: string; x?: number; y?: number; from?: Point; via?: Point[]; to?: Point; text?: string; combo?: string }

const POINTER_AT = new Set(['move', 'scroll', 'click', 'down', 'up']);
const AT_CURSOR = new Set(['click', 'down', 'up']);
const KEYBOARD = new Set(['text', 'key', 'keyDown']);

/** 点が四角の中か（右と下は含まない） */
export function inside(p: Point, r: Rect): boolean {
  return p.x >= r.x && p.y >= r.y && p.x < r.x + r.width && p.y < r.y + r.height;
}

/** 断る文。AI が次にどうすればよいかまで書く */
function refuse(hit?: Surface): ComputerError {
  return new ComputerError('failed', hit
    ? `その位置は Albireo 自身の窓（${hit.name ?? 'main'}）の上です。デスクトップの論理座標（DIP、撮影画像の画素とは異なる）で左上 (${hit.x}, ${hit.y})、幅 ${hit.width}、高さ ${hit.height}。画面を確認して範囲外を選ぶか、computer_elements で直接操作してください。`
    : '前面の窓が Albireo の星・設定などなので、キー入力・文字入力はできません。Albireo が開いたプレビューの窓を操作するときは、その窓を先にクリックして前面にしてください。');
}

/** op と args から、座標の点（物理画素）・いまのカーソルで見る動作があるか・キーボードの動作があるかを取り出す */
export function pointsOf(op: string, args: { x?: number; y?: number; points?: Point[]; actions?: Action[] } | undefined): { points: Point[]; atCursor: boolean; keyboard: boolean } {
  const out = { points: [] as Point[], atCursor: false, keyboard: false };
  if (op === 'appAt') {
    if (args?.points) return { ...out, points: args.points };
    if (Number.isFinite(args?.x) && Number.isFinite(args?.y)) out.points.push({ x: args!.x!, y: args!.y! });
    return out;
  }
  if (op !== 'input') return out;
  for (const a of args?.actions ?? []) {
    const type = a?.type ?? '';
    if (KEYBOARD.has(type)) out.keyboard = true;
    else if (type === 'drag') { for (const p of [a.from, ...(a.via ?? []), a.to]) if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) out.points.push(p); }
    else if (POINTER_AT.has(type) && Number.isFinite(a.x) && Number.isFinite(a.y)) out.points.push({ x: a.x!, y: a.y! });
    else if (AT_CURSOR.has(type)) out.atCursor = true;
  }
  return out;
}

export interface SelfGuardDeps {
  /** Albireo の見えている UI の四角（画面の座標・DIP）。星・開いたパネル・部品・見えている窓。クリックを通す窓は含めない */
  surfaces: () => Surface[] | Promise<Surface[]>;
  onBlocked?: (hit: { op: string; name: string; boundsDip: Rect; pointDip: Point; pointPx: Point }) => void;
  /** 物理画素の点 → DIP（Windows の拡大率。Mac の座標は point で、そのまま） */
  toDip: (p: Point) => Point;
  /** いまのカーソルの位置（物理画素） */
  cursor: () => Promise<Point | null>;
  /** 前面のアプリが Albireo 自身か */
  foregroundIsSelf: () => Promise<boolean>;
}

/** 操作を送る前の検査。Albireo 自身に入る操作なら ComputerError で断る */
export function createSelfGuard(deps: SelfGuardDeps) {
  return {
    async check(op: string, args: Parameters<typeof pointsOf>[1]): Promise<void> {
      const { points, atCursor, keyboard } = pointsOf(op, args);
      // 四角を聞くのは、点（またはカーソルで見る動作）があるときだけ。キーボードだけ・ほかの問い合わせでは聞かない
      if (points.length || atCursor) {
        const rects = await deps.surfaces();
        const checkPoint = (p: Point) => {
          const dip = deps.toDip(p);
          const hit = rects.find(r => inside(dip, r) && (!r.receives || r.receives(p)));
          if (!hit) return;
          const { x, y, width, height, name = 'main' } = hit;
          deps.onBlocked?.({ op, name, boundsDip: { x, y, width, height }, pointDip: { x: dip.x, y: dip.y }, pointPx: { x: p.x, y: p.y } });
          throw refuse(hit);
        };
        points.forEach(checkPoint);
        if (atCursor) {
          const at = await deps.cursor();
          if (at) checkPoint(at);
        }
      }
      if (keyboard && await deps.foregroundIsSelf()) throw refuse();
    },
  };
}
