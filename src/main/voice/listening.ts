import type { Lang } from '@shared/settings';
import type { Engines } from './engines';
import { durationMsOfS16, rmsOfS16, VAD_THRESHOLD } from './pcm.mjs';
import { ACCEPT_SIMILARITY, isStopWord, SHORT_UTTERANCE_MS } from './self-voice';
import { CALL_CUT, createTranscriber, MIN_VOICED_MS, PREROLL_MS, SAMPLE_RATE } from './stt.mjs';
import type { SpeechDetector } from './vad';
import { BUSY_MAX_MS, createTurnHold, isFillerOnly } from './turn-hold.mjs';
import { decide } from '../fast/decision';
import { judgeVoiceEnd } from './end-decision';

// 本人の声かを早めに確かめるのは、声が 1 秒たまったときと、そのあとこの間ごと（似かたが足りなければ、もう少し聞いてから確かめ直す）
const EARLY_RECHECK_MS = 1500;
const EARLY_CHECK_UNTIL_MS = 4000;
// 照合に使う声の長さの上限（長い発話でも先頭からこの長さだけ。特徴はこれで足りる）
const TURN_KEEP_MS = 15_000;
// 声の始まりより前の、VAD の答えを見る幅（音の大きさで声とみなすまでの遅れ＋直前の無音）
const VAD_LOOKBACK_MS = PREROLL_MS + MIN_VOICED_MS;
/** 区切り待ちの進み（0〜1）を測る間隔。送る判断の予約とは別に、待っている間だけ回す */
const COUNTDOWN_TICK_MS = 100;
/** 区切り待ちの進み（0〜1）の刻み。この刻みで値が変わったときだけ画面へ知らせる */
const COUNTDOWN_STEPS = 100;

type Recognition =
  | { type: 'speaking'; on: boolean; startedAt?: number }
  | { type: 'busy'; on: boolean; last: number }
  | { type: 'partial' | 'final'; utt: number; text: string; reason?: string; startMs?: number; endMs?: number }
  | { type: 'drop' | 'error'; utt: number }
  | { type: 'status' };

/** 確定した発話の声の様子（本人の声かを決めるのは呼ぶ側） */
export interface HeardVoice {
  /** 覚えた声との似かた。覚えていない・照合できなかったときは null */
  similarity: number | null;
  /** 発話の中の声のある長さ */
  voicedMs: number;
  /** 発話の声の特徴（覚えた声の合わせ直しに使う）。照合しなかったときは null */
  embedding: Float32Array | null;
  /** 話している途中で本人の声と確かめ、画面をもう反応させた */
  early: boolean;
}

interface Callbacks {
  /** 人の声を聞き始めた（咳・物音ではない）。読み上げを一時停止する */
  hold?(): void;
  /** 本人の声と確かめた（覚えていなければ人の声を聞き始めた）。画面を聞いている状態にする */
  start(startedAt?: number): void;
  discard(): void;
  error(): void;
  transcript(text: string, final: boolean, voice?: HeardVoice): void;
  /**
   * 人が話し終えてから送るまでの区切り待ちの進み（0〜1。待ち時間が過ぎて確定の文字を待つ間は 1）。
   * 待っていない（話している・言いよどみだけ・送った・捨てた・閉じた）ときは null。値が変わったときだけ呼ぶ
   */
  countdown?(progress: number | null): void;
}

/** turn-hold の view から、区切り待ちの進みを作る（待っていなければ null） */
export function countdownOf(view: { active: boolean; voicing: boolean; text: string; fraction: number; waiting: boolean }): number | null {
  const text = view.text.trim();
  if (!view.active || view.voicing || !text || isFillerOnly(text)) return null;
  const progress = view.waiting ? 1 : 1 - view.fraction;
  return Math.round(Math.min(1, Math.max(0, progress)) * COUNTDOWN_STEPS) / COUNTDOWN_STEPS;
}

/** 覚えた声と比べる口。覚えていなければ registered() が false */
export interface SpeakerGate {
  registered(): boolean;
  /** 声の特徴を取り、覚えた声との似かたを返す。照合できなければ null */
  score(pcm: Uint8Array): Promise<{ similarity: number; embedding: Float32Array } | null>;
}

/** 声以外の音と、本人以外の声を聞き分ける部品。どちらも無ければ、これまでどおり音の大きさだけで聞く */
export interface VoiceFilter {
  detector?: (onDetect: (end: number, on: boolean) => void) => SpeechDetector;
  speaker?: SpeakerGate;
}

interface EndDecisionOptions {
  working?: () => boolean;
  available?: () => boolean;
  key?: string | (() => string | undefined);
  judge?: (text: string, key: string, signal: AbortSignal) => Promise<boolean>;
}

