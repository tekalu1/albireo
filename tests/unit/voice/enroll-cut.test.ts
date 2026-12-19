// 声を覚えるときの 1 文ぶんの切り出し（src/renderer/voice/enroll-cut.mjs）
import { describe, expect, it } from 'vitest';
import { createEnrollCut, GAP_MS, LIMIT_MS, NEED_MS } from '../../../src/renderer/voice/enroll-cut.mjs';

const FRAME_MS = 100;
const frame = (loud: boolean, tag = 0) => ({ pcm: new Uint8Array([tag, tag]).buffer, rms: loud ? 0.05 : 0.001, ms: FRAME_MS });
const feed = (cut: ReturnType<typeof createEnrollCut>, loud: boolean, ms: number, tag = 0) => {
  const out: string[] = [];
  for (let t = 0; t < ms; t += FRAME_MS) out.push(cut.push(frame(loud, tag)));
  return out;
};

describe('createEnrollCut', () => {
  it('黙っている間は待ち、声のあとに黙ったら区切る', () => {
    const cut = createEnrollCut();
    expect(feed(cut, false, 1000).every(r => r === 'wait')).toBe(true);
    expect(feed(cut, true, NEED_MS).every(r => r === 'voice')).toBe(true);
    const tail = feed(cut, false, GAP_MS);
    expect(tail.at(-1)).toBe('done');
    expect(tail.slice(0, -1).every(r => r === 'voice')).toBe(true);
  });

  it('声が足りないうちは、黙っても区切らない', () => {
    const cut = createEnrollCut();
    feed(cut, true, NEED_MS - FRAME_MS);
    expect(feed(cut, false, GAP_MS * 2).includes('done')).toBe(false);
  });

  it('声の前の少しも残し、take のあとは手元に残さない', () => {
    const cut = createEnrollCut();
    feed(cut, false, 1000, 1);
    feed(cut, true, NEED_MS, 2);
    feed(cut, false, GAP_MS, 3);
    const pcm = cut.take();
    expect(pcm[0]).toBe(1);   // 言い始めの前（プリロール）
    expect(pcm.includes(2)).toBe(true);
    expect(cut.take().byteLength).toBe(0);
    expect(cut.voicedMs()).toBe(0);
  });

  it('声が出てから上限を過ぎても足りなければ、その文をやり直す', () => {
    const cut = createEnrollCut();
    let last = '';
    for (let t = 0; t < LIMIT_MS * 2 && last !== 'retry'; t += FRAME_MS) last = cut.push(frame(t % 1000 === 0));
    expect(last).toBe('retry');
    expect(cut.take().byteLength).toBe(0);   // やり直す文の音は捨てる
  });

  it('話し続けて上限に来たら、そこで区切る', () => {
    const cut = createEnrollCut();
    const out = feed(cut, true, LIMIT_MS);
    expect(out.at(-1)).toBe('done');
  });
});
