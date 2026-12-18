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
  'win:hit': { req: { on: boolean; stop?: boolean }; res: void };
  /** 窓の中のキャラの四角（星か、開いた画面のキャラ）。E が getOrbBounds() で窓の出どころに使う */
  'win:orbRect': { req: { x: number; y: number; width: number; height: number } | null; res: void };
  /**
   * 本体の問い合わせ（win:partsAsk）への答え。窓の中の、いま見えている部品（星・吹き出し・知らせ・開いた画面・端のタブなど、
   * ポインターを受ける部品）の四角（窓の座標・DIP）。本体が AI の座標操作を断る判定（Albireo 自身の見えている UI の上の点）にだけ使う。
   * 送り続けない（待機中は何も測らない・送らない）
   */
  'win:parts': { req: { id: number; rects: { name: string; x: number; y: number; width: number; height: number }[] }; res: void };
  /** キャラを押して ON/OFF（OFF はマイクも止まる：Q-01）。本体は OFF の間 app:state を off にして流す */
  'app:setOff': { req: { off: boolean }; res: void };
  /** 星の右クリック：トレイと同じメニュー（パネル・設定・マイク・終了）を出す */
  'win:menu': { req: void; res: void };
  /** メニューの文言のために、マイクと ON/OFF の今を本体へ知らせる */
  'win:menuState': { req: { muted: boolean; off: boolean }; res: void };
  /**
   * 星・開いた画面の見出しを引いて動かす（承認済み 2026-12-18）。x・y は画面の座標（DIP。PointerEvent の screenX・screenY）。
   * start で掴み、move で窓ごと動かし、end で端・四隅へ吸い付けて置き場を覚える。cancel は掴む前に戻す
   */
  'win:drag': { req: { phase: 'start' | 'move' | 'end' | 'cancel'; kind: 'orb' | 'panel'; x: number; y: number }; res: void };
  /** 焦点のある星を矢印キーで動かす（dx・dy は DIP） */
  'win:nudge': { req: { dx: number; dy: number }; res: void };
  /** 置き場の操作：home＝元の位置に戻す・hide＝一時的に隠す・show＝隠したのを戻す */
  'win:place': { req: { action: 'home' | 'hide' | 'show' }; res: void };
  /** 開いた画面のピン留め（最前面に置く）。Albireo を終えるまで覚える（保存しない） */
  'win:pin': { req: { on: boolean }; res: void };
  /** 入力欄に書きかけがあるか（ほかのアプリを押したとき、畳まずに後ろへ回す） */
  'win:draft': { req: { on: boolean }; res: void };
  /** いまの置き場（画面の最初の 1 回。以降は win:layout で届く） */
  'win:layout': { req: void; res: MainLayout };
};

/**
 * メインの窓の中の置き場（承認済み 2026-12-18）。x・y は開く向き：left なら窓の右の辺から、right なら左の辺から測る。
 * orb・panel は付け根の辺から星・開いた画面までの距離（CSS px）。toastFlip：開いた画面の反対の側へ知らせを出す。
 * hidden：隠している（端のタブだけ。side はタブの側、tabY は窓の上からの位置）
 */
export type MainLayout = {
  dir: { x: 'left' | 'right'; y: 'up' | 'down' };
  orb: { x: number; y: number };
  panel: { x: number; y: number };
  toastFlip: boolean;
  hidden: null | { side: 'left' | 'right'; tabY: number };
  pinned: boolean;
  /** 引いている途中（吸い付く前） */
  dragging: boolean;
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
  /** 声の「休んで」などで休ませる（画面が setOff(true) を行う。待機中のときだけ本体が流す） */
  'app:sleep': { from: 'voice' };
  /** メインの窓の中の置き場が変わった（動かした・向きが替わった・隠した） */
  'win:layout': MainLayout;
  /** 本体が AI の座標操作を断るか決める前に、いま見えている部品の四角を聞く（答えは invoke の win:parts。id で対応づける） */
  'win:partsAsk': { id: number };
};
