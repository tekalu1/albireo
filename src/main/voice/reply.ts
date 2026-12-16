import type { AgentStreamEvent } from '@shared/agent';
import type { Settings } from '@shared/settings';
import type { Playback } from '@shared/voice';
import type { Engines } from './engines';
import { createReplyReader } from './reply-reader.mjs';
import { createSpeaker } from './speaker.mjs';

const phrases = {
  ja: { code: 'コードは画面に出しました。', table: '表は画面に出しました。', log: 'ログは画面に出しました。' },
  en: { code: 'The code is on screen.', table: 'The table is on screen.', log: 'The log is on screen.' },
};

interface Output {
  play(event: Playback): void;
  error(): void;
  activity(playing: boolean): void;
  speaking(text: string, done: boolean, wordIndex?: number): void;
  level(value: number): void;
}

/** 合成中と再生中を区別する。口・字幕は再生側の時計で動かす。 */
export function replies(engine: Pick<Engines, 'synthesize'>, settings: () => Settings, output: Output) {
  const texts = new Map<number, string>();
  let turn: string | undefined;
  let current = 0;
  let received = false;
  // 文と文の短い間も同じ返事。最後の文まで停止ボタンと割り込み設定を保つ。
  let playing = false;
  function activity(next: boolean) {
    if (playing === next) return;
    playing = next;
    output.activity(next);
  }
  const speaker = createSpeaker({
    concurrency: 1,
    tts: {
      synthesize(text: string, options: { signal: AbortSignal; onChunk: (bytes: Uint8Array) => void }) {
        return engine.synthesize(text, settings(), options.signal, options.onChunk);
      },
    },
    send: {
      seg(id: number, text: string) { texts.set(id, text); output.play({ type: 'seg', id, text, lang: settings().lang }); },
      chunk(id: number, bytes: Uint8Array) { output.play({ type: 'chunk', id, bytes }); },
      end(id: number) { output.play({ type: 'end', id }); },
      fail(id: number) {
        texts.delete(id);
        if (!texts.size) activity(false);
        output.play({ type: 'fail', id });
        output.error();
      },
    },
  });
  let reader: ReturnType<typeof createReplyReader> | undefined;

  function stop() {
    turn = undefined;
    reader = undefined;
    speaker.cancel();
    output.play({ type: 'cancel' });
    if (current) {
      output.level(0);
      output.speaking(texts.get(current)!, true);
    }
    current = 0;
    texts.clear();
    activity(false);
  }

  return {
    get playing() { return playing; },
    get queued() { return texts.size > 0; },
    stop,
    stream(event: AgentStreamEvent) {
      if (event.type === 'start') {
        stop();
        turn = event.turnId;
        received = false;
        reader = createReplyReader({ phrases: phrases[settings().lang], say: text => speaker.speak(text) });
        return;
      }
      if (!reader || event.turnId !== turn) return;
      if (event.type === 'error') return stop();
      if (event.type === 'delta' && event.text) { received = true; reader.push(event.text); }
      if (event.type === 'tool' && event.phase === 'start') reader.end();
      if (event.type === 'end') {
        if (!received) reader.push(event.text);
        reader.end();
        reader = undefined;
        turn = undefined;
      }
    },
    meter(id: number, level: number, done = false, wordIndex?: number) {
      const text = texts.get(id);
      if (!text) return;
      if (done) {
        texts.delete(id);
        if (current !== id) return;
        current = 0;
        output.level(0);
        output.speaking(text, true);
        if (!texts.size) activity(false);
        return;
      }
      if (current !== id) {
        current = id;
        activity(true);
        output.speaking(text, false, 0);
      } else if (wordIndex !== undefined && wordIndex > 0) {
        output.speaking(text, false, wordIndex);
      }
      output.level(Math.max(0, Math.min(1, level)));
    },
  };
}
