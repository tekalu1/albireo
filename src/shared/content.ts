// 単位 E（コンテンツの窓）の型と IPC。持ち主：単位 E。
// AI が窓を出して説明する。複数出せる。AI が閉じられる。人が手前に固定（pinned）したものは AI が閉じない。
// 画像に線やコメントを書いて AI に渡せる（Pleiad の新しい preview が土台）。

export type ContentKind = 'image' | 'markdown' | 'web' | 'file';

export interface ContentWindowSpec {
  id: string;
  kind: ContentKind;
  title: string;
  /** image / file はパス、web は URL、markdown は本文 */
  source: string;
}

export interface ContentWindowState extends ContentWindowSpec {
  pinned: boolean;
  openedBy: 'ai' | 'human';
}

/** 人が書いた線とコメント。AI に渡すときは、書き込みを重ねた画像と、コメントの文の両方 */
export interface Annotation {
  windowId: string;
  /** 線を重ねた PNG のパス（本体が一時フォルダーに書く） */
  imagePath: string;
  comments: { x: number; y: number; text: string }[];
}

export type ContentInvoke = {
  'content:list': { req: void; res: ContentWindowState[] };
  'content:pin': { req: { id: string; pinned: boolean }; res: void };
  'content:close': { req: { id: string }; res: void };
  /** 人が書き込みを AI に渡す（本体が agent:send に添えて送る） */
  'content:sendAnnotation': { req: Annotation & { text?: string }; res: void };
  /** 窓が自分の中身をもらう */
  'content:get': { req: { id: string }; res: ContentWindowState | null };
};

export type ContentEvents = {
  'content:changed': ContentWindowState[];
};

/** エージェントに渡す道具の名前（単位 B が道具として出し、単位 E が中身を作る） */
export const CONTENT_TOOLS = ['content_open', 'content_close', 'content_list'] as const;
