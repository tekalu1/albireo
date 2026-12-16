// 単位 A（メインの画面）と親の共通：アプリ全体の状態と窓の出し入れ。
// 持ち主：単位 A。ほかの単位は読むだけ（足すときは A に頼むか、plan.md の「共通の変更」の手順で）。

/** キャラの状態（foundation/character.js の STATES と同じ並び） */
export type CharacterState = 'on' | 'off' | 'listening' | 'thinking' | 'speaking' | 'operating' | 'muted';

/** AI がいまどこを触っているか（場所の札。main/desk.html の WHERE） */
export type OperatingWhere = 'browser' | 'app' | 'mouse' | null;

/** 案 A の窓の形：角の星（orb）か、開いたメインの画面（panel） */
export type MainWindowMode = 'orb' | 'panel';

export type AppInvoke = {
  'app:info': { req: void; res: { version: string; platform: NodeJS.Platform; userData: string } };
  /** 案 A：星 ⇔ メインの画面。本体が窓の大きさと位置を変える */
  'win:setMainMode': { req: { mode: MainWindowMode }; res: void };
  /** 設定・オンボーディングの窓を開く */
  'win:open': { req: { page: 'settings' | 'onboarding' }; res: void };
  /** 自分の窓を閉じる */
  'win:close': { req: void; res: void };
};

export type AppEvents = {
  /** 全体の状態が変わった（エージェント・声・PC 操作の結果を本体がまとめて流す。キャラと入力の縁の光はこれで動く） */
  'app:state': { state: CharacterState; where: OperatingWhere };
  'win:mainMode': { mode: MainWindowMode };
};
