// 読み上げの文ごとの調子（AI が文の頭に付けた印。reply-reader.mjs・reply.ts）
import { expect, it, vi } from 'vitest';
import type { Settings } from '@shared/settings';
import { createReplyReader } from '../../../src/main/voice/reply-reader.mjs';
import { replies } from '../../../src/main/voice/reply';

type Said = { text: string; tone: string };
function reader() {
  const said: Said[] = [];
  const r = createReplyReader({ say: (text, info) => said.push({ text, tone: info.tone }), phrases: { code: '', table: '', log: '' } });
  return { r, said };
}

it('英語の強調が一文字ずつ届いても読み上げには本文だけを渡す', () => {
  const { r, said } = reader();
  for (const ch of 'The **annual plan** costs less.') r.push(ch);
  r.end();
  expect(said.map(s => s.text).join('')).toBe('The annual plan costs less.');
});

it('強調が文の境目をまたいでも音声合成に星印を渡さない', () => {
  const { r, said } = reader();
  for (const ch of '[[tone:highlight]]**月払いです。年払いです。**') r.push(ch);
  r.end();
  expect(said.map(s => s.text).join('')).toBe('月払いです。年払いです。');
  expect(said[0]?.tone).toBe('highlight');
});

it('剥がした印（push の tone）を、その文にだけ付け、次の文へ引きずらない', () => {
  const { r, said } = reader();
  r.push('結論は金曜です。', 'highlight');
  r.push('理由は在庫です。');
  r.push('進めてよいですか？', 'ask');
  r.end();
  expect(said).toEqual([
    { text: '結論は金曜です。', tone: 'highlight' },
    { text: '理由は在庫です。', tone: 'normal' },
    { text: '進めてよいですか？', tone: 'ask' },
  ]);
});

it('生の印が混じった差分も、割れて届いても剥がして読む（読む文に印を残さない）', () => {
  const { r, said } = reader();
  for (const c of ['前置きです。[[to', 'ne:ale', 'rt]] この操作は', '元に戻せません。', '[tone:ASK]よろしいですか？']) r.push(c);
  r.end();
  expect(said).toEqual([
    { text: '前置きです。', tone: 'normal' },
    { text: 'この操作は元に戻せません。', tone: 'alert' },
    { text: 'よろしいですか？', tone: 'ask' },
  ]);
  expect(said.map((s) => s.text).join('')).not.toMatch(/tone/);
});

it.each(['進め[[tone:ask]]ますか？', '進めますか？[[tone:ask]]', '進めますか？[[/tone:a', '進めますか？[[tone:a'])(
  '確認の印を一文字ずつ受けても読み上げない（%s）', (reply) => {
    const { r, said } = reader();
    for (const ch of reply) r.push(ch);
    r.end();
    expect(said.map(s => s.text).join('')).toBe('進めますか？');
  },
);

it('閉じの印・未知の印・末尾の断片を読み上げない', () => {
  const { r, said } = reader();
  for (const ch of '[[tone:off]]表を[[/tone:ask]][[style:new]]出しました。[[tone:a') r.push(ch);
  r.end();
  expect(said).toEqual([{ text: '表を出しました。', tone: 'normal' }]);
});

it('読点で割った 1 文目の後ろも同じ文の調子のまま、文が終われば normal に戻す', () => {
  const { r, said } = reader();
  r.push('[[tone:highlight]]結論から言うと今日のうちに、送るのがいちばんよいです。');
  r.push('以上です。');
  r.end();
  expect(said).toEqual([
    { text: '結論から言うと今日のうちに、', tone: 'highlight' },
    { text: '送るのがいちばんよいです。', tone: 'highlight' },
    { text: '以上です。', tone: 'normal' },
  ]);
});

it('印の手前に読みかけの文があれば、そこで区切る。箇条書きの印・英語の文でも読む', () => {
  const { r, said } = reader();
  r.push('了解です[[tone:alert]]消えます。\n- [[tone:highlight]]要点はこれです。\nDone. [[tone:ask]] Shall I go on?');
  r.end();
  expect(said).toEqual([
    { text: '了解です', tone: 'normal' },
    { text: '消えます。', tone: 'alert' },
    { text: '要点はこれです。', tone: 'highlight' },
    { text: 'Done.', tone: 'normal' },
    { text: 'Shall I go on?', tone: 'ask' },
  ]);
});

it('Markdown のリンク・配列の [ は壊さず、コードの塊は読まない', () => {
  const { r, said } = reader();
  r.push('[こちら](https://example.com)を見てください。\n値は arr[0] です。\n```\n[[tone:alert]] x\n```\n');
  r.end();
  expect(said).toEqual([
    { text: 'こちらを見てください。', tone: 'normal' },
    { text: '値は arr[0] です。', tone: 'normal' },
  ]);
});

it('読み上げの区切りごとの調子を voice:speaking に載せる（前の文の調子を引きずらない）', () => {
  const speaking = vi.fn();
  const reply = replies({ synthesize: () => new Promise(() => {}) }, () => ({ lang: 'ja' }) as Settings, {
    activity: vi.fn(), play: vi.fn(), level: vi.fn(), speaking, error: vi.fn(),
  });
  reply.stream({ type: 'start', agentId: 'test', turnId: '1' });
  reply.stream({ type: 'delta', turnId: '1', text: '消えます。', tone: 'alert' });
  reply.stream({ type: 'delta', turnId: '1', text: '以上です。' });
  reply.stream({ type: 'delta', turnId: '1', text: 'いいですか？', tone: 'ask' });
  reply.stream({ type: 'end', turnId: '1', text: '消えます。以上です。いいですか？', tone: 'ask' });
  reply.meter(1, 0.5);
  reply.meter(1, 0, true);
  reply.meter(2, 0.5);
  reply.meter(3, 0.5);
  expect(speaking.mock.calls).toEqual([
    ['消えます。', false, 0, 'alert'],
    ['消えます。', true, undefined, 'alert'],
    ['以上です。', false, 0, 'normal'],
    ['いいですか？', false, 0, 'ask'],
  ]);
});
