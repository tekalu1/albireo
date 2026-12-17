import type { Lang } from '@shared/settings';
import type { Engines } from './engines';
import { rmsOfS16, VAD_THRESHOLD } from './pcm.mjs';
import { CALL_CUT, createTranscriber } from './stt.mjs';
import { createTurnHold } from './turn-hold.mjs';

// Pleiad web/voice/engine.mjs の TURN_TICK_MS（100）に合わせた、発話の続き・区切りを見る間隔
const TURN_TICK_MS = 100;

type Recognition =
  | { type: 'speaking'; on: boolean; startedAt?: number }
  | { type: 'busy'; on: boolean; last: number }
  | { type: 'partial' | 'final'; utt: number; text: string }
  | { type: 'drop' | 'error'; utt: number }
  | { type: 'status' };

interface Callbacks {
  start(startedAt?: number): void;
  discard(): void;
  error(): void;
  transcript(text: string, final: boolean): void;
}

/** 500ms の無音で認識を区切る。言いよどみや短い間を挟んだ続きは一度に送る。 */
export function listen(client: Pick<Engines, 'transcribe'>, language: Lang, callbacks: Callbacks) {
  const hold = createTurnHold();
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  function tick() {
    if (closed) return;
    // 途中経過のまま送らない。認識に時間が掛かっても確定かエラーを待つ。
    const result = hold.busy ? null : hold.tick(Date.now());
    if (result?.send) callbacks.transcript(result.send, true);
    else if (!hold.active) callbacks.discard();
    if (!hold.active) { clearInterval(timer); timer = undefined; }
  }
  function emit(event: Recognition) {
    if (closed) return;
    switch (event.type) {
      case 'speaking':
        if (event.on) callbacks.start(event.startedAt);
        return;
      case 'busy':
        hold.setBusy(event.on, Date.now(), event.last);
        timer ??= setInterval(tick, TURN_TICK_MS);
        return;
      case 'partial': hold.partial(event.utt, event.text); break;
      case 'final': hold.final(event.utt, event.text); break;
      case 'error':
      case 'drop':
        hold.drop(event.utt);
        if (event.type === 'error') callbacks.error();
        break;
      default: return;
    }
    const { text } = hold.view(Date.now());
    if (text) callbacks.transcript(text, false);
  }
  const transcriber = createTranscriber({ client, language, cut: CALL_CUT, emit });
  return {
    push(frame: Uint8Array) {
      if (closed) return;
      if (rmsOfS16(frame) >= VAD_THRESHOLD) hold.voice(Date.now());
      transcriber.push(frame);
    },
    close() {
      closed = true;
      clearInterval(timer);
      hold.reset();
      transcriber.close();
    },
  };
}
