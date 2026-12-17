// コンテンツの窓（単位 E）の単体の試験。窓の見た目と動きは Pleiad の写し（src/pleiad）で、その試験は tests/unit/content/pleiad.test.ts と
// src/pleiad/tests/browser にある。ここは Albireo の入口の側（画像の読み込み・送る文の形）だけを見る。
import { describe, expect, it } from 'vitest';
import { imageSize } from '../../../src/main/content/image';
import { commentMessage } from '../../../src/pleiad/web/comment-text.mjs';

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

describe('AI に渡す文（Pleiad の会話の中の画像と同じ形）', () => {
  // 窓に出したものはパスの無いもの（ChatRef）。ContentPage が付ける形のコメント
  const note = { id: 'n1', file: 'chat:c3:image:1', path: '', ref: { time: '14:05', what: 'image', n: 1 }, name: 'lp.png', fileKind: 'image',
    view: 'render', kind: 'point', x: 0.5, y: 0.2, w: 0, h: 0, text: '見出しを大きく' };
  it('本文の後に [コメント 1 件] と、どの回答の何番目の絵か・添付の何枚目かを書く', () => {
    const text = commentMessage('直して', [note], 'ja', new Map([['n1', 1]]) as never);
    expect(text.split('\n')[0]).toBe('直して');
    expect(text).toContain('[コメント 1 件]');
    expect(text).toContain('14:05 の回答の画像 1');
    expect(text).toContain('添付の画像 1');
    expect(text).toContain('「見出しを大きく」');
  });
  it('本文が無くてもコメントだけで送れる', () => {
    expect(commentMessage('', [note], 'ja').split('\n')[0]).not.toBe('');
  });
});
