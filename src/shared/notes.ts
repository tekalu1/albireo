// 議事録（ノートテイカー）の型と IPC。Issue #12。
// 形は Pleiad（OzEngineJP/pleiad）の core/notetaker（Apache-2.0）を土台にし、Albireo の窓の構成に合わせた。
// - 録音は声の隠れ窓（voice.html）が持つ。ノートの窓を閉じても録音は続く。
// - ノートはこの PC の中だけに置く（共有・同期はしない）。要約と AI の参照のときだけ、文字起こしが接続先の AI に送られる。
// - 時刻（at・end）はノートの始まりからのミリ秒。

/** 行の出どころ。mic＝マイク（自分と、同じ部屋の人）、system＝PC の音（オンラインの相手の声）、memo＝人が手で書いたメモ */
export type NoteSource = 'mic' | 'system' | 'memo';

export interface NoteRow {
  /** r1, r2 …（要約の根拠の参照に使う。ノートの中で一意） */
  id: string;
  at: number;
  end: number;
  source: NoteSource;
  /** 話者のキー（speakers のキー）。memo は '' */
  speaker: string;
  text: string;
  /** 声紋の番号（話者分けが取れた発言だけ） */
  vid?: string;
  /** 人が話者を手で直した行（自動の話者分けで上書きしない） */
  fixed?: boolean;
}

export interface NoteSpeaker {
  /** 自動で付ける札（A, B, C …。マイクは「現地 A」、PC の音は「相手 A」と出す）。自分は '' */
  label: string;
  /** 人が付けた名前（そのノートの中だけ） */
  name?: string;
  /** 人が名前を付けた・まとめた・自分にした話者（自動処理で上書きしない） */
  manual?: boolean;
  /** 出どころ（自分の候補を決めるのに使う） */
  source: 'mic' | 'system';
}

export interface NoteSummaryItem {
  text: string;
  /** 根拠の行の id（r1 …） */
  cites: string[];
}

export interface NoteSummary {
  v: 1;
  at: number;
  decisions: NoteSummaryItem[];
  todos: NoteSummaryItem[];
  topics: NoteSummaryItem[];
}

export interface Note {
  v: 1;
  id: string;
  title: string;
  /** 始めた時刻（Date.now()） */
  startedAt: number;
  endedAt?: number;
  /** 録った長さ（一時停止の間は数えない） */
  durationMs: number;
  language: 'ja' | 'en';
  rows: NoteRow[];
  speakers: Record<string, NoteSpeaker>;
  /** 自分の話者のキー */
  me: string;
  summary?: NoteSummary;
  /** 要約に失敗した理由（作り直すまで残す） */
  summaryError?: NoteSummaryError;
  /**
   * 録音を止めたときの自動の要約を見送った理由（人が「要約を作る」を押すまで残す）。
   * long＝文字起こしが 1 回に載せる大きさ（SUMMARY_CHUNK_CHARS）を超えた。分けて何度も呼ぶので、思わぬ課金を避けて人に確かめる
   */
  summarySkipped?: 'long';
}

/** 文字起こしの文字数（メモを含む。要約に送る本文のおおよその大きさ。自動の要約を見送るかの判断と、その知らせに使う） */
export const transcriptChars = (note: Pick<Note, 'rows'>): number => note.rows.reduce((n, r) => n + r.text.trim().length, 0);

export type NoteSummaryError = 'short' | 'empty' | 'noAgent' | 'failed' | 'limit';

/** 一覧の 1 行 */
export interface NoteBrief {
  id: string;
  title: string;
  startedAt: number;
  durationMs: number;
  recording: boolean;
  hasSummary: boolean;
  /** 最初の数行の文（一覧と検索の当たりの表示） */
  preview: string;
}

/**
 * PC の音の状態。on＝録れている、off＝設定で録らない、denied＝画面収録が未許可（macOS）、
 * lost＝途中で途切れた・取れなかった、unsupported＝この OS では録れない
 */
export type SystemAudio = 'on' | 'off' | 'denied' | 'lost' | 'unsupported';

/** 話者分けの状態。loading＝声紋のモデルを用意している、failed＝用意できなかった（文字起こしは続く） */
export type SplitState = 'on' | 'loading' | 'off' | 'failed';

