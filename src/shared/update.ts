// 自動更新（electron-updater）。状態と操作（確かめる・ダウンロード・入れて再起動・待つのをやめる）の IPC。
// 新しい版は裏で自動で確かめてダウンロードし、準備できたときだけ画面に［再起動して更新］を出す（1 クリック）。
// AI が作業中なら作業の終わりを待って自動で再起動する（待っている間は取り消せる）。勝手には再起動しない。
// 開発中（未パッケージ）や app-update.yml が無いときは何もしない（enabled: false）。
// 署名のない Mac では electron-updater で入れられないので、mode: 'page' でダウンロードのページを開く。

/** 更新の状態。none=新しい版はない・available=ある・downloading=ダウンロード中・ready=準備できた（入れて再起動できる）・error=失敗 */
export type UpdatePhase = 'none' | 'available' | 'downloading' | 'ready' | 'error';

/** 新しい版の入れ方。auto=アプリの中で入れて再起動（Windows と署名した Mac）・page=ダウンロードのページを開く（署名のない Mac） */
export type UpdateMode = 'auto' | 'page';

export interface UpdateState {
  phase: UpdatePhase;
  /** 今の版 */
  current: string;
  /** 見つかった新しい版（無ければ null） */
  version: string | null;
  /** ダウンロードの進み（0〜100。downloading のときだけ。ほかは null） */
  percent: number | null;
  /** 失敗の理由（i18n のキー。error のときだけ。ほかは null） */
  error: 'update.error.check' | 'update.error.download' | null;
  /** 更新を確かめられる状態か（配布版で app-update.yml があるとき、または page の配布版） */
  enabled: boolean;
  mode: UpdateMode;
  /** 利用者が入れて再起動を押したが、AI の作業の終わりを待っている（取り消せる） */
  waiting: boolean;
  /** 再起動に入った（画面は「再起動しています…」を出し、キャラを休ませる） */
  restarting: boolean;
  /** 手動で再起動したあとも版が上がっていない */
  restartFailed?: boolean;
  /** 更新した直後の起動でだけ入る版（「{版} にアップデートしました」の字幕を 1 回出す。見たら null になる） */
  updated: string | null;
  /**
   * 新しい版で変わること（今の版より新しく、見つかった版までの版。新しい順）。
   * 本体が新しい版を見つけたとき、その版の Release の添付 release-notes.json を 1 回読んで作る。
   * まだ読んでいなければ undefined、読めなければ null（設定のアップデートの画面は「ページで見る」を出す）
   */
  notes?: Release[] | null;
  /** 最後に更新する前の版（<userData>/update.json に残す。次に更新するまで「{版} で変わったこと」を出すのに使う。無ければ null） */
  lastFrom?: string | null;
}

/** リリースノートの種類（更新の前に・新しくできること・よくなったこと・直したこと） */
export type ReleaseKind = 'notice' | 'new' | 'better' | 'fix';

/** 1 つの版のリリースノート（releases/<版>.json と同じ形。visible:false は使う人に見える変更が無い版） */
export interface Release {
  version: string;
  /** YYYY-MM-DD */
  date: string;
  visible?: false;
  title?: { ja: string; en: string };
  sections?: { kind: ReleaseKind; items: { ja: string; en: string }[] }[];
}

export type UpdateInvoke = {
  /** 今の状態を読む */
  'update:state': { req: void; res: UpdateState };
  /** 新しい版を確かめる。見つかれば裏でダウンロードを始める（page ではダウンロードのページを開ける状態にするだけ） */
  'update:check': { req: void; res: UpdateState };
  /** 見つかった版をダウンロードする（available のときだけ。ふだんは check のあと本体が自動で呼ぶ） */
  'update:download': { req: void; res: UpdateState };
  /**
   * 入れて再起動する（ready のときだけ。利用者の 1 クリックで呼ぶ）。
   * AI が作業中なら待ちに入り、作業が終わったら本体が再起動する。page ではダウンロードのページを開く
   */
  'update:install': { req: void; res: void };
  /** 作業の終わりを待つのをやめる（ready に戻る） */
  'update:cancel': { req: void; res: UpdateState };
  /** 更新後の字幕を見た（次の起動で繰り返さない） */
  'update:seen': { req: void; res: UpdateState };
  /** リリースノートの Web のページを開く（新しい版があればその版の Release、無ければ Release の一覧） */
  'update:notesPage': { req: void; res: void };
};

export type UpdateEvents = {
  /** 状態が変わった（全部の窓へ流す） */
  'update:state': UpdateState;
};
