// 単位 E（コンテンツの窓）の型と IPC。持ち主：単位 E。
// AI が窓を出して説明する。複数出せる。AI が閉じられる。人が手前に固定（pinned）したものは AI が閉じない。
// 画像に線やコメントを書いて AI に渡せる（Pleiad の preview が土台）。
//
// 窓の作り：画面の作業領域を覆う透明な窓（content.html）を 1 枚置き、その中に .b-win を並べる。
// 何も無い所は下の窓へ素通し（content:hit）。星（A の getOrbBounds()）から出て、星へ戻る。

/** 中身の種類。explain＝画像に AI が印を描いて説明、annotate＝人が画像に書き込んで AI に返す、table＝表、markdown＝文書 */
export type ContentKind = 'explain' | 'annotate' | 'table' | 'markdown';

/** 画面の矩形（px） */
export interface Rect { x: number; y: number; width: number; height: number }

/** AI が画像に描く印。座標は画像そのものの px（左上が 0,0） */
export interface ContentMark {
  shape: 'circle' | 'rect' | 'arrow' | 'line' | 'underline';
  x: number;
  y: number;
  /** circle・rect・underline の幅と高さ */
  w?: number;
  h?: number;
  /** arrow・line の終わりの点 */
  x2?: number;
  y2?: number;
  /** 番号の札の横に出す説明（一覧に並ぶ） */
  label?: string;
}

/** 窓に出す画像。src は data: の URL（本体が読み込んで渡す） */
export interface ContentImage {
  src: string;
  /** 画像の px（0 なら窓が測る） */
  w: number;
  h: number;
  /** 見出しに出す名前と大きさ */
  name: string;
  bytes?: number;
}

export interface ContentTable {
  columns: string[];
  rows: (string | number)[][];
  /** 数の列の合計を AI が足す（行を 1 つ足す） */
  sum?: boolean;
  /** いちばん良い列（0 始まり、1 列目は見出し）に印を付ける */
  best?: number;
}

/** モックと同じ中身（デモと画面写しの比べ用） */
export type ContentDemo = 'sales' | 'lp' | 'quotes' | 'notes';

export interface ContentSpec {
  id: string;
  kind: ContentKind;
  title: string;
  image?: ContentImage;
  marks?: ContentMark[];
  table?: ContentTable;
  markdown?: string;
  demo?: ContentDemo;
}

export interface ContentWindowState {
  id: string;
  kind: ContentKind;
  title: string;
  pinned: boolean;
  max: boolean;
  openedBy: 'ai' | 'human';
  openedAt: number;
}

/** 人の書き込み 1 つ（コメント）。位置は画像の割合（0〜1）。点なら w・h は 0 */
export interface AnnotationComment { no: number; text: string; x: number; y: number; w: number; h: number }

/** 人が書き込みを AI に渡す。書き込み（線・四角・番号の札）を重ねた画像は、png（data: URL）か、
 *  rect（透明な窓の中の画像の場所。本体が capturePage で撮る）で渡す */
export interface AnnotationSend {
  id: string;
  png?: string;
  rect?: Rect;
  comments: AnnotationComment[];
  note: string;
  /** 書き込みの数（線・四角・コメントの合計） */
  count: number;
}

export type ContentInvoke = {
  'content:list': { req: void; res: ContentWindowState[] };
  /** 窓の中身（画像を含む）をもらう */
  'content:get': { req: { id: string }; res: ContentSpec | null };
  /** 透明な窓の用意ができた。星の場所（透明な窓の中の px）を返す */
  'content:ready': { req: void; res: { orb: Rect } };
  'content:pin': { req: { id: string; pinned: boolean }; res: void };
  'content:max': { req: { id: string; max: boolean }; res: void };
  /** 人が閉じた（閉じる動きの後） */
  'content:closed': { req: { id: string }; res: void };
  /** 人が書き込みを AI に渡す（本体が PNG を書き、sendTurn に添えて送る） */
  'content:sendAnnotation': { req: AnnotationSend; res: { ok: boolean; turnId?: string } };
  /** マウスが窓の上にあるか（無ければ下の窓へ素通し） */
  'content:hit': { req: { over: boolean }; res: void };
  /** 人が窓を押した（文字を打てるように、透明な窓に焦点を渡す） */
  'content:focus': { req: void; res: void };
  /** ⋮ のコピー：text があれば文字を、無ければ rect（透明な窓の中の px）を撮ってクリップボードへ */
  'content:copy': { req: { id: string; rect?: Rect; text?: string }; res: { ok: boolean } };
  /** 画面写し（ALBIREO_E_SHOTS のとき）：準備ができた合図 */
  'content:shotReady': { req: { name: string }; res: void };
};

export type ContentEvents = {
  'content:changed': ContentWindowState[];
  /** 窓を出す。replace の窓は同時に星へ戻す */
  'content:open': { spec: ContentSpec; pinned: boolean; replace?: string };
  /** AI が閉じる（AI のカーソルが閉じるを押す動きの後に星へ戻す） */
  'content:close': { id: string };
  /** AI が固定した窓を閉じようとした：閉じずに、ピンを指す */
  'content:pinTouch': { id: string };
  /** AI が説明の窓に印を足す */
  'content:draw': { id: string; marks: ContentMark[] };
  /** 星の場所が変わった（透明な窓の中の px） */
  'content:orb': Rect;
  /** 画面写し：この状態にする */
  'content:shot': { name: string; theme: 'light' | 'dark'; lang: 'ja' | 'en' };
};

/** エージェントに渡す道具の名前（単位 E が registerTool で登録し、単位 B が使う） */
export const CONTENT_TOOLS = ['content_open', 'content_close', 'content_list', 'content_draw'] as const;
