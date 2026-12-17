// 途中送信の列（steer.ts。Pleiad の createInputQueue・pendingSteers・takeDelivered の写し）と中断の記録の文（interrupt-stops.ts）
import { expect, it, vi } from 'vitest';
import { createSteers } from '../../../src/main/agents/steer';
import { interruptionNote, resumePrompt, toolStop } from '../../../src/main/agents/interrupt-stops';

const item = (id: string, text: string) => ({ id, text, via: 'text' as const });

it('区切りで取り出すと渡ったことになり、封じた後は受け取らない', () => {
  const delivered = vi.fn();
  const box = createSteers(delivered);
  expect(box.push(item('a', '一'))).toBe(true);
  expect(box.push(item('b', '二'))).toBe(true);
  expect(box.waiting).toBe(2);
  expect(box.take().map(x => x.id)).toEqual(['a', 'b']);
  expect(delivered.mock.calls.map(([x]) => x.id)).toEqual(['a', 'b']);
  box.seal();
  expect(box.push(item('c', '三'))).toBe(false);
  expect(box.rest()).toEqual([]);
});

it('流し込んだ頼みは echo の uuid で渡ったとし、まとめて取り出された分も本文から拾う', async () => {
  const delivered = vi.fn();
  const box = createSteers(delivered);
  const it = box.stream()[Symbol.asyncIterator]();
  box.push(item('a', '水曜にして'));
  box.push(item('b', '10 時から'));
  const a = (await it.next()).value!, b = (await it.next()).value!;
  expect(a.uuid).not.toBe(b.uuid);
  expect(box.inFlight).toBe(2);
  // まとめて取り出された分の replay は、最後の uuid と、つないだ本文を持つ
  expect(box.echo(b.uuid, '水曜にして\n10 時から').map(x => x.id)).toEqual(['a', 'b']);
  expect(delivered.mock.calls.map(([x]) => x.id)).toEqual(['a', 'b']);
  // 覚えていない echo（最初の頼み）は素通り
  expect(box.echo('other', '最初の頼み')).toEqual([]);
  box.seal();
  expect((await it.next()).done).toBe(true);
});

it('echo を取りこぼしても、内部のターンの終わりの後の始まりで渡ったとする（Pleiad の takeLeftovers）', async () => {
  const box = createSteers(() => {});
  const it = box.stream()[Symbol.asyncIterator]();
  box.push(item('a', '追加'));
  await it.next();
  box.resulted();
  expect(box.started().map(x => x.id)).toEqual(['a']);
  expect(box.inFlight).toBe(0);
});

it('まだ渡していない頼みは言い足しで本文を替えられ、渡せなかった分は rest で返る', async () => {
  const box = createSteers(() => {});
  box.push(item('a', '水曜'));
  expect(box.replace('a', '水曜の 10 時')).toBe(true);
  const it = box.stream()[Symbol.asyncIterator]();
  expect((await it.next()).value!.text).toBe('水曜の 10 時');
  expect(box.replace('a', 'もう流した')).toBe(false);
  box.push(item('b', 'まだ'));
  box.seal();
  expect(box.rest().map(x => x.id)).toEqual(['a', 'b']);
});

it('流し込んだ後でも、AI の側の列でまだ折り込まれていなければ、そこを書き替えて本文を替える', async () => {
  const box = createSteers(() => {});
  const parked = new Map<string, string>();
  box.setRewriter((uuid, text) => parked.has(uuid) ? (parked.set(uuid, text), true) : false);
  box.push(item('a', '閉じ'));
  const first = (await box.stream()[Symbol.asyncIterator]().next()).value!;
  parked.set(first.uuid!, first.text);
  expect(box.replace('a', '閉じて')).toBe(true);
  expect(parked.get(first.uuid!)).toBe('閉じて');
  // 折り込まれた（列から出た）後は替えられない
  parked.clear();
  expect(box.replace('a', '閉じてね')).toBe(false);
  expect(box.echo(first.uuid, '閉じて').map(x => x.text)).toEqual(['閉じて']);
});

it('中断の記録は Pleiad の文の形で、止めた道具を並べる。止めたものが無くても止まったことは伝える', () => {
  const tools = [toolStop('computer_click', { window: 3, target: '予約する' }), toolStop('shell', { command: 'npm   test\n --watch' })];
  const note = interruptionNote('ja', { at: 1, reason: 'user', tools })!;
  expect(note).toBe([
    '<albireo-interruption>',
    '[Albireo 中断の記録]\n前のターンが止まったとき（利用者が中断した）、Albireo は次のものを止めました。これは利用者の発言ではなく、Albireo からのお知らせです。',
    '',
    '実行中だったので止めたツール（結果は戻りません）:\n- computer_click: 予約する\n- shell: npm test --watch',
    '',
    '中断前の操作は一部が完了している可能性があります。現在の状態は画面とツールで確かめられます。',
    '</albireo-interruption>',
    '', '',
  ].join('\n'));
  expect(interruptionNote('en', { at: 1, reason: 'quit', tools: [] })).toContain('The previous turn stopped partway (stopped to quit Albireo).');
  expect(interruptionNote('ja', undefined)).toBeNull();
  expect(resumePrompt('ja')).toBe('続けてください');
  expect(resumePrompt('en')).toBe('Please continue.');
  expect(toolStop('x'.repeat(100), {}).tool).toHaveLength(81);
});