/** 500ms の無音で認識を区切る。言いよどみや短い間を挟んだ続きは一度に送る。 */
export function listen(client: Pick<Engines, 'transcribe'>, language: Lang, callbacks: Callbacks, decision: EndDecisionOptions = {}, filter: VoiceFilter = {}) {
  // 英語の複文や作業中の言い足しは、句点や言い切り判定だけで先に送ると次の文で作業が止まる。
  const canShorten = (text: string) => (language !== 'en' && !decision.working?.()) || isStopWord(text);
  const hold = createTurnHold({ canShorten });
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  let streamMs = 0;
  // 1 回の頼み（まとめて送る発話のかたまり）ごとの様子
  const newTurn = () => ({ startedAt: undefined as number | undefined, frames: [] as Uint8Array[], voicedMs: 0, held: false, accepted: false, early: null as number | null, checking: false, nextCheck: SHORT_UTTERANCE_MS });
  let turn = newTurn();
  let waitingVoice = false, voiceFrom = 0;
  let delivering: Promise<void> = Promise.resolve();
  const detector = filter.detector?.((end, on) => {
    if (closed || !on) return;
    if (waitingVoice && end > voiceFrom) heard();
    // 音量の基準に届かない語尾・次の語頭も、声と分かったらまとめ待ちに含める。
    // 古い判定で確定済みの発話を開き直したり、停止の言葉を遅らせたりしない。
    if (!hold.active || end <= lastVoiceEnd || canShorten(hold.view(Date.now()).text)) return;
    markVoice(end);
  });

  /** 人の声と分かった。読み上げを止め、覚えた声が無ければそのまま聞く */
  function heard() {
    waitingVoice = false;
    if (closed || turn.held) return;
    turn.held = true;
    callbacks.hold?.();
    if (!filter.speaker?.registered()) accept(null);
    else checkEarly();
  }
  /** 本人の声と分かった。画面を反応させ、それまでの途中の字幕も出す */
  function accept(similarity: number | null) {
    if (turn.accepted) return;
    turn.accepted = true;
    turn.early = similarity;
    callbacks.start(turn.startedAt);
    const view = hold.view(Date.now());
    if (view.text) callbacks.transcript(view.text, false);
  }
  /** 話している途中に、たまった声で本人の声かを確かめる。似ていれば確定を待たずに画面を反応させる */
  function checkEarly() {
    const t = turn, speaker = filter.speaker;
    if (!speaker || !t.held || t.accepted || t.checking || t.voicedMs < t.nextCheck || t.nextCheck > EARLY_CHECK_UNTIL_MS) return;
    t.checking = true;
    t.nextCheck += EARLY_RECHECK_MS;
    void speaker.score(joined(t.frames)).then(result => {
      t.checking = false;
      if (closed || t !== turn) return;
      if (result && result.similarity >= ACCEPT_SIMILARITY) accept(result.similarity);
      else checkEarly();
    }, () => { t.checking = false; });
  }
  /** 確定した頼みを渡す。覚えた声があれば、頼み全体の声で照合してから渡す（照合の結果で聞くか決めるのは呼ぶ側） */
  function deliver(text: string, t: ReturnType<typeof newTurn>) {
    const speaker = filter.speaker;
    if (!speaker?.registered()) {
      callbacks.transcript(text, true, { similarity: null, voicedMs: t.voicedMs, embedding: null, early: t.accepted });
      return;
    }
    delivering = delivering.then(async () => {
      const result = await speaker.score(joined(t.frames)).catch(() => null);
      if (closed) return;
      const similarity = result ? Math.max(result.similarity, t.early ?? -1) : t.early;
      callbacks.transcript(text, true, { similarity, voicedMs: t.voicedMs, embedding: result?.embedding ?? null, early: t.early !== null });
    });
  }
  let lastVoiceAt = -Infinity, lastVoiceEnd = 0;
  function markVoice(end: number) {
    invalidateDecision();
    lastVoiceEnd = end;
    lastVoiceAt = Date.now() - (streamMs - end);
    hold.voice(lastVoiceAt);
    measure();
    schedule();
  }
  let decisionAbort: AbortController | undefined;
  let decisionGeneration = 0;
  let shown: number | null = null;
  let countdownTimer: NodeJS.Timeout | undefined;

  function clear() { if (timer) { clearTimeout(timer); timer = undefined; } }

  /** 区切り待ちの進みを、変わったときだけ知らせる */
  function report(progress: number | null) {
    if (progress === shown) return;
    shown = progress;
    callbacks.countdown?.(progress);
  }

  /** 区切り待ちの進みを測り直す。まとめ待ちが続く間だけ、COUNTDOWN_TICK_MS ごとに測る */
  function measure() {
    if (closed || !hold.active) {
      if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = undefined; }
      if (!closed) report(null);
      return;
    }
    report(turn.accepted ? countdownOf(hold.view(Date.now())) : null);
    if (!countdownTimer) {
      countdownTimer = setInterval(measure, COUNTDOWN_TICK_MS);
      countdownTimer.unref?.();
    }
  }

  function invalidateDecision() {
    decisionGeneration++;
    decisionAbort?.abort();
    decisionAbort = undefined;
  }

  function askEnd(text: string) {
    const transcript = text.trim();
    if (!canShorten(transcript)) return;
    const source = decision.key;
    const key = typeof source === 'function' ? source() : source;
    if (!transcript || (!key && !decision.available?.())) return;
    invalidateDecision();
    const generation = decisionGeneration;
    const controller = new AbortController();
    decisionAbort = controller;
    const judge = decision.judge ?? judgeVoiceEnd;
    void (key ? judge(transcript, key, controller.signal) : judgeVoiceEnd(transcript, decide, controller.signal)).then(complete => {
      if (!complete || !canShorten(transcript) || generation !== decisionGeneration || controller.signal.aborted) return;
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
    // 途中経過のまま送らない（確定かエラーを待つ）。ただしホストの busy が BUSY_MAX_MS を過ぎたら手元の文字で送る
    const result = hold.tick(Date.now());
    if (result?.send) {
      invalidateDecision();
      const t = turn;
      turn = newTurn();
      waitingVoice = false;
      deliver(result.send, t);
    } else if (!hold.active) {
      invalidateDecision();
      turn = newTurn();
      waitingVoice = false;
      callbacks.discard();
    }
    measure();
    if (!hold.active) return;
    schedule();
  }

  /** まとめ待ちの期限に合わせて、次に見直す時刻を 1 回だけ予約する（100ms ごとの見回しだと端が最大 100ms 遅れる） */
  function schedule() {
    clear();
    if (closed || !hold.active) return;
    // ホストの確定待ちの間は、確定の知らせ（emit）で予約し直す。応答が詰まったときの見張りだけ置く
    if (hold.busy) {
      timer = setTimeout(tick, Math.max(0, hold.busySince + BUSY_MAX_MS - Date.now()));
      timer.unref?.();
      return;
    }
    const view = hold.view(Date.now());
    if (view.waiting) return;
    timer = setTimeout(tick, Math.max(0, lastVoiceAt + view.totalMs - Date.now()));
    timer.unref?.();
  }

  function emit(event: Recognition) {
    if (closed) return;
    switch (event.type) {
      case 'speaking':
        if (!event.on || turn.held) return;
        turn.startedAt ??= event.startedAt;
        // 音の大きさで声とみなした。VAD が使えるなら人の声と分かるまで待つ（咳・物音では止めない）
        if (!detector?.available) { heard(); return; }
        voiceFrom = Math.max(0, streamMs - VAD_LOOKBACK_MS);
        if (detector.speechIn(voiceFrom, streamMs)) heard();
        else waitingVoice = true;
        return;
      case 'busy':
        hold.setBusy(event.on, Date.now(), event.last);
        schedule();
        return;
      case 'partial': hold.partial(event.utt, event.text); break;
      case 'final':
        // 音は大きかったが、人の声が一度も無かった（咳・物音）。文字になっていても捨てる
        if (event.startMs !== undefined && event.endMs !== undefined && detector?.speechIn(event.startMs, event.endMs) === false) hold.drop(event.utt);
        else hold.final(event.utt, event.text);
        break;
      case 'error':
      case 'drop':
        hold.drop(event.utt);
        if (event.type === 'error') callbacks.error();
        break;
      default: return;
    }
    const view = hold.view(Date.now());
    if (view.text && turn.accepted) callbacks.transcript(view.text, false);
    if (event.type === 'final' && event.reason === 'silence' && !view.voicing) askEnd(view.text);
    measure();
    schedule();
  }
  const transcriber = createTranscriber({ client, language, cut: CALL_CUT, emit });
  return {
    push(frame: Uint8Array) {
      if (closed) return;
      const start = streamMs;
      const ms = durationMsOfS16(frame, SAMPLE_RATE);
      streamMs += ms;
      detector?.push(frame, start, streamMs);
      const voiced = rmsOfS16(frame) >= VAD_THRESHOLD;
      if (voiced) markVoice(streamMs);
      transcriber.push(frame);
      // 照合のため、この頼みの声のある音だけを手元に置く（音はどこにも書き出さない）
      if (voiced && (transcriber.speaking || hold.active) && turn.voicedMs < TURN_KEEP_MS) {
        turn.frames.push(Uint8Array.from(frame));
        turn.voicedMs += ms;
        checkEarly();
      }
    },
    close() {
      report(null);
      closed = true;
      detector?.close();
      invalidateDecision();
      clear();
      if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = undefined; }
      hold.reset();
      transcriber.close();
    },
  };
}

function joined(frames: Uint8Array[]): Uint8Array {
  return Buffer.concat(frames.map(f => Buffer.from(f.buffer, f.byteOffset, f.byteLength)));
}
