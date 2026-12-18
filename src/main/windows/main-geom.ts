// メインの窓の置き場と、ポインターが部品の上にあるかの計算。electron に触れない（tests/unit/main/main-geom.test.ts）。持ち主：単位 A。
export type Rect = { x: number; y: number; width: number; height: number };
export type Point = { x: number; y: number };

/**
 * 作業領域（タスクバーを除いた所）の右下の角に付ける四角。作業領域より大きければ縮める。
 * 中身は窓の右下に付くので、縮めて切れるのは上と左の余白（影・知らせの置き場）から。
 */
export function cornerBounds(wa: Rect, size: { w: number; h: number }): Rect {
  const width = Math.min(size.w, Math.max(0, wa.width));
  const height = Math.min(size.h, Math.max(0, wa.height));
  return { x: wa.x + wa.width - width, y: wa.y + wa.height - height, width, height };
}

/** 2 つの四角の、位置と大きさのずれの最大（DIP） */
export function drift(a: Rect, b: Rect): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width), Math.abs(a.height - b.height));
}

/** 点が四角（pad だけ外へ広げる）の中か */
export function within(p: Point, r: Rect, pad = 0): boolean {
  return p.x >= r.x - pad && p.x < r.x + r.width + pad && p.y >= r.y - pad && p.y < r.y + r.height + pad;
}

// ---------- 自由に動かす星（承認済み 2026-12-18。mockups/albireo-movable-ux.html の ToBe-A） ----------
// 星を好きな所へ動かし、置いた場所で開く向きを反転する。窓（WIN）は大きさを変えずに、星と開いた画面が入る所へ動かす。

/** 寸法（DIP）。中身の寸法は tokens.css・tokens.main.css と同じ */
export const GEOM = {
  /** 透明な窓。幅＝余白 32 ＋ パネル 380 ＋ 影の余白 52。高さ＝余白 24 ＋ パネル 520 ＋ 隙間 12 ＋ 知らせ 56 ＋ 影の余白 68 */
  WIN: { w: 464, h: 680 },
  /** 星（--sz-orb） */
  ORB: 64,
  /** 開いた画面（--sz-panel-w・--sz-panel-h） */
  PANEL: { w: 380, h: 520 },
  /** 定位置の余白（横 --sp-6・縦 --sp-5） */
  MX: 32,
  MY: 24,
  /** 端・四隅に吸い付く帯（余白＋この幅の内で離すと、余白の位置へ吸い付く） */
  ZONE: 24,
  /** 作業領域の端から最低この距離は空けて収める */
  PAD: 8,
  /** 部品の間の隙間（--sp-3） */
  GAP: 12,
  /** 借りる知らせの高さ（.b-toast の目安） */
  TOAST_H: 56,
  /** 隠したときの端のタブ（--sz-etab-w・--sz-etab-h） */
  TAB: { w: 18, h: 56 },
} as const;

/** 開く向き。星が右半分なら左へ、下半分なら上へ（ちょうど真ん中は右下と同じ扱い） */
export type OpenDir = { x: 'left' | 'right'; y: 'up' | 'down' };
/** 保存する角（星がどの角に近いか）。tl＝左上・tr＝右上・bl＝左下・br＝右下 */
export type Corner = 'tl' | 'tr' | 'bl' | 'br';
/** 保存する置き場：画面の id と、近い角からの距離（星の角まで。DIP） */
export type SavedPlace = { display: number; corner: Corner; dx: number; dy: number };
export type DisplayLike = { id: number; workArea: Rect };

const clampN = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
const right = (r: Rect) => r.x + r.width;
const bottom = (r: Rect) => r.y + r.height;

/** 四角の中心が作業領域の右半分・下半分か（ちょうど真ん中は右・下） */
export function quadrant(r: Rect, wa: Rect): { R: boolean; B: boolean } {
  return { R: r.x + r.width / 2 >= wa.x + wa.width / 2, B: r.y + r.height / 2 >= wa.y + wa.height / 2 };
}

/** 星の場所から開く向きを決める */
export function openDir(orb: Rect, wa: Rect): OpenDir {
  const q = quadrant(orb, wa);
  return { x: q.R ? 'left' : 'right', y: q.B ? 'up' : 'down' };
}

