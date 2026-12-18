// 星へドロップした添付を、AI に渡す文と種類に直す（src/main/attach/compose.ts）。承認済み 2026-12-19。
import { describe, expect, it } from 'vitest';
import { attachKind, attachPrelude, textAttachName, withAttachPrelude } from '../../../src/main/attach/compose';

describe('添付の種類', () => {
  it('画像は image、それ以外は file', () => {
    expect(attachKind('sales.png')).toBe('image');
    expect(attachKind('photo.JPG')).toBe('image');
    expect(attachKind('anim.webp')).toBe('image');
    expect(attachKind('report.pdf')).toBe('file');
    expect(attachKind('notes.md')).toBe('file');
    expect(attachKind('noext')).toBe('file');
  });
  it('選択したテキストの名前は会話の言語で変わる', () => {
    expect(textAttachName('ja')).toBe('選択したテキスト');
    expect(textAttachName('en')).toBe('Selected text');
  });
});

describe('本文の後ろに添える文', () => {
  const pdf = { kind: 'file' as const, name: '売上レポート.pdf', path: '/tmp/attachments/drop-1.pdf' };
  const text = { kind: 'text' as const, name: '選択したテキスト', text: '一行目\n二行目' };
  const image = { kind: 'image' as const, name: 'sales.png', path: '/tmp/attachments/drop-sales.png' };

  it('ファイルは名前と写しのパスを並べ、画像は書かない', () => {
    const out = attachPrelude([image, pdf], 'ja');
    expect(out).toContain('[添付ファイル]');
    expect(out).toContain('- 売上レポート.pdf: /tmp/attachments/drop-1.pdf');
    expect(out).not.toContain('sales.png');
  });
  it('選択したテキストは引用の行にし、英語では英語の見出しにする', () => {
    expect(attachPrelude([text], 'ja')).toBe('[添付のテキスト]\n> 一行目\n> 二行目');
    expect(attachPrelude([text], 'en')).toBe('[Attached text]\n> 一行目\n> 二行目');
    expect(attachPrelude([{ ...text, truncated: true }], 'ja')).toContain('先頭 7 文字だけ');
    expect(attachPrelude([{ ...text, truncated: true }], 'en')).toContain('first 7 characters');
  });
  it('本文の後ろに空行で区切って添える。本文が空なら添える文だけ', () => {
    expect(withAttachPrelude('これについて教えて', 'P')).toBe('これについて教えて\n\nP');
    expect(withAttachPrelude('', 'P')).toBe('P');
    expect(withAttachPrelude('これについて教えて', '')).toBe('これについて教えて');
  });
  it('添えるものが無ければ空', () => {
    expect(attachPrelude([image], 'ja')).toBe('');
    expect(attachPrelude([], 'ja')).toBe('');
  });
});
