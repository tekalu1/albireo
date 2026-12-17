// オンボーディングの途中の進み具合・足もとの判定の単体試験。
import { describe, expect, it } from 'vitest';
import {
  progressFromState, sanitizeProgress, nextDisabled, showKeyHint, addRowVisible,
} from '../../../src/renderer/onboarding/progress.js';

describe('途中のページを覚える（起動し直したら続きから）', () => {
  it('ページ・開いたページ・つながった組・名前などを設定に書く形にする', () => {
    const p = progressFromState({
      step: 'char', seen: new Set(['agent', 'char']), agents: ['fw', 'an'],
      first: { st: 'done' }, name: 'ベガ', voice: 'calm', look: 'amber',
    });
    expect(p).toEqual({
      step: 'char', seen: ['agent', 'char'], agents: ['fw', 'an'],
      first: 'done', name: 'ベガ', voice: 'calm', look: 'amber',
    });
  });

  it('Fireworks が停止中のときは理由も残す', () => {
    const p = progressFromState({
      step: 'agent', seen: ['agent'], agents: ['fw', 'or'],
      first: { st: 'stopped', issue: 'payment' }, name: 'Albireo', voice: 'soft', look: 'gold',
    });
    expect(p.first).toBe('stopped');
    expect(p.issue).toBe('payment');
  });

  it('書いた値を読み戻せる', () => {
    const src = {
      step: 'trust', seen: ['agent', 'char', 'trust'], agents: ['fw', 'oa'],
      first: 'done', name: 'ベガ', voice: 'crisp', look: 'plat',
    };
    expect(sanitizeProgress(JSON.parse(JSON.stringify(src)))).toEqual(src);
  });

  it('壊れた値・知らない値は捨て、つながっていなければエージェントのページに戻す', () => {
    expect(sanitizeProgress(null)).toBeNull();
    expect(sanitizeProgress({})).toBeNull();
    expect(sanitizeProgress({ step: 'nope' })).toBeNull();
    const p = sanitizeProgress({
      step: 'trust', seen: ['agent', 'char', 'trust', 'x'], agents: ['an', 'bad'],
      name: 'x'.repeat(40), voice: 'loud', look: 'blue',
    });
    expect(p).toEqual({
      step: 'trust', seen: ['agent', 'char', 'trust'], agents: ['an'], name: 'x'.repeat(20),
    });
    // 鍵が無い・Fireworks が停止中だけでは先のページに進まない
    expect(sanitizeProgress({ step: 'char', seen: ['agent', 'char'], agents: [] })).toMatchObject({ step: 'agent' });
    expect(sanitizeProgress({ step: 'char', seen: ['agent', 'char'], agents: ['fw'], first: 'stopped', issue: 'billing' }))
      .toMatchObject({ step: 'agent', agents: ['fw'], first: 'stopped', issue: 'billing' });
  });

  it('Fireworks が done なら組に fw を補う', () => {
    expect(sanitizeProgress({ step: 'char', seen: ['agent', 'char'], agents: [], first: 'done' }))
      .toMatchObject({ step: 'char', agents: ['fw'], first: 'done' });
  });
});

describe('エージェントのページの足もと', () => {
  it('足す行は、鍵の有無や試した結果に関係なく最初から出す（足す欄が開いているとき・足せる組が無いときだけ隠す）', () => {
    expect(addRowVisible({ addOpen: false, leftCount: 4 })).toBe(true);
    expect(addRowVisible({ addOpen: true, leftCount: 4 })).toBe(false);
    expect(addRowVisible({ addOpen: false, leftCount: 0 })).toBe(false);
  });

  it('次へは、どの組でも 1 つつながっていれば押せる', () => {
    expect(nextDisabled({ step: 'agent', connected: false, name: 'Albireo' })).toBe(true);
    expect(nextDisabled({ step: 'agent', connected: true, name: 'Albireo' })).toBe(false);
    expect(nextDisabled({ step: 'char', connected: true, name: '  ' })).toBe(true);
    expect(nextDisabled({ step: 'char', connected: true, name: 'ベガ' })).toBe(false);
    expect(nextDisabled({ step: 'trust', connected: false, name: '' })).toBe(false);
  });

  it('鍵が空で次へを押したときだけ、キーの欄の下に一言を出す', () => {
    expect(showKeyHint({ needKey: true, busy: false, hasValue: false, connected: false })).toBe(true);
    expect(showKeyHint({ needKey: false, busy: false, hasValue: false, connected: false })).toBe(false);
    expect(showKeyHint({ needKey: true, busy: true, hasValue: false, connected: false })).toBe(false);
    expect(showKeyHint({ needKey: true, busy: false, hasValue: true, connected: false })).toBe(false);
    expect(showKeyHint({ needKey: true, busy: false, hasValue: false, connected: true })).toBe(false);
  });
});
