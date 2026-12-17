// AI の会話を続けるか、新しく始めて引き継ぐか（native.ts。Pleiad の core/conversations.mjs の nativeId と引き継ぎ）
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import type { ChatMessage } from '@shared/agent';

const dir = vi.hoisted(() => ({ path: '' }));
vi.mock('electron', () => ({ app: { getPath: () => dir.path } }));
dir.path = mkdtempSync(join(tmpdir(), 'albireo-native-'));
const { agentSessionFile, handoff, plan, readAgentSession, readNative, rewindNative, saveNative, toolInput, toolResult, writeAgentSession } = await import('../../../src/main/agents/native');

afterAll(() => rmSync(dir.path, { recursive: true }));
beforeEach(() => saveNative(null));

let seq = 0;
const say = (role: ChatMessage['role'], text: string, extra: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id: 'm' + ++seq, role, text, at: seq, ...extra });

it('結んだ会話がまだ知らない発言が人の発言だけなら、その発言と添付だけを送って続ける', () => {
  const earlier = [say('user', '絵を描いて'), say('assistant', '描きました')];
  saveNative({ agent: 'a', id: 'native', through: earlier[1].id });
  const record = [...earlier, say('user', '保留の頼み'), say('user', 'くちばしだけ赤くして', { attachments: ['p.png'] })];
  const result = plan('a', record, 2, 'ja');
  expect(result.resume).toEqual({ id: 'native', prompt: '保留の頼み\n\nくちばしだけ赤くして', attachments: ['p.png'] });
  // 続けられなかったときの文（引き継ぎ）も用意する
  expect(result.prompt).toContain('同じ作業場所で既存の会話を続けます');
  expect(result.prompt.endsWith('保留の頼み\n\nくちばしだけ赤くして')).toBe(true);
});

it('別の接続先・別の AI が答えた後・記録に無い会話は続けず、引き継ぐ', () => {
  const record = [say('user', '一'), say('assistant', '二'), say('user', '三'), say('assistant', '四'), say('user', '五')];
  saveNative({ agent: 'a', id: 'native', through: record[1].id });
  expect(plan('a', record, 1, 'ja').resume).toBeUndefined();
  saveNative({ agent: 'a', id: 'native', through: record[3].id });
  expect(plan('b', record, 1, 'ja').resume).toBeUndefined();
  expect(plan('a', record, 1, 'ja').resume?.prompt).toBe('五');
  saveNative({ agent: 'a', id: 'native', through: 'gone' });
  expect(plan('a', record, 1, 'ja').resume).toBeUndefined();
});

it('前の発言が無ければ頼みだけを送り、あれば記録から組み立て直した引き継ぎの文を渡す（道具の呼び出しと結果も載せる）', () => {
  expect(plan('a', [say('user', 'こんにちは')], 1, 'en').prompt).toBe('こんにちは');
  const short = handoff([say('user', '前の頼み'), say('assistant', '前の返事')], '今の頼み', 'en');
  expect(short).toMatch(/^Continue the existing conversation in the same workspace\./);
  expect(short).toContain('Full conversation: ' + join(dir.path, 'thread.jsonl'));
  expect(short).toContain('前の返事');
  expect(short.endsWith('Current user message:\n今の頼み')).toBe(true);
  const tools = handoff([
    say('user', 'メモを書いて'),
    say('assistant', '書いたよ', { toolCalls: [{ name: 'Bash', at: 1, input: toolInput({ command: 'echo hi > C:\\work\\memo.txt', big: { a: 1 } }), result: toolResult('ok') }] }),
  ], '続き', 'ja');
  expect(tools).toContain('## ユーザーの発言');
  expect(tools).toContain('echo hi');
  expect(tools).toContain('→ ok');
  // $& などの置き換えの文字を、本文のまま渡す
  expect(handoff([say('user', '$&')], '$1', 'ja').endsWith('$1')).toBe(true);
});

it('道具の入力は文字・数・真偽の値だけを短くして残し、結果は引き継ぎに載る長さまでにする', () => {
  expect(toolInput({ path: 'a', n: 1, ok: true, deep: { x: 1 }, list: [1] })).toEqual({ path: 'a', n: 1, ok: true });
  expect(toolInput({ deep: {} })).toBeUndefined();
  expect(toolInput('text')).toBeUndefined();
  expect((toolInput({ command: 'x'.repeat(1000) })!.command as string).length).toBe(400);
  expect(toolResult('y'.repeat(5000)).text.length).toBe(800);
});

it('言い直しで記録の後ろを書き換える前に、結んだ会話が知っている所をその手前に戻して続ける', () => {
  const record = [say('user', '一'), say('assistant', '二'), say('user', '三'), say('assistant', '四')];
  saveNative({ agent: 'a', id: 'native', through: record[3].id, tokens: 5 });
  rewindNative(record, 2);
  expect(readNative()).toEqual({ agent: 'a', id: 'native', through: record[1].id, tokens: 5 });
  // 知っている所が書き換える行より前なら、そのまま
  rewindNative(record, 3);
  expect(readNative()?.through).toBe(record[1].id);
  // 手前に何も無ければ離す
  rewindNative(record, 0);
  expect(readNative()).toBeNull();
});

it('結ぶ会話を替えると、前の Pleiad Agent の会話の中身を消す', () => {
  writeAgentSession('old', [{ role: 'user' }]);
  expect(readAgentSession('old')).toEqual([{ role: 'user' }]);
  saveNative({ agent: 'a', id: 'old', through: 'm1' });
  saveNative({ agent: 'a', id: 'new', through: 'm2' });
  expect(existsSync(agentSessionFile('old'))).toBe(false);
  mkdirSync(join(dir.path, 'pleiad-agent'), { recursive: true });
  writeFileSync(agentSessionFile('broken'), '{');
  expect(readAgentSession('broken')).toBeNull();
});
