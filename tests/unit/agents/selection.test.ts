import { expect, it } from 'vitest';
import { selectTools } from '../../../src/main/agents/tool-selection';

const browser = ['browser_open', 'browser_snapshot', 'browser_close_tab', 'browser_close_window', 'browser_click', 'browser_fill', 'browser_press'];
const names = [...browser, 'computer_windows', 'computer_open', 'computer_click', 'computer_type', 'computer_drag',
  'computer_screenshot', 'computer_shell', 'content_open', 'content_draw', 'content_list'];
const tools = names.map(name => ({ name, description: '', inputSchema: {}, run: async () => '' }));
const selected = (text: string, paths?: string[]) => selectTools(tools, text, paths).tools.map(t => t.name);

it.each([
  'example.com を開いて見出しだけ答えて', 'Open https://test.example and read only the headings', 'ブラウザーで検索して',
  '東京のウィキペディア', 'そのページ閉じて', 'ブラウザーを閉じて', 'ペイント開いて', 'なんか絵描いてみて、このペイントで',
  'メモ帳を開いて', '今日の日付を書いて', '電卓で 12×34', 'ゆうかの DM', 'ポップイズムのディスコ―ドサーバー開いて',
  'うん', 'ハハハ', 'こんにちは', 'メモ帳の内容を消さず、次の行に追記して', '画像の窓を出して',
])('言い回しで道具を絞らず、どの発話にも全部の道具を渡す (%s)', text => {
  const selection = selectTools(tools, text);
  expect(selection.tools.map(t => t.name)).toEqual(names);
  expect(selection.firstTool).toBeUndefined();
  expect(selection.guide).toBe('');
});

it('窓からの書き込みは送信元の窓にだけ印を返すよう伝える', () => {
  for (const path of ['C:\\Temp\\albireo-content\\c17-123.png', '/tmp/albireo-content/c17-123.png']) {
    expect(selected('見出しを大きく', [path])).toEqual(['content_open', 'content_draw', 'content_list']);
    const { firstTool, guide } = selectTools(tools, '見出しを大きく', [path]);
    expect(firstTool).toBe('content_draw');
    expect(guide).toContain('c17 is open now');
    expect(guide).toContain('Always call content_draw once');
    expect(guide).toContain('Begin your reply by saying where you drew the mark');
  }
  expect(selected('これを見て', ['/tmp/c17-123.png'])).toEqual(names);
});
