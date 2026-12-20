import type { AgentStreamEvent } from '@shared/agent';
import type { Settings } from '@shared/settings';
import type { SpeechPoint, SpeechTone } from '@shared/speech-tone';
import type { Playback } from '@shared/voice';
import type { Engines } from './engines';
import { createReplyReader } from './reply-reader.mjs';
import { createSpeaker } from './speaker.mjs';

// 画面に出したコード・表・ログは画面を見れば分かるので、決まった言い添えは読み上げない。
export const phrases = { code: '', table: '', log: '' };

interface Output {
  play(event: Playback): void;
  error(): void;
  activity(playing: boolean): void;
  /** tone はその文の調子（返事を作る AI が文の頭に付けた印。無ければ normal） */
  speaking(text: string, done: boolean, wordIndex?: number, tone?: SpeechTone): void;
  level(value: number): void;
  /**
   * 指差しを動かす（返事を作る AI が文の頭に付けた [[point:N]]）。その文が鳴り始めた時に出す（読み上げと同じ時計）。
   * null は指差しを外す（読み終わった・止めた）
   */
  pointing?(point: SpeechPoint | null): void;
}

/** 合成中と再生中を区別する。口・字幕は再生側の時計で動かす。 */
export function replies(engine: Pick<Engines, 'synthesize'>, settings: () => Settings, output: Output) {
  const texts = new Map<number, string>();
  // say() で頼んだひとことの待ち手。鳴り終わった・失敗したら true、止められたら false で返す
  const said = new Map<number, (done: boolean) => void>();
  function resolveSay(id: number, done: boolean) {
    const resolve = said.get(id);
    if (resolve) { said.delete(id); resolve(done); }
  }
  /** 文ごとの調子（読み上げの区切りの id ごと。前の文の調子は引きずらない） */
  const tones = new Map<number, SpeechTone>();
  /** 文ごとの指差し（まだ鳴り始めていない区切りの id ごと。鳴り始めたら出して消す） */
  const points = new Map<number, SpeechPoint>();
  // この返事で指差しを動かしたか（外すのは動かしたときだけ）
  let pointed = false;
  function point(next: SpeechPoint | null) {
    if (!next && !pointed) return;
    pointed = next !== null && next.index !== null;
    output.pointing?.(next);
  }
  let turn: string | undefined;
  let current = 0;
  let received = false;
  // 文と文の短い間も同じ返事。最後の文まで停止ボタンと割り込み設定を保つ。
  let playing = false;
  // 返事を出し終えたが、読み上げがまだ鳴り始めていない間（合成待ち）。この間も話している扱いにする
  let held = false;
  function activity(next: boolean) {
    if (playing === next) return;
    playing = next;
    output.activity(next);
  }
  /** 返事の流れが終わり、読み上げも全部鳴り終わったときだけ待機へ戻す（流れの途中・文と文の間では戻さない） */
  function settle() {
    if (texts.size || reader) return;
    point(null);
    if (playing) { held = false; activity(false); }
    else if (held) { held = false; output.activity(false); }
  }
  const speaker = createSpeaker({
    concurrency: 1,
    tts: {
      synthesize(text: string, options: { signal: AbortSignal; onChunk: (bytes: Uint8Array) => void }) {
        return engine.synthesize(text, settings(), options.signal, options.onChunk);
      },
    },
    send: {
      seg(id: number, text: string, meta?: { tone?: SpeechTone; point?: SpeechPoint }) {
        texts.set(id, text);
        tones.set(id, meta?.tone ?? 'normal');
        if (meta?.point) points.set(id, meta.point);
        output.play({ type: 'seg', id, text, lang: settings().lang });
      },
      chunk(id: number, bytes: Uint8Array) { output.play({ type: 'chunk', id, bytes }); },
      end(id: number) { output.play({ type: 'end', id }); },
      fail(id: number) {
        texts.delete(id);
        resolveSay(id, true);
        tones.delete(id);
        // 鳴らせなかった文の指差しも、その文の順番で動かす
        const missed = points.get(id);
        if (missed) { points.delete(id); point(missed); }
        settle();
        output.play({ type: 'fail', id });
        output.error();
      },
    },
  });
  let reader: ReturnType<typeof createReplyReader> | undefined;
  // 割り込みで止めた後（Pleiad の halted）。同じ回の続きの文は読まずに捨て、人の発言が足されたら読み直す
  let halted = false;
  const newReader = () => createReplyReader({ phrases, say: (text, info) => { if (!halted) speaker.speak(text, { tone: info.tone ?? 'normal', ...(info.point ? { point: info.point } : {}) }); } });

  /** 今鳴っている音と合成待ちだけを止める。回と読み取り手は触らない */
  function silence() {
    speaker.cancel();
    for (const resolve of said.values()) resolve(false);
    said.clear();
    output.play({ type: 'cancel' });
    if (current) {
      output.level(0);
      output.speaking(texts.get(current)!, true, undefined, tones.get(current) ?? 'normal');
    }
    current = 0;
    texts.clear();
    tones.clear();
    points.clear();
    point(null);
    held = false;
    activity(false);
  }

  /** 人が止めた・回が替わった・読み上げを切った。この回の返事はもう読まない */
  function stop() {
    turn = undefined;
    reader = undefined;
    halted = false;
    silence();
  }

  /**
   * 割り込み（話しかけて止めた）。今の音だけ止め、同じ回の続きの文は捨てる。
   * 読み取り手は残すので、あとで人の発言が足されたら、その回の返事は stream の user で読み直せる（Pleiad の halt）。
   */
  function interrupt() {
    if (reader) halted = true;
    silence();
  }

  return {
    get playing() { return playing; },
    get queued() { return texts.size > 0; },
    /** 読み上げが残っている・これから鳴る（話している扱いを保つ） */
    get pending() { return playing || held || texts.size > 0; },
    stop,
    interrupt,
    /**
     * 決まった一文を読む（人にログイン情報を頼む文・休む前のひとこと。返事の流れの外）。
     * 鳴り終わった・鳴らせなかったら true、途中で止められた（割り込み・停止）ら false で返る
     */
    say(text: string): Promise<boolean> {
      const id = speaker.speak(text);
      if (id == null) return Promise.resolve(true);
      return new Promise(resolve => said.set(id, resolve));
    },
    stream(event: AgentStreamEvent) {
      if (event.type === 'start') {
        stop();
        turn = event.turnId;
        received = false;
        reader = newReader();
        return;
      }
      if (!reader || event.turnId !== turn) return;
      if (event.type === 'user') {
        // 人の発言が同じ回に足された（Pleiad の userMessage）: 今の音を止め、読み取り手を作り直し、止めていても解く。
        // 回は替わらないので、この後に届くこの回の返事は読み上げに回る
        reader = newReader();
        halted = false;
        silence();
        return;
      }
      if (event.type === 'error') return stop();
      if (event.type === 'delta' && (event.text || event.point)) { if (event.text) received = true; reader.push(event.text, event.tone, event.point); }
      if (event.type === 'tool' && event.phase === 'start') reader.end();
      if (event.type === 'end') {
        if (!received) reader.push(event.text);
        reader.end();
        reader = undefined;
        turn = undefined;
        halted = false;
        if (!playing && texts.size) held = true;
        settle();
      }
    },
    meter(id: number, level: number, done = false, wordIndex?: number) {
      const text = texts.get(id);
      if (!text) return;
      const tone = tones.get(id) ?? 'normal';
      if (done) {
        texts.delete(id);
        resolveSay(id, true);
        tones.delete(id);
        if (current !== id) return;
        current = 0;
        output.level(0);
        output.speaking(text, true, undefined, tone);
        settle();
        return;
      }
      if (current !== id) {
        current = id;
        activity(true);
        // 文が鳴り始めた: この文の指差しへ動かす
        const next = points.get(id);
        if (next) { points.delete(id); point(next); }
        output.speaking(text, false, 0, tone);
      } else if (wordIndex !== undefined && wordIndex > 0) {
        output.speaking(text, false, wordIndex, tone);
      }
      output.level(Math.max(0, Math.min(1, level)));
    },
  };
}
