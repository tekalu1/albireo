// 声を覚えるときの、1 文ぶんの音の切り出し（純粋）。マイクのフレーム（capture.mjs の { pcm, rms, ms }）を順に入れ、
// 「読み終えた」と分かったら done を返す。読み終えたかは、声が合わせて NEED_MS 以上あり、そのあと GAP_MS 黙ったかで決める。
// - 声の有無は送信ゲートと同じ閾値（send-gate.mjs の VAD_THRESHOLD）で見る。声の前の PREROLL_MS も残す（言い始めを切らない）
// - 声が出てから LIMIT_MS たっても足りなければ、その文をやり直す（retry。音は捨てる）。足りていれば、そこで区切る
// - 音は呼ぶ側が送ったら捨てる（ここでも take のあとは持たない）
import { VAD_THRESHOLD, PREROLL_MS } from './send-gate.mjs';

/** 覚えるのに要る 1 文の声の長さ（本体の ENROLL_MIN_VOICED_MS と同じ値） */
export const NEED_MS = 1500;
/** 読み終えたとみなす、声のあとの黙っている長さ */
export const GAP_MS = 900;
/** 1 文の上限（声が出てから。本体が受け取る 1 文の上限 20 秒より短くする） */
export const LIMIT_MS = 12000;

/**
 * @param {{ threshold?: number, needMs?: number, gapMs?: number, limitMs?: number, prerollMs?: number }} [o]
 * @returns {{ push(frame: { pcm: ArrayBuffer, rms: number, ms: number }): 'wait'|'voice'|'done'|'retry', take(): Uint8Array, reset(): void, voicedMs: () => number }}
 */
export function createEnrollCut({ threshold = VAD_THRESHOLD, needMs = NEED_MS, gapMs = GAP_MS, limitMs = LIMIT_MS, prerollMs = PREROLL_MS } = {}) {
  let frames = [], ring = [], ringMs = 0, started = false, voiced = 0, quiet = 0, spent = 0;
  const reset = () => { frames = []; ring = []; ringMs = 0; started = false; voiced = 0; quiet = 0; spent = 0; };
  return {
    push(frame) {
      const loud = frame.rms >= threshold;
      if (!started) {
        if (!loud) {
          ring.push(frame); ringMs += frame.ms;
          while (ring.length > 1 && ringMs - ring[0].ms >= prerollMs) ringMs -= ring.shift().ms;
          return 'wait';
        }
        started = true; frames = ring.map((f) => f.pcm); ring = []; ringMs = 0;
      }
      frames.push(frame.pcm);
      spent += frame.ms;
      if (loud) { voiced += frame.ms; quiet = 0; } else quiet += frame.ms;
      if (voiced >= needMs && quiet >= gapMs) return 'done';
      if (spent >= limitMs) {
        if (voiced >= needMs) return 'done';
        reset();
        return 'retry';
      }
      return 'voice';
    },
    /** 切り出した音（16kHz s16le）を 1 つにまとめて渡し、手元からは消す */
    take() {
      const size = frames.reduce((n, b) => n + b.byteLength, 0), out = new Uint8Array(size);
      let at = 0;
      for (const b of frames) { out.set(new Uint8Array(b), at); at += b.byteLength; }
      reset();
      return out;
    },
    reset,
    voicedMs: () => voiced,
  };
}
