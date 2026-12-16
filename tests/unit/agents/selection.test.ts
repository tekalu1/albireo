import { expect, it } from 'vitest';
import { selectTools } from '../../../src/main/agents/tool-selection';

const names = ['browser_open', 'browser_snapshot', 'computer_windows', 'content_open', 'content_draw'];
const tools = names.map(name => ({ name, description: '', inputSchema: {}, run: async () => '' }));
const selected = (text: string, paths?: string[]) => selectTools(tools, text, paths).tools.map(t => t.name);

it.each(['example.com を開いて見出しだけ答えて', 'Open https://test.example and read only the headings'])(
  '見出しだけなら開いた結果で答える (%s)', text => {
    expect(selected(text)).toEqual(['browser_open']);
  });

it.each(['Open https://test.example and read the heading', 'ブラウザーで検索して'])(
  'Web の依頼では PC 操作を渡さない (%s)', text => {
    expect(selected(text)).toEqual(['browser_open', 'browser_snapshot']);
  });

it('窓からの書き込みは送信元の窓にだけ印を返すよう伝える', () => {
  for (const path of ['C:\\Temp\\albireo-content\\c17-123.png', '/tmp/albireo-content/c17-123.png']) {
    expect(selected('見出しを大きく', [path])).toEqual(['content_draw']);
    expect(selectTools(tools, '見出しを大きく', [path]).guide).toContain('c17');
  }
  expect(selected('これを見て', ['/tmp/c17-123.png'])).toEqual(names);
});

it('窓を開く依頼・複数の操作先・続きの依頼を区別する', () => {
  expect(selected('画像の窓を出して')).toEqual(['content_open', 'content_draw']);
  expect(selected('ブラウザーの見出しをメモ帳に書いて')).toEqual(names.slice(0, 3));
  expect(selected('Read the website and show a content window')).toEqual(names.filter(n => n !== 'computer_windows'));
  expect(selected('続きをお願い')).toEqual(names);
});