/** 作業領域の中へ収める（端から pad 空ける）。大きすぎる四角は左上を合わせる */
export function clampRect(r: Rect, wa: Rect, pad: number = GEOM.PAD): Rect {
  return {
    ...r,
    x: clampN(r.x, wa.x + pad, right(wa) - pad - r.width),
    y: clampN(r.y, wa.y + pad, bottom(wa) - pad - r.height),
  };
}

/** 定位置（作業領域の右下の角から、横 32・縦 24 の所の星） */
export function homeOrb(wa: Rect, size: number = GEOM.ORB): Rect {
  return { x: right(wa) - GEOM.MX - size, y: bottom(wa) - GEOM.MY - size, width: size, height: size };
}

/**
 * 端・四隅への吸い付き（モックの snapA）。左右の端から「余白 32 ＋帯 24」の内なら余白 32 の所へ、
 * 上下の端から「余白 24 ＋帯 24」の内なら余白 24 の所へ。どちらでもなければその場（作業領域の中へ収めるだけ）
 */
export function snapRect(r: Rect, wa: Rect): Rect & { snapped: boolean } {
  let { x, y } = r;
  let snapped = false;
  const dl = r.x - wa.x, dr = right(wa) - right(r), dt = r.y - wa.y, db = bottom(wa) - bottom(r);
  if (dl <= GEOM.MX + GEOM.ZONE) { x = wa.x + GEOM.MX; snapped = true; }
  else if (dr <= GEOM.MX + GEOM.ZONE) { x = right(wa) - GEOM.MX - r.width; snapped = true; }
  if (dt <= GEOM.MY + GEOM.ZONE) { y = wa.y + GEOM.MY; snapped = true; }
  else if (db <= GEOM.MY + GEOM.ZONE) { y = bottom(wa) - GEOM.MY - r.height; snapped = true; }
  return { ...clampRect({ ...r, x, y }, wa), snapped };
}

/** 開いた画面の四角。星の角（開く向きの付け根）に合わせ、作業領域の中へ収める */
export function panelRectFor(orb: Rect, dir: OpenDir, wa: Rect): Rect {
  const { w, h } = GEOM.PANEL;
  const x = dir.x === 'left' ? right(orb) - w : orb.x;
  const y = dir.y === 'up' ? bottom(orb) - h : orb.y;
  return clampRect({ x, y, width: w, height: h }, wa);
}

/** 開いた画面を動かした後、閉じたときの星の場所（開いた画面の中心がある側の角。モックの orbFromPanel） */
export function orbFromPanel(panel: Rect, wa: Rect, size: number = GEOM.ORB): Rect {
  const q = quadrant(panel, wa);
  return { x: q.R ? right(panel) - size : panel.x, y: q.B ? bottom(panel) - size : panel.y, width: size, height: size };
}

/** 決まった向きで、開いた画面の角に星を付ける（開いた画面を引いている間。向きを途中で変えない） */
export function orbAtPanel(panel: Rect, dir: OpenDir, size: number = GEOM.ORB): Rect {
  return { x: dir.x === 'left' ? right(panel) - size : panel.x, y: dir.y === 'up' ? bottom(panel) - size : panel.y, width: size, height: size };
}

/**
 * 窓の置き場と、中身の位置（窓の付け根の辺から測る）。
 * 付け根の辺は、開く向きの反対（左へ開くなら窓の右の辺、上へ開くなら窓の下の辺）。
 * orb・panel は付け根の辺から星・開いた画面までの距離。toastFlip は、開いた画面の上（下）に知らせが入らないとき、窓の端の内側に重ねて出す印
 */
export type WindowLayout = {
  win: Rect;
  dir: OpenDir;
  orb: { x: number; y: number };
  panel: { x: number; y: number };
  toastFlip: boolean;
};

/** 窓を作業領域へ収める。作業領域より大きい窓は縮める（中身は付け根の辺に付くので、切れるのは影の余白から） */
function fitWindow(r: Rect, wa: Rect): Rect {
  const width = Math.min(r.width, Math.max(0, wa.width));
  const height = Math.min(r.height, Math.max(0, wa.height));
  return clampRect({ ...r, width, height }, wa, 0);
}

