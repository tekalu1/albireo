// 星へドロップした添付（ファイル・画像・選択したテキスト）の型と IPC。持ち主：単位 A（メインの窓）。
// ドロップは画面が受け取り、本体が写しと一覧を持つ。送るのは文字・声のどちらの頼みも通る content/pleiad-host.ts の sendWithNotes。
// 送った添付（used）は返事を片付けるまで（星だけなら字幕が消えるまで、パネルなら次の頼みまで）回り、
// 片付けたとき（画面の attach:release）か新しい頼みを送ったときに空になって、画面の惑星は星へ戻って消える。
export type AttachKind = 'image' | 'file' | 'text';

/** 画面に出す添付 1 件（写しのパスや本文は本体の中だけに置く） */
export interface AttachItem {
  id: string;
  kind: AttachKind;
  /** ファイル名。選択したテキストは「選択したテキスト」 */
  name: string;
  /** 文字数（text）またはバイト数（image・file） */
  size?: number;
  /** 画像の縮み絵（data: の URL）。本体がドロップを受けたとき（macOS）に入れる。画面が自分でドロップを受けたときは画面が持つ */
  thumb?: string;
}

export type AttachRejectionReason = 'tooMany' | 'tooLarge' | 'unreadable';
export interface AttachRejection { name: string; reason: AttachRejectionReason }

/** 画面が星へのドロップから作る 1 件。id は画面が決め、画像の縮み絵と結び付ける */
export interface AttachAddReq {
  files: { id: string; path: string }[];
  texts: { id: string; text: string }[];
}

/** まだ送っていない添付（pending）と、いま走っている頼みに付いた添付（used） */
export interface AttachState {
  pending: AttachItem[];
  used: AttachItem[];
}

/** 1 回に受け付ける添付の数（これから送る分と、走っている頼みに付いた分を合わせて） */
export const ATTACH_ITEM_LIMIT = 10;
/** 1 ファイルの大きさの上限 */
export const ATTACH_FILE_BYTES = 25 * 1024 * 1024;
/** 選択したテキストを本文に添える長さの上限（超えた分は先頭だけを渡す） */
export const ATTACH_TEXT_CHARS = 50_000;
/** 星の中心からこの距離（DIP = CSS px）までなら落とせる（星の絵と軌道を含む） */
export const ATTACH_DROP_RADIUS = 64;

export type AttachInvoke = {
  'attach:add': { req: AttachAddReq; res: { items: AttachItem[]; rejected: AttachRejection[] } };
  'attach:remove': { req: { id: string }; res: void };
  'attach:list': { req: void; res: AttachState };
  /** 返事を片付けた（字幕が消えた）。送った添付（used）の惑星を星へ戻す */
  'attach:release': { req: void; res: void };
};

export type AttachEvents = {
  /** 添付が変わった（ドロップ・外す・送った・頼みが終わった） */
  'attach:changed': AttachState;
  /** ほかのアプリから引いてきているもの（macOS は本体が見る）が、落とせる場所の上にあるか */
  'attach:drag': { hot: 'orb' | 'panel' | null };
  /** 本体が受けたドロップで受け取れなかったもの（上限など） */
  'attach:rejected': AttachRejection[];
};
