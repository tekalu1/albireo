import type { Lang } from '@shared/settings';
import type { Engines } from './engines';
import { durationMsOfS16, rmsOfS16, VAD_THRESHOLD } from './pcm.mjs';
import { CALL_CUT, createTranscriber, SAMPLE_RATE } from './stt.mjs';
import { createTurnHold } from './turn-hold.mjs';

// Pleiad web/voice/engine.mjs の TURN_TICK_MS（100）に合わせた、発話の続き・区切りを見る間隔
const TURN_TICK_MS = 100;

type Recognition =
  | { type: 'speaking'; on: boolean; startedAt?: number }
  | { type: 'busy'; on: boolean; last: number }
  | { type: 'partial' | 'final'; utt: number; text: string }
  | { type: 'drop' | 'error'; utt: number }
  | { type: 'status' };

/** LLM 後補正の制御（src/main/voice/corrector.mjs）。確定文を直す・先読みする */
export interface Corrector {
  voice(): void;
  silence(ms: number): void;
  partial(utt: number, text: string): void;
  final(utt: number, text: string): Promise<string>;
  cancel(utt?: number): void;
  close(): void;
}

interface Callbacks {
  start(startedAt?: number): void;
  discard(): void;
  error(): void;
  transcript(text: string, final: boolean): void;
}

/** 500ms の無音で認識を区切る。言いよどみや短い間を挟んだ続きは一度に送る。corrector があれば確定文を LLM で直す（途中は生のまま）。 */
export function listen(client: Pick<Engines, 'transcribe'>, language: Lang, callbacks: Callbacks, { corrector }: { corrector?: Corrector } = {}) {
  const hold = createTurnHold();
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  let pendingFinal = 0;   // 後補正を待っている確定の数。待つ間は送らない
  let finalChain: Promise<void> = Promise.resolve();
  function ensureTimer() { timer ??= setInterval(tick, TURN_TICK_MS); }
  function show() {
    const { text } = hold.view(Date.now());
    if (text) callbacks.transcript(text, false);
  }
  function tick() {
    if (closed || pendingFinal > 0) return;
    // 途中経過のまま送らない。認識に時間が掛かっても確定かエラーを待つ。
    const result = hold.busy ? null : hold.tick(Date.now());
    if (result?.send) callbacks.transcript(result.send, true);
    else if (!hold.active) callbacks.discard();
    if (!hold.active) { clearInterval(timer); timer = undefined; }
  }
  // 確定の文字は後補正を待ってから順に hold へ渡す（待つ間は tick が送らない）
  function applyFinal(utt: number, raw: string) {
    pendingFinal++;
    ensureTimer();
    finalChain = finalChain.then(async () => {
      let text = raw;
      try { text = await corrector!.final(utt, raw); } catch { text = raw; }
      pendingFinal--;
      if (closed) return;
      hold.final(utt, text);
      show();
    });
  }
  function emit(event: Recognition) {
    if (closed) return;
    switch (event.type) {
      case 'speaking':
        if (event.on) callbacks.start(event.startedAt);
        return;
      case 'busy':
        hold.setBusy(event.on, Date.now(), event.last);
        ensureTimer();
        return;
      case 'partial':
        hold.partial(event.utt, event.text);
        corrector?.partial(event.utt, event.text);
        break;
      case 'final':
        if (corrector) { applyFinal(event.utt, event.text); return; }
        hold.final(event.utt, event.text);
        break;
      case 'error':
      case 'drop':
        corrector?.cancel(event.utt);
        hold.drop(event.utt);
        if (event.type === 'error') callbacks.error();
        break;
      default: return;
    }
    show();
  }
  const transcriber = createTranscriber({ client, language, cut: CALL_CUT, emit });
  return {
    push(frame: Uint8Array) {
      if (closed) return;
      if (rmsOfS16(frame) >= VAD_THRESHOLD) {
        hold.voice(Date.now());
        corrector?.voice();
      } else {
        corrector?.silence(durationMsOfS16(frame, SAMPLE_RATE));
      }
      transcriber.push(frame);
    },
    close() {
      closed = true;
      clearInterval(timer);
      corrector?.close();
      hold.reset();
      transcriber.close();
    },
  };
}