export function layoutFor(orb: Rect, dir: OpenDir, wa: Rect): WindowLayout {
  const panel = panelRectFor(orb, dir, wa);
  const { w, h } = GEOM.WIN;
  const x = dir.x === 'left' ? Math.max(right(orb), right(panel)) + GEOM.MX - w : Math.min(orb.x, panel.x) - GEOM.MX;
  const y = dir.y === 'up' ? Math.max(bottom(orb), bottom(panel)) + GEOM.MY - h : Math.min(orb.y, panel.y) - GEOM.MY;
  const win = fitWindow({ x, y, width: w, height: h }, wa);
  // 付け根の辺から測る
  const fromX = (r: Rect) => (dir.x === 'left' ? right(win) - right(r) : r.x - win.x);
  const fromY = (r: Rect) => (dir.y === 'up' ? bottom(win) - bottom(r) : r.y - win.y);
  const panelY = fromY(panel);
  return {
    win,
    dir,
    orb: { x: fromX(orb), y: fromY(orb) },
    panel: { x: fromX(panel), y: panelY },
    toastFlip: panelY + GEOM.PANEL.h + GEOM.GAP + GEOM.TOAST_H > win.height,
  };
}

/**
 * 隠したときの窓と端のタブ。タブは星に近い左右の端に付け、縦は星の中心に合わせる。
 * 窓はタブの側の端に付ける（中身は描かないので、窓はタブが入れば足りる）
 */
export function hiddenLayout(orb: Rect, wa: Rect): { win: Rect; side: 'left' | 'right'; tabY: number } {
  const side = quadrant(orb, wa).R ? 'right' : 'left';
  const dir: OpenDir = { x: side === 'right' ? 'left' : 'right', y: openDir(orb, wa).y };
  const base = layoutFor(orb, dir, wa).win;
  const win = fitWindow({ ...base, x: side === 'right' ? right(wa) - base.width : wa.x }, wa);
  const top = clampN(orb.y + orb.height / 2 - GEOM.TAB.h / 2, wa.y + GEOM.PAD, bottom(wa) - GEOM.PAD - GEOM.TAB.h);
  return { win, side, tabY: Math.round(clampN(top - win.y, 0, win.height - GEOM.TAB.h)) };
}

/** 端のタブの四角（画面の座標） */
export function tabRect(h: { win: Rect; side: 'left' | 'right'; tabY: number }): Rect {
  return { x: h.side === 'right' ? right(h.win) - GEOM.TAB.w : h.win.x, y: h.win.y + h.tabY, width: GEOM.TAB.w, height: GEOM.TAB.h };
}

/** 星の場所を、近い角からの距離で覚える形にする */
export function toPlace(orb: Rect, display: DisplayLike): SavedPlace {
  const wa = display.workArea, q = quadrant(orb, wa);
  const corner: Corner = `${q.B ? 'b' : 't'}${q.R ? 'r' : 'l'}` as Corner;
  return {
    display: display.id,
    corner,
    dx: Math.round(q.R ? right(wa) - right(orb) : orb.x - wa.x),
    dy: Math.round(q.B ? bottom(wa) - bottom(orb) : orb.y - wa.y),
  };
}

/**
 * 覚えた置き場から星の場所を戻す。画面が外れていたら主の画面の同じ角へ。
 * 解像度が変わった・作業領域の外になったときは、作業領域の中（端から 8）へ収める
 */
export function fromPlace(place: SavedPlace | undefined, displays: DisplayLike[], primary: DisplayLike, size: number = GEOM.ORB): { orb: Rect; display: DisplayLike } {
  if (!place || !isPlace(place)) return { orb: homeOrb(primary.workArea, size), display: primary };
  const display = displays.find((d) => d.id === place.display) ?? primary;
  const wa = display.workArea;
  const R = place.corner.endsWith('r'), B = place.corner.startsWith('b');
  const x = R ? right(wa) - place.dx - size : wa.x + place.dx;
  const y = B ? bottom(wa) - place.dy - size : wa.y + place.dy;
  return { orb: clampRect({ x, y, width: size, height: size }, wa), display };
}

/** 保存の中身が読める形か（壊れた・古い設定は定位置へ戻す） */
export function isPlace(p: unknown): p is SavedPlace {
  const o = p as SavedPlace | null;
  return !!o && typeof o === 'object' && Number.isFinite(o.display) && ['tl', 'tr', 'bl', 'br'].includes(o.corner)
    && Number.isFinite(o.dx) && Number.isFinite(o.dy);
}

/** 2 つの四角が同じ所か（四捨五入した DIP で） */
export function sameRect(a: Rect, b: Rect): boolean {
  return drift(a, b) < 1;
}
