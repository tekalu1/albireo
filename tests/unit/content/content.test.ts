import { describe, expect, it } from 'vitest';
import { annotationMessage, pickReplace, place, splitClose } from '../../../src/main/content/logic';
import { imageSize } from '../../../src/main/content/image';
import { layout } from '../../../src/renderer/content/layout';

const st = (id: string, pinned: boolean, openedAt: number) => ({ id, kind: 'explain' as const, title: id, pinned, max: false, openedBy: 'ai' as const, openedAt });
// モックの机（1280×800、タスクバー 48）。星は右下（モックの res-a と同じ所）
const DESK = { w: 1280, h: 752, orb: { x: 1184, y: 664, width: 64, height: 64 } };

describe('窓の入れ替え（ピン無しは 1 枚）', () => {
  it('ピン無しの窓があれば、新しい窓はそれと入れ替わる', () => {
    expect(pickReplace([st('a', true, 1), st('b', false, 2)])).toBe('b');
    expect(pickReplace([st('a', true, 1)])).toBeUndefined();
  });
  it('並べるときは 3 枚まで。超えたら一番古いピン無しと入れ替わる', () => {
    expect(pickReplace([st('a', false, 1), st('b', false, 2)], true)).toBeUndefined();
    expect(pickReplace([st('a', false, 1), st('b', false, 2), st('c', false, 3)], true)).toBe('a');
  });
});

describe('AI が閉じる（人が固定した窓は閉じない）', () => {
  it('全部を閉じると言われても、ピンの窓は残してピンを指す', () => {
    expect(splitClose([st('a', true, 1), st('b', false, 2), st('c', false, 3)])).toEqual({ close: ['b', 'c'], keep: ['a'] });
  });
  it('ピンの窓を名指ししても閉じない', () => {
    expect(splitClose([st('a', true, 1), st('b', false, 2)], 'a')).toEqual({ close: [], keep: ['a'] });
  });
});

describe('書き込みを AI へ送る文（コメント n 件を 1 通で）', () => {
  const cs = [
    { no: 1, text: '見出しをもっと短く', x: 0.8, y: 0.2, w: 0, h: 0 },
    { no: 2, text: 'ボタンを目立たせて', x: 0.4, y: 0.45, w: 0.2, h: 0.1 },
  ];
  it('本文・見出し・1 コメント 1 行', () => {
    const m = annotationMessage('直してください', cs, 'lp.png', 'ja');
    expect(m.split('\n')).toEqual([
      '直してください',
      '',
      '[コメント 2 件]',
      '- コメント 1（lp.png・画像の点・右上（x 80%・y 20%））: 「見出しをもっと短く」',
      '- コメント 2（lp.png・画像の範囲・中央（x 40%・y 45%・幅 20%・高さ 10%））: 「ボタンを目立たせて」',
    ]);
  });
  it('本文が無ければ、コメントだけと書く。何も無ければ画像を見てと書く', () => {
    expect(annotationMessage('', cs, 'a.png', 'ja').split('\n')[0]).toBe('（コメントだけを送りました）');
    expect(annotationMessage(' ', [], 'a.png', 'ja')).toBe('（画像に書き込みました。添えた画像を見てください）');
  });
  it('場所は中心で決める', () => {
    expect(place({ x: 0.1, y: 0.8, w: 0, h: 0 }, 'ja')).toBe('左下');
    expect(place({ x: 0.1, y: 0.8, w: 0, h: 0 }, 'en')).toBe('bottom-left');
  });
});

describe('窓の置き場所（モックの机と同じ）', () => {
  const w = (id: string, kind: string, order: number, pinned = false, max = false) => ({ id, kind, pinned, max, order });
  it('説明は右の列の上（y 24・高さ 288）', () => {
    expect(layout([w('a', 'explain', 1)], DESK).get('a')).toMatchObject({ x: 696, y: 24, w: 560, h: 288 });
  });
  it('表と文書が続けば、下の段に半分ずつ（y 328・幅 272）', () => {
    const m = layout([w('a', 'explain', 1, true), w('b', 'table', 2), w('c', 'markdown', 3)], DESK);
    expect(m.get('b')).toMatchObject({ x: 696, y: 328, w: 272, h: 272, half: 'l' });
    expect(m.get('c')).toMatchObject({ x: 984, y: 328, w: 272, h: 272, half: 'r' });
  });
  it('書き込みは星の吹き出しの上まで（高さ 576）。最大化は左右いっぱい', () => {
    expect(layout([w('a', 'annotate', 1)], DESK).get('a')).toMatchObject({ y: 24, h: 576 });
    expect(layout([w('a', 'annotate', 1, false, true)], DESK).get('a')).toMatchObject({ x: 24, w: 1232, h: 576 });
  });
  it('ピンの窓が上、最大化が一番手前', () => {
    const m = layout([w('a', 'explain', 1), w('b', 'explain', 2, true)], DESK);
    expect(m.get('b')!.y).toBe(24);
    expect(m.get('b')!.z).toBeGreaterThan(m.get('a')!.z);
  });
});

describe('画像の大きさ', () => {
  it('PNG の頭から幅と高さを読む', () => {
    const b = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
    b.write('IHDR', 12, 'ascii');
    b.writeUInt32BE(640, 16);
    b.writeUInt32BE(480, 20);
    expect(imageSize(b)).toEqual({ w: 640, h: 480 });
  });
});
