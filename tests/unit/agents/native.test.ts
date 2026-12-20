// AI の会話を続けるか、新しく始めて引き継ぐか（native.ts。Pleiad の core/conversations.mjs の nativeId と引き継ぎ）
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import type { ChatMessage } from '@shared/agent';
import { BOT_REBUILD_TOKENS } from '@shared/execution-limits';
import { REBUILD_LIMITS } from '../../../src/pleiad/core/context-rebuild.mjs';

const dir = vi.hoisted(() => ({ path: '' }));
vi.mock('electron', () => ({ app: { getPath: () => dir.path } }));
dir.path = mkdtempSync(join(tmpdir(), 'albireo-native-'));
const { agentSessionFile, handoff, plan, readAgentSession, readNative, saveNative, toolInput, workDir, toolResult, writeAgentSession } = await import('../../../src/main/agents/native');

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


it('結んだ会話の作業場所と今の作業場所が違えば resume せず、組み立て直しで続ける', () => {
  const record = [say('user', '一'), say('assistant', '二'), say('user', '三')];
  saveNative({ agent: 'a', id: 'native', through: record[1].id, workspace: join(dir.path, 'somewhere-else') });
  expect(plan('a', record, 1, 'ja').resume).toBeUndefined();
  saveNative({ agent: 'a', id: 'native', through: record[1].id, workspace: workDir() });
  expect(plan('a', record, 1, 'ja').resume?.id).toBe('native');
});

it('結んだ会話の文脈が BOT_REBUILD_TOKENS 以上なら、続けずに記録から組み立て直した引き継ぎで新しい会話を始める（Pleiad の bot の threshold）', () => {
  const earlier = [say('user', '絵を描いて'), say('assistant', '描きました')];
  const record = [...earlier, say('user', '続きをお願い')];
  // 位置の 1 つ手前までは続ける（大きさが分からない会話も続ける）
  saveNative({ agent: 'a', id: 'native', through: earlier[1].id, tokens: BOT_REBUILD_TOKENS - 1 });
  expect(plan('a', record, 1, 'ja').resume?.prompt).toBe('続きをお願い');
  saveNative({ agent: 'a', id: 'native', through: earlier[1].id });
  expect(plan('a', record, 1, 'ja').resume?.prompt).toBe('続きをお願い');
  // 位置に届いたら、続けない。新しい会話に渡す文は、続けられないときと同じ引き継ぎ（前の発言・返答と今の頼み）
  saveNative({ agent: 'a', id: 'native', through: earlier[1].id, tokens: BOT_REBUILD_TOKENS });
  const rebuilt = plan('a', record, 1, 'ja');
  expect(rebuilt.resume).toBeUndefined();
  expect(rebuilt.prompt).toContain('絵を描いて');
  expect(rebuilt.prompt).toContain('描きました');
  expect(rebuilt.prompt.endsWith('続きをお願い')).toBe(true);
});

it('画面の写しが数十枚の長い会話の組み立て直しは、続ける会話の文脈よりずっと小さい（1 往復に送る文脈の大きさ）', () => {
  // 12/19 の PC 操作の回と同じ形: 道具 105 回（道具の結果の文は中央値 375 字）・人の発言 51 件・画面の写し 60 枚（約 4 MiB の base64）
  const record: ChatMessage[] = [];
  for (let i = 0; i < 51; i++) {
    record.push(say('user', `${i + 1} 番目の頼み。ペイントで図形を描いて、色を変えて、保存して`));
    const calls = Array.from({ length: i === 50 ? 55 : 1 }, (_, k) => ({
      name: 'mcp__albireo__computer', at: k, input: toolInput({ action: 'click', x: 100 + k, y: 200 }),
      result: toolResult('クリックしました。画面の写しを撮りました。'.repeat(20)),
    }));
    record.push(say('assistant', `${i + 1} 番目の返事。やりました`, { toolCalls: calls }));
  }
  const request = say('user', '最後の頼み');
  const rebuilt = handoff(record, request.text, 'ja');
  const shots = 60, shotBase64Chars = Math.floor(4 * 1024 * 1024 * 4 / 3 / shots);
  const kept = Math.ceil(record.length * 250) + shots * shotBase64Chars; // 続ける会話が運ぶ中身（文字数。写しは base64）
  // トークンは Pleiad の組み立て直しの見積もり（混在の文で 1 字 0.70。context-rebuild.mjs の packageChars の注）
  console.log(`続ける: 約 ${Math.round(kept)} 字（写し ${shots} 枚 ${Math.round(shots * shotBase64Chars / 1000)}k 字） / 組み立て直し: ${rebuilt.length} 字（約 ${Math.round(rebuilt.length * 0.7)} トークン）`);
  expect(rebuilt.length).toBeLessThanOrEqual(REBUILD_LIMITS.packageChars + 3_000);
  expect(rebuilt.length * 20).toBeLessThan(kept);
  // 写しは 1 枚も載らない
  expect(rebuilt).not.toMatch(/base64|data:image/);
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

it('座標と範囲を残し、長い軌跡は点の途中で切らず引き継ぎの 1 行に収める', () => {
  const coords = { coordinate: [3, 4], start_coordinate: [1, 2], region: [1, 2, 3, 4], path: [[1, 2], [3, 4]] };
  expect(toolInput(coords)).toEqual(coords);
  expect(toolInput({ mixed: [[1], 2], deep: [[[1]]], invalid: [NaN] })).toBeUndefined();
  const path = Array.from({ length: 100 }, (_, i) => [i, i]);
  const input = toolInput({ path })!;
  const kept = input.path as number[][];
  expect(kept.length).toBeGreaterThan(0);
  expect(kept).toEqual(path.slice(0, kept.length));
  expect(JSON.stringify(input).length).toBeLessThanOrEqual(200);
  const context = handoff([say('user', '動かして'), say('assistant', '移動', { toolCalls: [
    { name: 'left_click_drag', at: 1, input, result: toolResult('ok') },
  ] })], '続き', 'ja');
  expect(context).toContain('left_click_drag ' + JSON.stringify(input) + ' → ok');
});

it('道具の入力と結果を引き継ぎに載る長さまでにする', () => {
  expect(toolInput({ path: 'a', n: 1, ok: true, deep: { x: 1 }, list: [1, 'x'] })).toEqual({ path: 'a', n: 1, ok: true });
  expect(toolInput({ deep: {} })).toBeUndefined();
  expect(toolInput('text')).toBeUndefined();
  expect((toolInput({ command: 'x'.repeat(1000) })!.command as string).length).toBe(400);
  expect(toolResult('y'.repeat(5000)).text.length).toBe(800);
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
