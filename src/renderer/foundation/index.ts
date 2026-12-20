// UI の土台の入口。どの窓のエントリーでも最初にこれを import する。
// 中身はモックの写し。
// - tokens.css：色・大きさ・時間・ばねのトークン（生の値を書いてよいのは tokens*.css だけ。tools/lint-ui.py が止める）
// - parts.css / parts.js：共通部品と動き（window.Albireo.ui）
// - character.js：WebGL2 のキャラ（window.Albireo.createCharacter）
// - i18n.js：辞書（window.Albireo.i18n。日本語が正本）
// import の順が大事：motion-global → i18n → parts → character（ES modules は書いた順に評価される）
import './motion-global';
import './tokens.css';
import './tokens.looks.css';
import './tokens.parts.css';
import './parts.css';
import './i18n.js';
import './parts.js';
import './character.js';

/** キャラの話す調子（character.js の TONES） */
export type CharacterTone = 'normal' | 'highlight' | 'alert' | 'await';

export type CharacterHandle = {
  setState(s: string): void;
  setLevel(v: number): void;
  setMic(v: number): void;
  /** 見る向き（-1〜1）。操作・話す・待機の間はその向きを向き、clearLook()・setLook(null, null) まで覚えておく */
  setLook(x: number | null, y: number | null): void;
  /** 明示の向きをやめ、状態の既定の向きへ滑らかに戻す */
  clearLook(): void;
  /** 話す調子（非言語表現）。状態の見た目の上に重ねる。highlight・alert に入るときは 1 回だけ弾む・身震いする */
  setTone(tone: CharacterTone): void;
  /** 重要な結論の弾み（1 回だけ） */
  triggerBurst(): void;
  /** 注意の身震い（1 回だけ） */
  triggerShiver(): void;
  /** 人が話し終えてからの区切り待ち（0〜1。12 時から時計回りに伸びる外周の弧）。null・-1 で消す */
  setCountdown(v: number | null): void;
  /** 色（--art-*）を読み直す。body の data-look などで色が変わったときに呼ぶ */
  refreshTheme(): void;
  /** 動きを減らす（設定の character.reduceMotion。OS の視差効果を減らす設定とも合わせて効く） */
  setReduce(on: boolean): void;
  destroy(): void;
};

export interface AlbireoUi {
  mount(scope?: ParentNode): void;
  shine(el: Element): { set(o: Record<string, unknown>): void; speed(v: number): void; stop(): void };
  caption(el: Element, text: string, o?: { who?: 'ai' | 'human'; live?: boolean }): { push(i: number): void; light(i: number): void; all(): void };
  clearCaption(el: Element): Promise<void>;
  /** 中で送れる欄：細い棒（.ui-scroll）と、下に続きがあるときの下端のフェード */
  scrollArea(el: HTMLElement): { update(): void; off(): void };
  sfx(name: string): void;
  swapIcon(btn: Element, name: string): void;
  move(el: Element, kf: Record<string, unknown>, kind?: string, fade?: string): Promise<unknown>;
  show(el: Element, o?: Record<string, unknown>): Promise<unknown>;
  hide(el: Element, o?: Record<string, unknown>): Promise<unknown>;
  num(name: string): number;
  sec(name: string): number;
  reduce: boolean;
  [k: string]: any;
}

export interface AlbireoGlobal {
  ui: AlbireoUi;
  i18n: { t(k: string): string; apply(scope?: ParentNode): void; setLang(l: 'ja' | 'en'): void; add(d: Record<string, Record<string, string>>): void; lang: string };
  createCharacter(canvas: HTMLCanvasElement, opts?: { state?: string; pointerTarget?: Element; interactive?: boolean; reduce?: boolean; edgeFade?: boolean }): CharacterHandle;
  STATES: string[];
}

export const Albireo = (): AlbireoGlobal => (window as any).Albireo as AlbireoGlobal;
