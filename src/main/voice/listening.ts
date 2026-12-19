import type { Lang } from '@shared/settings';
import type { Engines } from './engines';
import { rmsOfS16, VAD_THRESHOLD } from './pcm.mjs';
import { CALL_CUT, createTranscriber } from './stt.mjs';
import { BUSY_MAX_MS, createTurnHold } from './turn-hold.mjs';
import { decide } from '../fast/decision';
import { judgeVoiceEnd } from './end-decision';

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
  available?: () => boolean;
  key?: string | (() => string | undefined);
  judge?: (text: string, key: string, signal: AbortSignal) => Promise<boolean>;
}

/** 500ms の無音で認識を区切る。言いよどみや短い間を挟んだ続きは一度に送る。 */
export function listen(client: Pick<Engines, 'transcribe'>, language: Lang, callbacks: Callbacks, decision: EndDecisionOptions = {}) {
  const hold = createTurnHold();
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  let lastVoiceAt = -Infinity;
  let decisionAbort: AbortController | undefined;
  let decisionGeneration = 0;

  function clear() { if (timer) { clearTimeout(timer); timer = undefined; } }

  function invalidateDecision() {
    decisionGeneration++;
    decisionAbort?.abort();
    decisionAbort = undefined;
  }

  function askEnd(text: string) {
    const transcript = text.trim();
    const source = decision.key;
    const key = typeof source === 'function' ? source() : source;
    if (!transcript || (!key && !decision.available?.())) return;
    invalidateDecision();
    const generation = decisionGeneration;
    const controller = new AbortController();
    decisionAbort = controller;
    const judge = decision.judge ?? judgeVoiceEnd;
    void (key ? judge(transcript, key, controller.signal) : judgeVoiceEnd(transcript, decide, controller.signal)).then(complete => {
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
    clear();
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
    if (!hold.active) return;
    schedule();
  }

  /** まとめ待ちの期限に合わせて、次に見直す時刻を 1 回だけ予約する（100ms ごとの見回しだと端が最大 100ms 遅れる） */
  function schedule() {
    clear();
    if (closed || !hold.active) return;
    // ホストの確定待ちの間は、確定の知らせ（emit）で予約し直す。応答が詰まったときの見張りだけ置く
    if (hold.busy) { timer = setTimeout(tick, BUSY_MAX_MS); timer.unref?.(); return; }
    const view = hold.view(Date.now());
    if (view.waiting) return;
    timer = setTimeout(tick, Math.max(0, lastVoiceAt + view.totalMs - Date.now()));
    timer.unref?.();
  }

  function emit(event: Recognition) {
    if (closed) return;
    switch (event.type) {
      case 'speaking':
        if (event.on) callbacks.start(event.startedAt);
        return;
      case 'busy':
        hold.setBusy(event.on, Date.now(), event.last);
        schedule();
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
    schedule();
  }
  const transcriber = createTranscriber({ client, language, cut: CALL_CUT, emit });
  return {
    push(frame: Uint8Array) {
      if (closed) return;
      if (rmsOfS16(frame) >= VAD_THRESHOLD) {
        invalidateDecision();
        lastVoiceAt = Date.now();
        hold.voice(lastVoiceAt);
        schedule();
      }
      transcriber.push(frame);
    },
    close() {
      closed = true;
      invalidateDecision();
      clear();
      hold.reset();
      transcriber.close();
    },
  };
}
