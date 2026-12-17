import { expect, it } from 'vitest';
import { selectTools } from '../../../src/main/agents/tool-selection';

const browser = ['browser_open', 'browser_snapshot', 'browser_text', 'browser_click', 'browser_fill', 'browser_press'];
const names = [...browser, 'computer_windows', 'content_open', 'content_draw', 'content_list'];
const tools = names.map(name => ({ name, description: '', inputSchema: {}, run: async () => '' }));
const selected = (text: string, paths?: string[]) => selectTools(tools, text, paths).tools.map(t => t.name);

it.each(['example.com を開いて見出しだけ答えて', 'Open https://test.example and read only the headings', 'ブラウザーで検索して'])(
  'Web の依頼には開く・読む・押す・入れるをまとめて渡す (%s)', text => {
    expect(selected(text)).toEqual(browser);
  });

it('続けて本文の翻訳を頼まれたら開いているページを読める', () => {
  const text = '本文の段落を日本語に訳してください。';
  const followup = selectTools(tools, text, undefined, 'example.com を開いて見出しだけ答えて');
  expect(followup.tools.map(t => t.name)).toEqual(browser);
  expect(followup.guide).toContain('browser_snapshot');
  expect(selected(text)).toEqual(names);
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

it('メモ帳の操作はブラウザーで事前確認せず、追記指定や項目の順序を保つよう伝える', () => {
  const {guide} = selectTools(tools, 'メモ帳の内容を消さず、次の行に追記して');
  expect(guide).toContain('never browser tools');
  expect(guide).toContain('append or newline');
  expect(guide).toContain('say nothing after a successful action');
  expect(selected('メモ帳の次の行に入力して')).not.toContain('browser_press');
  expect(selected('メモ帳のファイルメニューを読んで')).not.toContain('browser_snapshot');
  expect(selected('検索した結果をメモ帳に追記して')).toContain('browser_open');
  expect(selectTools(tools, 'メモ帳のファイルメニューを開いて読んで').guide).toContain('all returned labels in order');
  expect(selectTools(tools, 'ブラウザーの見出しをメモ帳に書いて').guide).not.toContain('never browser tools');
});

it('起動の案内は成功後に黙るよう伝える', () => {
  const pc = [...tools, { name: 'computer_open', description: '', inputSchema: {}, run: async () => '' }];
  expect(selectTools(pc, 'エクスプローラーを開いて').guide).toContain('say nothing after opening an app');
});

it('窓を開く依頼・複数の操作先・続きの依頼を区別する', () => {
  expect(selected('画像の窓を出して')).toEqual(['content_open', 'content_draw', 'content_list']);
  expect(selectTools(tools, 'Show an image window').firstTool).toBe('content_open');
  expect(selectTools(tools, '画像の窓を閉じて').firstTool).toBe('required');
  expect(selectTools(tools, 'Read the website and show a content window').firstTool).toBe('required');
  expect(selectTools(tools, 'こんにちは').firstTool).toBeUndefined();
  expect(selected('ブラウザーの見出しをメモ帳に書いて')).toEqual([...browser, 'computer_windows']);
  expect(selected('Read the website and show a content window')).toEqual(names.filter(n => n !== 'computer_windows'));
  expect(selected('続きをお願い')).toEqual(names);
});

it('起動・閲覧・追記・複合依頼にそれぞれ必要な道具を残す', () => {
  const pc = [...tools, ...['computer_open','computer_calculate','computer_elements','computer_type','computer_click','computer_wait_until']
    .map(name => ({ name, description:'', inputSchema:{}, run:async () => '' }))];
  for (const text of ['エクスプローラー開いてみて。','新しいエクスプローラーを開いて','メモ帳を開いて','Open File Explorer',
    '設定アプリでディスプレイを開いて','エクスプローラーでダウンロードのフォルダーを開いて',
    'ペイント開いてみて。','ペイントを開いて','ペイントを開いてみて','Paint を開いて','Open Paint','フォトを開いて','電卓を開いて']) {
    const selection = selectTools(pc,text);
    expect(selection.firstTool).toBe('computer_open');
    expect(selection.tools.map(t => t.name)).toEqual(['computer_open','computer_windows','computer_wait_until']);
    expect(selection.guide).toContain('unverified');
  }
  expect(selectTools(pc,'お願い。',undefined,'','エクスプローラーを開き直してみましょうか?').firstTool).toBe('computer_open');
  expect(selectTools(pc,'お願い。',undefined,'','ペイントはまだ開けていないので、もう一度試しますか?').firstTool).toBe('computer_open');
  expect(selectTools(pc,'お願い。').firstTool).toBeUndefined();
  expect(selectTools(pc,'電卓で 12×34').firstTool).toBe('computer_calculate');
  expect(selectTools(pc,'Chrome で新しいタブを開いて検索して').firstTool).toBe('browser_open');
  expect(selectTools(pc,'エクスプローラーの中身を確認して').tools.map(t=>t.name)).toEqual(['computer_windows','computer_elements']);
  expect(selectTools(pc,'開いているメモ帳に一文足して').tools.map(t=>t.name)).toEqual(['computer_windows','computer_elements','computer_type']);
  expect(selectTools(pc,'ペイントで丸を描いて').tools.map(t=>t.name)).toContain('computer_open');
  for (const text of ['エクスプローラーを開かないで','メモ帳を開いてから入力','メモ帳のファイルメニューを開いて',
    'AOMプリセッツのフォルダ開いて。','example.com を開いて見出しだけ答えて','open the file menu','Open https://test.example']) {
    expect(selectTools(pc,text).firstTool).not.toBe('computer_open');
  }
});

it('Mac のアプリ名（Finder・TextEdit・計算機・Safari など）も言い回しとして判定する', () => {
  const pc = [...tools, ...['computer_open','computer_calculate','computer_elements','computer_type','computer_click','computer_wait_until']
    .map(name => ({ name, description:'', inputSchema:{}, run:async () => '' }))];
  for (const text of ['Finder でダウンロードを開いて','テキストエディットを開いて','TextEdit を開いて',
    '計算機を開いて','システム設定でディスプレイを開いて','Open Finder','Open TextEdit']) {
    expect(selectTools(pc, text).firstTool).toBe('computer_open');
  }
  expect(selectTools(pc, '計算機で 12×34').firstTool).toBe('computer_calculate');
  expect(selectTools(pc, 'お願い。', undefined, '', 'Finder を開きましょうか?').firstTool).toBe('computer_open');
  expect(selectTools(pc, 'Finder の中身を確認して').tools.map(t => t.name)).toEqual(['computer_windows','computer_elements']);
  expect(selectTools(pc, '開いているテキストエディットに一文足して').tools.map(t => t.name))
    .toEqual(['computer_windows','computer_elements','computer_type']);
  expect(selectTools(pc, 'Safari で新しいタブを開いて検索して').firstTool).toBe('browser_open');
  expect(selectTools(pc, 'Safari で example.com を開いて見出しだけ答えて').tools.map(t => t.name)).toEqual(browser);
});

it('computer_open が無い Mac でも Finder と TextEdit の依頼を PC 操作の道具に回す', () => {
  const macNames = [...browser, 'computer_windows', 'computer_elements', 'computer_click', 'computer_type',
    'computer_wait_until', 'content_open', 'content_draw', 'content_list'];
  const macTools = macNames.map(name => ({ name, description: '', inputSchema: {}, run: async () => '' }));
  const computerTools = ['computer_windows', 'computer_elements', 'computer_click', 'computer_type', 'computer_wait_until'];
  for (const text of ['Finder でダウンロードを開いて', 'テキストエディットで hello と書いて', 'TextEdit で hello と書いて']) {
    const selection = selectTools(macTools, text);
    expect(selection.operation).toBe(true);
    expect(selection.tools.map(t => t.name)).toEqual(computerTools);
    expect(selection.guide).toContain('never browser tools');
    expect(selection.guide).toContain('If computer_open is unavailable');
  }
  const append = selectTools(macTools, 'テキストエディットに追記して');
  expect(append.firstTool).toBe('required');
  expect(append.tools.map(t => t.name)).toEqual(['computer_windows', 'computer_elements', 'computer_type']);
  expect(selectTools(macTools, 'Finder の中身を確認して').tools.map(t => t.name))
    .toEqual(['computer_windows', 'computer_elements']);
});
