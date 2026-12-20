// 単位 E（コンテンツの窓）の型と IPC。持ち主：単位 E。
// AI が窓を出して説明する。見た目・動き・操作は Pleiad のプレビュー（src/pleiad/ の写し）そのもの。
// 窓は Pleiad の desktop/preview-windows.cjs が作る（1 枚の窓に複数のタブ。ピン無しの窓は 1 枚、ピン付きは残す）。
// Albireo につなぐ所は src/main/content/pleiad-host.ts（main）と src/renderer/pleiad-adapter/（画面）の 2 か所だけ。
import type { AgentInvoke } from './agent';

/** 中身の種類。explain・annotate＝画像（どちらも Pleiad のプレビューで印とコメントを書ける）、table＝表、markdown＝文書、html＝HTML、file＝PC のファイル */
export type ContentKind = 'explain' | 'annotate' | 'table' | 'markdown' | 'html' | 'file';

/** AI の印の色（Pleiad の web/ui/preview/ink.ts の INK_COLORS と同じ 8 色。ink は文字の色） */
export const MARK_COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'ink'] as const;
export type MarkColor = typeof MARK_COLORS[number];
// point は線を描かず、話しながら指す先だけ（[[point:N]]）
export const MARK_SHAPES = ['circle', 'rect', 'arrow', 'line', 'underline', 'pencil', 'comment', 'point'] as const;
export type MarkShape = typeof MARK_SHAPES[number];

/**
 * AI が窓に描く印（画像・コード・Markdown・表・HTML のどれにも描ける）。人の書き込み（Pleiad の ink.ts・comments.ts）とは別の層で、AI には送り返さない。
 * 置き場所（アンカー）は、ずれにくいものを 1 つ選ぶ:
 *  - line（と endLine）: コード・テキストの行（1 始まり）。表は CSV の行（1 行目が見出し）
 *  - selector: CSS セレクター（Markdown・表・HTML）。targetText: その語句を含む最初の所
 *  - x・y（w・h・x2・y2・points）: 座標。0〜1 は割合、1 より大きいと px。
 *    アンカーが行・要素のときは、その行・要素の箱の中の位置（省けば箱そのもの）。アンカーが無いときは画像・文書の全体の中の位置
 */
export interface ContentMark {
  shape: MarkShape;
  /** 既定は red */
  color?: MarkColor;
  x?: number;
  y?: number;
  /** circle・rect・underline の幅と高さ */
  w?: number;
  h?: number;
  /** arrow・line の終わりの点 */
  x2?: number;
  y2?: number;
  /** pencil の点の列（[x, y]。座標の決まりは x・y と同じ） */
  points?: [number, number][];
  /** コード・テキストの行（1 始まり） */
  line?: number;
  /** 範囲の終わりの行（省くと line の 1 行） */
  endLine?: number;
  selector?: string;
  targetText?: string;
  /** 番号の札の横（comment は札そのもの）に出す短い説明 */
  label?: string;
}

/** ステップ解説の進み具合（例 2 / 4 · トークン検証ロジック） */
export interface ContentStep {
  current: number;
  total: number;
  title?: string;
}

/** content_draw の描き方。append＝足す（既定）、replace＝前の印を消して描く、clear＝全部消す */
export type ContentDrawMode = 'replace' | 'append' | 'clear';

/** ページ（タブの中）へ届ける AI の層の中身（main の api/content と、pleiad:page-command の ai-marks） */
export interface ContentAiState {
  marks: ContentMark[];
  step: ContentStep | null;
  /** 描くたびに増える番号（同じものを 2 度受けても 1 度だけ動かす） */
  seq: number;
  /** 描いた後で、その印まで送るか */
  scroll: boolean;
  /** 新しく描いた最初の印の番号（marks の添字。送る先） */
  focusIndex: number;
  /** 話している箇所の印の番号（[[point:N]] の N。印に出ている番号＝comment を除いた順。null・省略は指していない） */
  activeIndex?: number | null;
  /** 指すたびに増える番号（指した印が見えない所にあれば、新しく指した時に 1 度だけ送る） */
  pointSeq?: number;
}

export interface ContentTable {
  columns: string[];
  rows: (string | number)[][];
  /** 数の列の合計を AI が足す（行を 1 つ足す） */
  sum?: boolean;
}

export interface ContentWindowState {
  id: string;
  kind: ContentKind;
  title: string;
  /** 人がピンを付けた窓に入っている（AI は閉じない） */
  pinned: boolean;
  openedAt: number;
  /** ステップ解説の進み具合（content_draw の step） */
  step?: ContentStep;
  /** 直近に指した所の要約（例 line 42-50・「トークン検証」）。割り込みの質問の後で戻る所 */
  focus?: string;
}

/**
 * 主の窓が写す、プレビューのコメントと書き込みの下書き（Pleiad の chat-delivery.mjs が送る時に写すものと同じ）。
 * notes は web/ui/preview/comments.ts の PvComment（縮み絵を除く）。pictures は chat-annotations.mjs の annotatePictures が作った PNG。
 * sent は送った後に消す分の番号。写し（コメントの id とえんぴつの書き込み）は主の窓が持つ（Pleiad の inkClearSent は写したときと同じ参照の物だけを消すため）。
 */
export interface ContentNotes {
  notes: Record<string, unknown>[];
  /** id は絵の鍵（chat:<窓の id>:image:<番号>） */
  /** thumb は線の周りを切り出した縮み絵（頼みの行に出す。承認済みモック 05-annotation の 05-4） */
  pictures: { id: string; name: string; png: Uint8Array; thumb?: Uint8Array; commentIds: string[] }[];
  sent: { token: number };
}

/** 頼みに付けて送った絵（頼みの行の縮み絵。押すとコンテンツの窓に出し直す） */
export interface SentPicture {
  /** userData に残した、線とコメントの番号を焼き込んだ PNG */
  path: string;
  name: string;
  /** 縮み絵（data: の URL） */
  thumb: string;
  /** その絵に付いたコメントの数（0 は線だけ） */
  comments: number;
}

export type ContentInvoke = {
  'content:list': { req: void; res: ContentWindowState[] };
  /** 主の窓が、今のコメントと書き込みの下書きを知らせる（変わるたび） */
  'content:notes': { req: ContentNotes; res: void };
  /** 主の窓の入力欄から送る。コメントと書き込みがあれば Pleiad と同じ形で本文と添付に足して agent:send と同じく送る */
  'content:send': { req: AgentInvoke['agent:send']['req']; res: AgentInvoke['agent:send']['res'] };
  /** コメントの束から開き直す（Pleiad の pleiad-chat-reopen に当たる。そのタブを窓で前に出す） */
  'content:reveal': { req: { id: string }; res: void };
  /** 頼みの行の縮み絵を押した。送った絵をコンテンツの窓に出し直す（05-1 の B） */
  'content:openSent': { req: { path: string; name: string }; res: void };
};

export type ContentEvents = {
  /** 送ったコメントと書き込みを主の窓の下書きから消す（Pleiad の previewComments.clearSent） */
  'content:notesSent': ContentNotes['sent'];
  /** 頼みを送った。その頼みで送った絵（無ければ空。頼みの行の縮み絵を替える） */
  'content:sent': { pictures: SentPicture[] };
  /** 窓の中身が変わった（AI が印を足した）。主の窓が BroadcastChannel でページへ伝える */
  'content:changed': { id: string };
};

/** エージェントに渡す道具の名前（単位 E が registerTool で登録し、単位 B が使う） */
export const CONTENT_TOOLS = ['content_open', 'content_close', 'content_list', 'content_draw'] as const;
