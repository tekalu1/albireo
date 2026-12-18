// 単位 E（コンテンツの窓）の型と IPC。持ち主：単位 E。
// AI が窓を出して説明する。見た目・動き・操作は Pleiad のプレビュー（src/pleiad/ の写し）そのもの。
// 窓は Pleiad の desktop/preview-windows.cjs が作る（1 枚の窓に複数のタブ。ピン無しの窓は 1 枚、ピン付きは残す）。
// Albireo につなぐ所は src/main/content/pleiad-host.ts（main）と src/renderer/pleiad-adapter/（画面）の 2 か所だけ。
import type { AgentInvoke } from './agent';

/** 中身の種類。explain・annotate＝画像（どちらも Pleiad のプレビューで印とコメントを書ける）、table＝表、markdown＝文書、html＝HTML、file＝PC のファイル */
export type ContentKind = 'explain' | 'annotate' | 'table' | 'markdown' | 'html' | 'file';

/** AI が画像に描く印。座標は画像そのものの px（左上が 0,0）。0〜1 なら画像の割合 */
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
  /** 番号の札の横に出す説明 */
  label?: string;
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

/**
 * 頼みに付けて送ったもの（頼みの行の縮み絵。押すとコンテンツの窓に出し直す）。
 * annotation＝Pleiad のプレビューで描いた線とコメントの PNG、image・file・text＝星へドロップした添付
 */
export type SentKind = 'annotation' | 'image' | 'file' | 'text';
export interface SentPicture {
  /** userData に残した写し（線とコメントの番号を焼き込んだ PNG、ドロップしたファイル、選択したテキストの .txt） */
  path: string;
  name: string;
  /** 縮み絵（data: の URL）。画像以外は無い（画面は種類のアイコンを出す） */
  thumb?: string;
  kind?: SentKind;
  /** その絵に付いたコメントの数（0 は線だけ。annotation のときだけ使う） */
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
