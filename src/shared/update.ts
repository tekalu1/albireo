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
  /** 更新した直後の起動でだけ入る版（「{版} にアップデートしました」の字幕を 1 回出す。見たら null になる） */
  updated: string | null;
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
};

export type UpdateEvents = {
  /** 状態が変わった（全部の窓へ流す） */
  'update:state': UpdateState;
};
