// 話している箇所に合わせて印を指す（[[point:N]]。@shared/speech-tone）。
// 指す先は、直前に印を書いた所（画面の一時ホワイトボード＝screen、プレビューのタブ＝c1 など）。印に対象が書いてあればそちら。
// 時計は読み上げ（voice/reply.ts の pointing。その文が鳴り始めた時）。声で読まない回（読み上げが無い・使えない）は、
// 返事の流れの差分ごとにすぐ動かし、返事が終わったら少し待って外す。
// 画面とプレビューの本体は、それぞれの登録（computer/index.ts・content/index.ts）が口を渡す（この部品から本体を読み込まない。循環を作らない）
import type { AgentStreamEvent } from '@shared/agent';
import type { SpeechPoint } from '@shared/speech-tone';
import { registerStopHandler } from './stop-all';

/** 読み上げで動かさない回で、返事の終わりから指差しを外すまで（最後の印を読み終える目安） */
export const POINT_HOLD_MS = 3200;

type Surface = 'screen' | { id: string };
const CONTENT_ID = /^c\d+$/;

let lastSurface: Surface | null = null;
let screenPointer: ((index: number | null) => void) | undefined;
let contentPointer: ((id: string, index: number | null) => void) | undefined;
let voiceDrives: () => boolean = () => false;
// いま指しているプレビューのタブ（外すときに要る）
let contentPointed: string | null = null;
let screenPointed = false;
let hold: NodeJS.Timeout | undefined;

/** 画面の一時ホワイトボードを指す口（overlay.ts の focusAi） */
export function setScreenPointer(fn: (index: number | null) => void) { screenPointer = fn; }
/** プレビューのタブを指す口（pleiad-host.ts の pointContent） */
export function setContentPointer(fn: (id: string, index: number | null) => void) { contentPointer = fn; }
/** 読み上げが指差しを動かすか（読み上げが鳴る回は reply.ts の時計で動かす） */
export function setVoiceDriver(fn: () => boolean) { voiceDrives = fn; }

/** 画面に印を書いた（次の [[point:N]] は画面を指す） */
export function noteScreenAnnotated() { lastSurface = 'screen'; }
/** プレビューのタブに印を書いた（次の [[point:N]] はそのタブを指す） */
export function noteContentAnnotated(id: string) { lastSurface = { id }; }

function clearScreen() {
  if (!screenPointed) return;
  screenPointed = false;
  screenPointer?.(null);
}
function clearContent() {
  const id = contentPointed;
  if (!id) return;
  contentPointed = null;
  contentPointer?.(id, null);
}

/** 指差しを動かす。null・番号の無い印（off）は画面もプレビューも外す */
export function applyPoint(point: SpeechPoint | null) {
  if (!point || point.index === null) { clearScreen(); clearContent(); return; }
  const surface: Surface = point.target === 'screen' ? 'screen'
    : point.target && CONTENT_ID.test(point.target) ? { id: point.target }
      : lastSurface ?? 'screen';
  if (surface === 'screen') {
    clearContent();
    screenPointed = true;
    screenPointer?.(point.index);
    return;
  }
  if (contentPointed && contentPointed !== surface.id) clearContent();
  clearScreen();
  contentPointed = surface.id;
  contentPointer?.(surface.id, point.index);
}

function cancelHold() {
  clearTimeout(hold);
  hold = undefined;
}

/** 起動時に 1 回。返事の流れを購読し（読み上げで動かさない回の代わり）、止めるボタンで外す */
export function registerPointerSync(subscribe: (fn: (e: AgentStreamEvent) => void) => () => void) {
  let fallback = false;
  subscribe((event) => {
    if (event.type === 'start') { cancelHold(); fallback = false; return; }
    if (event.type === 'delta' && event.point) {
      if (voiceDrives()) return;
      fallback = true;
      applyPoint(event.point);
      return;
    }
    if ((event.type === 'end' || event.type === 'error') && fallback) {
      fallback = false;
      cancelHold();
      hold = setTimeout(() => { hold = undefined; applyPoint(null); }, POINT_HOLD_MS);
      hold.unref?.();
    }
  });
  registerStopHandler('pointer-sync', () => { cancelHold(); applyPoint(null); });
}
