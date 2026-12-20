import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { elementTools } from '../../../src/main/computer/elements';
import type { Overlay } from '../../../src/main/computer/overlay';
import { pasteContent } from '../../../src/main/computer/paste';

const mock = vi.hoisted(() => {
  class Item {
    constructor(readonly data: Record<string, string | Blob>) {}
    get types() { return Object.keys(this.data); }
    async getType(type: string) { return new Blob([this.data[type]], { type }); }
  }
  let items: Item[] = [];
  return {
    ClipboardItem: Item,
    set: (value: Item[]) => { items = value; },
    clipboard: {
      read: vi.fn(async () => items),
      write: vi.fn(async (value: Item[]) => { items = value; }),
      clear: vi.fn(() => { items = []; }),
    },
  };
});
vi.mock('electron', () => mock);
const signal = new AbortController().signal;
const sendKey = vi.fn(async () => ({ parts: [] }));
const tool = elementTools({} as Overlay, undefined, undefined, sendKey).tools.find(t => t.name === 'computer_paste')!;
const input = { title: '表を貼る', html: '<table><tr><th>費用</th><td>A &amp; B</td></tr></table>' };

beforeEach(() => {
  vi.clearAllMocks();
  mock.set([]);
});
afterEach(() => vi.restoreAllMocks());

test('HTML を必須とし、不正な入力ではクリップボードに触らない', async () => {
  expect(tool.inputSchema.required).toEqual(['title', 'html']);
  for (const q of [{}, { html: 1 }, { html: ' ' }, { ...input, text: null }]) {
    await expect(tool.run(q, signal)).rejects.toThrow('computer.args');
  }
  expect(mock.clipboard.read).not.toHaveBeenCalled();
  expect(sendKey).not.toHaveBeenCalled();
});

test('表の外はそのままで、罫線を補い、指定した罫線と段落や文字の装飾を保つ', () => {
  const heading = "<H2 id='memo'>メモ</H2>";
  const list = '<ul><li>項目</li></ul>';
  const source = heading + '<table><tr><th style="color:red">見出し</th>' +
    '<td style="border:none"><p><b>値</b></p></td></tr></table>' + list;
  const { html, text } = pasteContent(source);
  expect(html.startsWith(heading)).toBe(true);
  expect(html.endsWith(list)).toBe(true);
  expect(html).toContain('<th style="border:1px solid #000;padding:4px;color:red"><p style="margin:0;text-indent:0">見出し</p>');
  expect(html).toContain('<td style="border:none"><p style="margin:0;text-indent:0"><b>値</b></p></td>');
  expect(text).toBe('メモ\n見出し\t値\n項目');
  expect(pasteContent(heading + list).html).toBe(heading + list);
});

test('空欄があっても代替の文字列の列をずらさず、空のセルも字下げを解除する', () => {
  const { html, text } = pasteContent('<table>\n<tr><td></td><td>A</td></tr>\n<tr><td>B</td><td></td></tr></table>');
  expect(text).toBe('\tA\nB\t');
  expect(html).toContain('<p style="margin:0;text-indent:0"></p>');
});

test.each([['win32', 'ctrl+v'], ['darwin', 'cmd+v']] as const)('%s の貼り付け後に元の全形式を戻す', async (os, key) => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue(os);
  const old = { 'text/plain': 'old', 'text/html': '<b>old</b>', 'text/rtf': '{rtf}', 'image/png': 'png' };
  mock.set([new mock.ClipboardItem(old)]);
  sendKey.mockImplementationOnce(async () => {
    const [item] = await mock.clipboard.read();
    expect(item.data['text/html']).toContain('<td style="border:1px solid #000;padding:4px;"><p style="margin:0;text-indent:0">A &amp; B</p>');
    expect(item.data['text/plain']).toBe('費用\tA & B');
    return { parts: [] };
  });
  await tool.run(input, signal);
  expect(sendKey).toHaveBeenCalledWith(key, input.title, signal);
  expect(mock.clipboard.write).toHaveBeenCalledTimes(2);
  const [restored] = await mock.clipboard.read();
  for (const [type, value] of Object.entries(old)) expect(await (await restored.getType(type)).text()).toBe(value);
});

test('代替の文を優先し、キー送信に失敗しても空の状態に戻す', async () => {
  sendKey.mockRejectedValueOnce(new Error('stop'));
  await expect(tool.run({ ...input, text: '代替' }, signal)).rejects.toThrow('stop');
  expect(mock.clipboard.write.mock.calls[0][0][0].data['text/plain']).toBe('代替');
  expect(mock.clipboard.clear).toHaveBeenCalledOnce();
});

test('元のクリップボードを読めないときも貼り、戻さない', async () => {
  mock.clipboard.read.mockRejectedValueOnce(new Error('unreadable'));
  await tool.run(input, signal);
  expect(sendKey).toHaveBeenCalledOnce();
  expect(mock.clipboard.write).toHaveBeenCalledOnce();
  expect(mock.clipboard.clear).not.toHaveBeenCalled();
});

test('戻せない形式だけのときも貼り、空の状態に戻す', async () => {
  mock.set([new mock.ClipboardItem({ 'text/uri-list': 'file:///a.txt' })]);
  await tool.run(input, signal);
  expect(sendKey).toHaveBeenCalledOnce();
  expect(mock.clipboard.clear).toHaveBeenCalledOnce();
});

test('貼り付け中にコピーされたものを上書きしない', async () => {
  sendKey.mockImplementationOnce(async () => {
    mock.set([new mock.ClipboardItem({ 'text/plain': 'new' })]);
    return { parts: [] };
  });
  await tool.run(input, signal);
  expect(mock.clipboard.clear).not.toHaveBeenCalled();
  expect(mock.clipboard.write).toHaveBeenCalledOnce();
});
