// 自動更新の土台（electron-updater）。状態と 3 つの操作（確かめる・ダウンロード・入れて再起動）の IPC だけ。
// 画面（どこに出すか）は別の担当。自動ではダウンロードしない・勝手に再起動しない（利用者の 1 クリックで入れる）。
// 開発中（未パッケージ）や app-update.yml が無いときは何もしない（enabled: false）。

/** 更新の状態。none=新しい版はない・available=ある・downloading=ダウンロード中・ready=準備できた（入れて再起動できる）・error=失敗 */
export type UpdatePhase = 'none' | 'available' | 'downloading' | 'ready' | 'error';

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
  /** 更新を確かめられる状態か（配布版で app-update.yml があるときだけ true） */
  enabled: boolean;
}

export type UpdateInvoke = {
  /** 今の状態を読む */
  'update:state': { req: void; res: UpdateState };
  /** 新しい版を確かめる（見つかっても自動ではダウンロードしない） */
  'update:check': { req: void; res: UpdateState };
  /** 見つかった版をダウンロードする（available のときだけ） */
  'update:download': { req: void; res: UpdateState };
  /** ダウンロードした版を入れて再起動する（ready のときだけ。利用者の 1 クリックで呼ぶ） */
  'update:install': { req: void; res: void };
};

export type UpdateEvents = {
  /** 状態が変わった（全部の窓へ流す） */
  'update:state': UpdateState;
};
