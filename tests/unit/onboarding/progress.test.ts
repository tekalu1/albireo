// オンボーディングの途中の進み具合・足もとの判定の単体試験。
import { describe, expect, it } from 'vitest';
import { progressFromState, sanitizeProgress, nextDisabled } from '../../../src/renderer/onboarding/progress.js';

describe('途中のページを覚える（起動し直したら続きから）', () => {
  it('ページ・開いたページ・つないだ組の id・名前などを設定に書く形にする', () => {
    const p = progressFromState({
      step: 'char', seen: new Set(['agent', 'char']), agent: 'claude-code@login:',
      name: 'ベガ', voice: 'calm', look: 'amber',
    });
    expect(p).toEqual({
      step: 'char', seen: ['agent', 'char'], agent: 'claude-code@login:',
      name: 'ベガ', voice: 'calm', look: 'amber',
    });
  });

  it('アカウントが止まっている組は理由も残す', () => {
    const p = progressFromState({ step: 'agent', seen: ['agent'], agent: 'fireworks-default', stopped: 'payment', name: 'Albireo' });
    expect(p).toMatchObject({ agent: 'fireworks-default', stopped: 'payment' });
    // つないでいなければ理由は書かない
    expect(progressFromState({ step: 'agent', seen: ['agent'], stopped: 'payment' }).stopped).toBeUndefined();
  });

  it('書いた値を読み戻せる（モデル名・カスタムの鍵の名前を含む id も残す）', () => {
    const src = {
      step: 'trust', seen: ['agent', 'char', 'trust'], agent: 'pleiad@CUSTOM_AB12_API_KEY:accounts/x/models/qwen3.5',
      name: 'ベガ', voice: 'crisp', look: 'plat',
    };
    expect(sanitizeProgress(JSON.parse(JSON.stringify(src)))).toEqual(src);
  });

  it('壊れた値・知らない値は捨て、つながっていなければエージェントのページに戻す', () => {
    expect(sanitizeProgress(null)).toBeNull();
    expect(sanitizeProgress({})).toBeNull();
    expect(sanitizeProgress({ step: 'nope' })).toBeNull();
    const p = sanitizeProgress({
      step: 'trust', seen: ['agent', 'char', 'trust', 'x'], agent: 'codex@login:',
      name: 'x'.repeat(40), voice: 'loud', look: 'blue',
    });
    expect(p).toEqual({ step: 'trust', seen: ['agent', 'char', 'trust'], agent: 'codex@login:', name: 'x'.repeat(20) });
    // つないでいない・止まっている組だけでは先のページに進まない
    expect(sanitizeProgress({ step: 'char', seen: ['agent', 'char'] })).toMatchObject({ step: 'agent' });
    expect(sanitizeProgress({ step: 'char', seen: ['agent', 'char'], agent: 'bad id <x>' })).toMatchObject({ step: 'agent' });
    expect(sanitizeProgress({ step: 'char', seen: ['agent', 'char'], agent: 'fireworks-default', stopped: 'billing' }))
      .toMatchObject({ step: 'agent', agent: 'fireworks-default', stopped: 'billing' });
  });
});

describe('エージェントのページの足もと', () => {
  it('次へは、組を 1 つつないでいれば押せる', () => {
    expect(nextDisabled({ step: 'agent', connected: false, name: 'Albireo' })).toBe(true);
    expect(nextDisabled({ step: 'agent', connected: true, name: 'Albireo' })).toBe(false);
    expect(nextDisabled({ step: 'char', connected: true, name: '  ' })).toBe(true);
    expect(nextDisabled({ step: 'char', connected: true, name: 'ベガ' })).toBe(false);
    expect(nextDisabled({ step: 'trust', connected: false, name: '' })).toBe(false);
  });
});
