// screen_annotate・screen_clear の道具の形と、スクロールで AI の印を消す見分け
import { expect, test, vi } from 'vitest';
import { z } from 'zod';
import { screenTools, scrolls } from '../../../src/main/computer/screen-tools';

test('道具の引数は title が必須で、MCP の客（zod）が読める', async () => {
  const board = { annotate: vi.fn(async () => 'ok'), clearAi: vi.fn() };
  const tools = screenTools(board);
  expect(tools.map((t) => t.name)).toEqual(['screen_annotate', 'screen_clear']);
  for (const t of tools) {
    expect((t.inputSchema as { required: string[] }).required).toContain('title');
    expect(z.fromJSONSchema(t.inputSchema as never)).toBeInstanceOf(z.ZodObject);
  }
  const schema = tools[0]!.inputSchema as any;
  expect(schema.properties.marks.items.properties.color.enum).toEqual(['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'ink']);
  expect(schema.properties.marks.items.properties.label.description).toContain('interface language');
  expect(schema.properties.mode.enum).toEqual(['replace', 'append', 'point']);
  const ac = new AbortController();
  await tools[0]!.run({ title: 't', marks: [] }, ac.signal);
  expect(board.annotate).toHaveBeenCalledWith({ title: 't', marks: [] });
  await tools[1]!.run({ title: 't' }, ac.signal);
  expect(board.clearAi).toHaveBeenCalledOnce();
});

test('scroll と、scroll を含む computer_batch を見分ける', () => {
  expect(scrolls('scroll')).toBe(true);
  expect(scrolls('computer_batch', { actions: [{ action: 'left_click' }, { action: 'scroll' }] })).toBe(true);
  expect(scrolls('computer_batch', { actions: [{ action: 'left_click' }] })).toBe(false);
  expect(scrolls('left_click')).toBe(false);
  expect(scrolls('screen_annotate', { marks: [] })).toBe(false);
});
