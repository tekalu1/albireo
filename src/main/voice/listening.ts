import type { Lang } from '@shared/settings';
import type { Engines } from './engines';
import { rmsOfS16, VAD_THRESHOLD } from './pcm.mjs';
import { CALL_CUT, createTranscriber } from './stt.mjs';
import { createTurnHold } from './turn-hold.mjs';
import { judgeVoiceEnd } from './end-decision';

// Pleiad web/voice/engine.mjs の TURN_TICK_MS（100）に合わせた、発話の続き・区切りを見る間隔
const TURN_TICK_MS = 100;

type Recognition =
  | { type: 'speaking'; on: boolean; startedAt?: number }
  | { type: 'busy'; on: boolean; last: number }
  | { type: 'partial' | 'final'; utt: number; text: string; reason?: string }
  | { type: 'drop' | 'error'; utt: number }
  | { type: 'status' };

interface Callbacks {
  start(startedAt?: number): void;
  discard(): void;
  error(): void;
  transcript(text: string, final: boolean): void;
}

interface EndDecisionOptions {
  key?: string | (() => string | undefined);
  judge?: (text: string, key: string, signal: AbortSignal) => Promise<boolean>;
}

/** 500ms の無音で認識を区切る。言いよどみや短い間を挟んだ続きは一度に送る。 */
export function listen(client: Pick<Engines, 'transcribe'>, language: Lang, callbacks: Callbacks, decision: EndDecisionOptions = {}) {
  const hold = createTurnHold();
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  let decisionAbort: AbortController | undefined;
  let decisionGeneration = 0;

  function invalidateDecision() {
    decisionGeneration++;
    decisionAbort?.abort();
    decisionAbort = undefined;
  }

  function askEnd(text: string) {
    const transcript = text.trim();
    const source = decision.key;
    const key = typeof source === 'function' ? source() : source;
    if (!transcript || !key) return;
    invalidateDecision();
    const generation = decisionGeneration;
    const controller = new AbortController();
    decisionAbort = controller;
    const judge = decision.judge ?? judgeVoiceEnd;
    void judge(transcript, key, controller.signal).then(complete => {
      if (!complete || generation !== decisionGeneration || controller.signal.aborted) return;
      const view = hold.view(Date.now());
      if (!view.active || view.voicing || view.text.trim() !== transcript) return;
      hold.sendNow();
      tick();
    }).catch(() => {}).finally(() => {
      if (decisionAbort === controller) decisionAbort = undefined;
    });
  }
  function tick() {
    if (closed) return;
    // 途中経過のまま送らない。認識に時間が掛かっても確定かエラーを待つ。
    const result = hold.busy ? null : hold.tick(Date.now());
    if (result?.send) {
      invalidateDecision();
      callbacks.transcript(result.send, true);
    } else if (!hold.active) {
      invalidateDecision();
      callbacks.discard();
    }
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
    const view = hold.view(Date.now());
    if (view.text) callbacks.transcript(view.text, false);
    if (event.type === 'final' && event.reason === 'silence' && !view.voicing) askEnd(view.text);
  }
  const transcriber = createTranscriber({ client, language, cut: CALL_CUT, emit });
  return {
    push(frame: Uint8Array) {
      if (closed) return;
      if (rmsOfS16(frame) >= VAD_THRESHOLD) {
        invalidateDecision();
        hold.voice(Date.now());
      }
      transcriber.push(frame);
    },
    close() {
      closed = true;
      invalidateDecision();
      clearInterval(timer);
      hold.reset();
      transcriber.close();
    },
  };
}
