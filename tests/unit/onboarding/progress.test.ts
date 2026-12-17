// オンボーディングの途中の進み具合・足もとの判定の単体試験。
import { describe, expect, it } from 'vitest';
import {
  progressFromState, sanitizeProgress, nextDisabled, showKeyHint, addRowVisible,
} from '../../../src/renderer/onboarding/progress.js';

describe('途中のページを覚える（起動し直したら続きから）', () => {
  it('ページ・開いたページ・つながった組・名前などを設定に書く形にする', () => {
    const p = progressFromState({
      step: 'char', seen: new Set(['agent', 'char']),
      entries: [{ a: 'cc', c: 'fw', st: 'ok' }, { a: 'cc', c: 'an', st: 'ok' }],
      name: 'ベガ', voice: 'calm', look: 'amber',
    });
    expect(p).toEqual({
      step: 'char', seen: ['agent', 'char'], agents: ['cc:fw', 'cc:an'],
      name: 'ベガ', voice: 'calm', look: 'amber',
    });
  });

  it('アカウントが止まっている組は理由も残す（接続先の名前は画面が持つ）', () => {
    const p = progressFromState({
      step: 'agent', seen: ['agent'],
      entries: [{ a: 'cc', c: 'fw', st: 'stopped', issue: 'payment' }, { a: 'cc', c: 'or', st: 'ok' }],
      name: 'Albireo', voice: 'soft', look: 'gold',
    });
    expect(p.agents).toEqual(['cc:fw', 'cc:or']);
    expect(p.stopped).toEqual({ 'cc:fw': 'payment' });
  });

  it('書いた値を読み戻せる（カスタムの接続先の鍵の名前も残す）', () => {
    const src = {
      step: 'trust', seen: ['agent', 'char', 'trust'], agents: ['cc:fw', 'cx:CUSTOM_AB12_API_KEY'],
      stopped: { 'cc:fw': 'billing' }, name: 'ベガ', voice: 'crisp', look: 'plat',
    };
    expect(sanitizeProgress(JSON.parse(JSON.stringify(src)))).toEqual(src);
  });

  it('壊れた値・知らない値は捨て、つながっていなければエージェントのページに戻す', () => {
    expect(sanitizeProgress(null)).toBeNull();
    expect(sanitizeProgress({})).toBeNull();
    expect(sanitizeProgress({ step: 'nope' })).toBeNull();
    const p = sanitizeProgress({
      step: 'trust', seen: ['agent', 'char', 'trust', 'x'], agents: ['cc:an', 'bad'],
      name: 'x'.repeat(40), voice: 'loud', look: 'blue',
    });
    expect(p).toEqual({
      step: 'trust', seen: ['agent', 'char', 'trust'], agents: ['cc:an'], name: 'x'.repeat(20),
    });
    // 鍵が無い・止まっている組だけでは先のページに進まない
    expect(sanitizeProgress({ step: 'char', seen: ['agent', 'char'], agents: [] })).toMatchObject({ step: 'agent' });
    expect(sanitizeProgress({ step: 'char', seen: ['agent', 'char'], agents: ['cc:fw'], stopped: { 'cc:fw': 'billing' } }))
      .toMatchObject({ step: 'agent', agents: ['cc:fw'], stopped: { 'cc:fw': 'billing' } });
  });

  it('旧い形（fw・an などの短い名前と first・issue）も読み戻せる', () => {
    const p = sanitizeProgress({ step: 'char', seen: ['agent', 'char'], agents: ['fw'], first: 'stopped', issue: 'billing' });
    expect(p).toMatchObject({ step: 'agent', agents: ['cc:fw'], stopped: { 'cc:fw': 'billing' } });
    expect(sanitizeProgress({ step: 'char', seen: ['agent', 'char'], agents: ['fw', 'an'] }))
      .toMatchObject({ step: 'char', agents: ['cc:fw', 'cc:an'] });
    expect(sanitizeProgress({ step: 'char', seen: ['agent', 'char'], agents: [], first: 'done' }))
      .toMatchObject({ step: 'char', agents: ['cc:fw'] });
    expect(sanitizeProgress({ step: 'agent', seen: ['agent'], agents: ['oa', 'oc'] }))
      .toMatchObject({ agents: ['cx:oa', 'oc:or'] });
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