export interface NotesState {
  recording: boolean;
  paused: boolean;
  noteId: string | null;
  title: string;
  /** 録った長さ（一時停止の間は増えない）。描く側は at からの経過を足して刻む */
  elapsedMs: number;
  /** elapsedMs を測った時刻（Date.now()） */
  at: number;
  /** 入力の大きさ 0〜1 */
  level: number;
  system: SystemAudio;
  split: SplitState;
  /** 要約を作っているノート */
  summarizing: string | null;
  /** 無音の知らせを出しているときの、無音の分（15・20・25）。0＝知らせていない（声が戻るか「続ける」で 0 に戻る） */
  silence: number;
}

export type NotesStartResult =
  | { ok: true; id: string }
  | { ok: false; reason: 'busy' | 'mic' | 'stt' };

export type NotesSpeakerOp =
  | { op: 'rename'; key: string; name: string }
  | { op: 'merge'; key: string; into: string }
  | { op: 'me'; key: string };

export type NotesInvoke = {
  'notes:list': { req: { q?: string }; res: NoteBrief[] };
  'notes:get': { req: { id: string }; res: Note | null };
  'notes:state': { req: void; res: NotesState };
  'notes:start': { req: { title?: string }; res: NotesStartResult };
  'notes:pause': { req: void; res: NotesState };
  'notes:resume': { req: void; res: NotesState };
  'notes:stop': { req: void; res: NotesState };
  /** 無音の知らせに「続ける」と答える（無音の長さを数え直す） */
  'notes:keep': { req: void; res: NotesState };
  /** ノートの窓を開く（id が無ければ録音中のノート、それも無ければ一覧） */
  'notes:open': { req: { id?: string }; res: void };
  'notes:rename': { req: { id: string; title: string }; res: Note | null };
  'notes:speaker': { req: { id: string } & NotesSpeakerOp; res: Note | null };
  /** メモを今の時刻（録音中）か末尾に入れる */
  'notes:memo': { req: { id: string; text: string }; res: Note | null };
  'notes:summarize': { req: { id: string }; res: { ok: true } | { ok: false; reason: NoteSummaryError } };
  'notes:markdown': { req: { id: string }; res: string };
  /** 保存の窓を出して Markdown を書く */
  'notes:saveMarkdown': { req: { id: string }; res: { ok: boolean } };
  'notes:delete': { req: { id: string }; res: void };
  /** ノートの窓の最前面（ピン留め） */
  'notes:pin': { req: { on: boolean }; res: boolean };
  /** ノートの窓の幅（wide＝2 ペイン、narrow＝1 ペインのタブ） */
  'notes:layout': { req: { wide: boolean }; res: void };
  'notes:close': { req: void; res: void };
  // ---- 声の隠れ窓だけが使う ----
  /** 録った音（16 kHz・s16le・モノラル）。mic と system は同じ長さ（足りない方は無音で埋める） */
  'notes:frames': { req: { epoch: number; mic: Uint8Array; system?: Uint8Array; level: number }; res: void };
  /** 録音の入口の状態（マイクが開けなかった・PC の音が取れた / 途切れた） */
  'notes:captureState': { req: { epoch: number; mic: 'on' | 'failed'; system: SystemAudio }; res: void };
  /** getDisplayMedia の直前に呼ぶ（本体がこの後の数秒だけ PC の音の求めに答える） */
  'notes:armSystem': { req: void; res: boolean };
};

export type NotesEvents = {
  'notes:state': NotesState;
  /** ノートが変わった（文字起こし・話者・要約・題）。一覧も読み直す */
  'notes:changed': { id: string; note: Note | null };
  /** 知らせ（無音が続いたので録音を自動で止めた） */
  'notes:notice': { id: string; kind: 'silenceStop'; minutes: number };
  /** 話している途中の文（確定前） */
  'notes:partial': { id: string; source: 'mic' | 'system'; text: string } | null;
  /** 声の隠れ窓へ：録音の入口を開く・閉じる */
  'notes:capture': { epoch: number; on: boolean; paused: boolean; micId?: string; system: boolean };
  /** ノートの窓へ：見せるノート */
  'notes:show': { id: string | null };
};
