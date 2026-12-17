// 単位 A（メインの画面）と親の共通：アプリ全体の状態と窓の出し入れ。
// 持ち主：単位 A。ほかの単位は読むだけ（足すときは A に頼むか、plan.md の「共通の変更」の手順で）。

/** キャラの状態（foundation/character.js の STATES と同じ並び） */
export type CharacterState = 'on' | 'off' | 'listening' | 'thinking' | 'speaking' | 'operating' | 'muted';

/** AI がいまどこを触っているか（場所の札。main/desk.html の WHERE） */
export type OperatingWhere = 'browser' | 'app' | 'mouse'
  /** fill_secret でログイン情報を入れている（承認済み 2026-12-17 の 03-login。札は「ログインする」） */
  | 'login'
  /** 人にログイン情報の入力を頼んで待っている（03-login。札は「ログイン情報の入力待ち」） */
  | 'loginWait'
  /** ロボットの確認を人に渡して待っている（04-captcha。札は「ブラウザーの操作待ち」） */
  | 'handoff'
  | null;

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
  /**
   * メインの窓は大きさを変えない透明な窓で、何も無い所はクリックを下の窓へ通す。
   * 画面がポインターの下に星・吹き出し・パネル・知らせがあるかを測り、on=true の間だけクリックを受ける
   */
  'win:hit': { req: { on: boolean }; res: void };
  /** 窓の中のキャラの四角（星か、開いた画面のキャラ）。E が getOrbBounds() で窓の出どころに使う */
  'win:orbRect': { req: { x: number; y: number; width: number; height: number } | null; res: void };
  /** キャラを押して ON/OFF（OFF はマイクも止まる：Q-01）。本体は OFF の間 app:state を off にして流す */
  'app:setOff': { req: { off: boolean }; res: void };
  /** 星の右クリック：トレイと同じメニュー（パネル・設定・マイク・終了）を出す */
  'win:menu': { req: void; res: void };
  /** メニューの文言のために、マイクと ON/OFF の今を本体へ知らせる */
  'win:menuState': { req: { muted: boolean; off: boolean }; res: void };
};

export type AppEvents = {
  /** 全体の状態が変わった（エージェント・声・PC 操作の結果を本体がまとめて流す。キャラと入力の縁の光はこれで動く） */
  /**
   * title：いま走っている道具に AI が付けた title（作業中の札の文。承認済み 2026-12-17 の 01-activity）。
   * 無いときは札の文を替えない（前の文を残す。前の文も無ければ where の決まった文言）
   */
  'app:state': { state: CharacterState; where: OperatingWhere; title?: string };
  'win:mainMode': { mode: MainWindowMode };
  /**
   * コンテンツの窓（E）が星から出る・星へ戻る。星（開いていればキャラ）がふくらみ、出ている間は窓のほうを見る。
   * left：戻った後に残っている窓の数（0 なら前を向き直す）
   */
  'win:contentFx': { kind: 'emerge' | 'retract'; left: number };
  /** オンボーディングが終わって本物の星に渡った。星の横の吹き出しで挨拶する（again：2 回目のとき） */
  'win:greet': { again: boolean };
  /** トレイ・星のメニューで選ばれた、画面が持つ操作（マイクを切る・入れる） */
  'win:menuAction': { action: 'mic' };
};
