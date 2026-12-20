import { request } from 'node:http';
import { expect, test } from 'vitest';
import { z } from 'zod';
import { COMPUTER_TOOL_NAMES, computerTools } from '../../../src/pleiad/core/computer-use/tools.mjs';
import { createBrowserBridge } from '../../../src/pleiad/core/browser-bridge.mjs';
import { SHELL_TOOL_NAMES } from '../../../src/pleiad/core/shell-bridge.mjs';
import { createComputerServer } from '../../../src/main/computer/server';

/* eslint-disable @typescript-eslint/no-explicit-any */
function server(local: any[] = [], refused?: string, lang = 'ja') {
  const calls: string[] = [];
  const shellCalls: string[] = [];
  const reply = (res: any, text: string) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }] } }));
  };
  const computerBridge = { open: () => ({}), handle: async (req: any, res: any) => {
    let body = ''; for await (const c of req) body += c;
    const { name, arguments: args } = JSON.parse(body).params;
    calls.push(name);
    if (name === 'screenshot' && args.title) {
      res.end(JSON.stringify({ result: { content: [{ type: 'image', mimeType: 'image/png', data: 'AA==' }] } }));
      return;
    }
    reply(res, 'pleiad');
  } };
  const shellBridge = { open: () => ({}), handle: async (req: any, res: any) => {
    let body = ''; for await (const c of req) body += c;
    const { name, arguments: args } = JSON.parse(body).params;
    shellCalls.push(name);
    if ('screenshot' in args || args.command === 'fail') {
      res.end(JSON.stringify({ result: { isError: true, content: [{ type: 'text', text: 'failed' }] } }));
      return;
    }
    reply(res, 'shell');
  } };
  const browserBridge = (createBrowserBridge as any)({ handoffs: { ask() {}, wait: async () => ({}) }, closeWindow: async () => ({ closed: true }), fillSecret: async () => ({ ok: true, text: 'filled' }) });
  const s = createComputerServer({ computerBridge, browserBridge, shellBridge, local: () => local, owner: async () => ({ turnId: 't', sessionId: 'albireo', signal: new AbortController().signal }), locale: () => lang, before: name => name === refused ? 'off' : undefined });
  return { s, calls, shellCalls };
}

test('run は指定時だけシェルの結果と撮影を順に返す。失敗時は撮らない', async () => {
  const { s, calls, shellCalls } = server();
  try {
    for (const lang of ['ja', 'en']) {
      const tools = s.tools(lang);
      expect(tools.find(t => t.name === 'computer_batch')?.description).toContain(lang === 'ja' ? '最後の動作の後の画面' : 'screen after the last action');
      expect(tools.find(t => t.name === 'run')?.description).toContain('shell: "powershell"');
      if (process.platform === 'win32') expect(tools.find(t => t.name === 'open_application')?.description).toContain(lang === 'ja' ? '前面化' : 'forward');
      expect(tools.find(t => t.name === 'run')?.inputSchema.properties).toMatchObject({ screenshot: { type: 'boolean' } });
    }
    const args = { title: 'check', command: 'echo' };
    expect((await s.call('run', { ...args, screenshot: false })).content).toEqual([{ type: 'text', text: 'shell' }]);
    expect(calls).toEqual([]);
    expect((await s.call('run', { ...args, screenshot: true })).content).toEqual([
      { type: 'text', text: 'shell' }, { type: 'image', mimeType: 'image/png', data: 'AA==' },
    ]);
    expect((await s.call('run', { ...args, screenshot: true, command: 'fail' })).isError).toBe(true);
    expect(calls).toEqual(['screenshot']);
    expect(shellCalls).toEqual(['run', 'run', 'run']);
  } finally { s.close(); }
});

test('run の後で撮影が拒否されてもシェルの結果は残す', async () => {
  const { s, calls, shellCalls } = server([], 'screenshot');
  try {
    const result = await s.call('run', { command: 'echo', title: 'check', screenshot: true });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'shell' }, { type: 'text', text: 'off' }]);
    expect(shellCalls).toEqual(['run']);
    expect(calls).toEqual([]);
  } finally { s.close(); }
});

test('albireo_computer は Pleiad の道具（Albireo の list_displays を足した 24）とブラウザーの 4 つ（hand_to_user はロボットの確認だけ）とシェルの 5 つと Albireo の道具を出し、どの形も zod で読める（Claude の SDK の MCP）', async () => {
  const run = async () => 'ok';
  const { s } = server([{ name: 'computer_windows', description: 'd', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, run }]);
  const tools = await s.list();
  const names = tools.map(t => t.name);
  expect(COMPUTER_TOOL_NAMES).toHaveLength(24); // Pleiad の 23 に Albireo の list_displays を足した数
  expect(SHELL_TOOL_NAMES).toEqual(['run', 'start', 'output', 'stop', 'list']);
  for (const n of [...COMPUTER_TOOL_NAMES, 'hand_to_user', 'close_browser_window', 'list_downloads', 'fill_secret', ...SHELL_TOOL_NAMES, 'computer_windows']) expect(names).toContain(n);
  const hand = tools.find(t => t.name === 'hand_to_user')!;
  expect((hand.inputSchema as any).properties.reason.enum).toEqual(['captcha']);
  expect(computerTools('ja', 'win32')).toHaveLength(24);
  for (const t of tools) expect(z.fromJSONSchema(t.inputSchema as any)).toBeInstanceOf(z.ZodObject);
  s.close();
});

test('鍵の無い呼び出しは断り、道具は名前で Pleiad の橋・シェルの橋・Albireo の道具に振り分ける', async () => {
  const { s, calls, shellCalls } = server([{ name: 'computer_windows', description: 'd', inputSchema: { type: 'object' }, run: async () => 'local' }]);
  const { url } = await s.endpoint();
  const status = await new Promise<number>(resolve => {
    const req = request(url, { method: 'POST' }, res => resolve(res.statusCode ?? 0));
    req.end('{}');
  });
  expect(status).toBe(401);
  expect((await s.call('screenshot', {})).content[0]).toEqual({ type: 'text', text: 'pleiad' });
  expect(calls).toEqual(['screenshot']);
  expect((await s.call('computer_windows', {})).content[0]).toEqual({ type: 'text', text: 'local' });
  expect((await s.call('run', { command: 'echo' })).content[0]).toEqual({ type: 'text', text: 'shell' });
  expect((await s.call('list', {})).content[0]).toEqual({ type: 'text', text: 'shell' });
  expect(shellCalls).toEqual(['run', 'list']);
  expect((await s.call('close_browser_window', {})).isError).toBe(false);
  s.close();
});

test('要素の道具の失敗は内部の鍵を出さず、次に取る動作と失敗の印の行を返す', async () => {
  const local = [
    { name: 'computer_elements', description: 'd', inputSchema: { type: 'object' }, run: async () => { throw new Error('computer.window: 6'); } },
    { name: 'computer_type', description: 'd', inputSchema: { type: 'object' }, run: async () => 'computer.inputUnverified' },
  ];
  const { s } = server(local);
  try {
    const missing = await s.call('computer_elements', { title: '要素を読む', window: 6 });
    expect(missing.isError).toBe(true);
    const text = missing.content[0].type === 'text' ? missing.content[0].text : '';
    expect(text).toContain('窓 6 は今はありません。computer_windows で一覧を取り直してください。');
    expect(text).not.toContain('computer.window');
    const line = text.split('\n').at(-1)!;
    expect(line.startsWith('[pleiad_computer] ')).toBe(true);
    expect(JSON.parse(line.slice('[pleiad_computer] '.length))).toMatchObject({ tool: 'computer_elements', state: 'failed', reason: 'window' });

    const unverified = await s.call('computer_type', { title: '文字を入れる', window: 1, n: 2, text: 'x' });
    expect(unverified.isError).toBe(true);
    expect(unverified.content[0]).toMatchObject({ type: 'text' });
    expect(unverified.content[0].type === 'text' && unverified.content[0].text).toContain('文字が入ったか確かめられませんでした');
    expect(unverified.content[0].type === 'text' && unverified.content[0].text).not.toContain('computer.inputUnverified');
  } finally { s.close(); }
});

test('要素の道具の失敗の文は英語でも次に取る動作を示す', async () => {
  const local = [{ name: 'computer_elements', description: 'd', inputSchema: { type: 'object' }, run: async () => { throw new Error('computer.window: 6'); } }];
  const { s } = server(local, undefined, 'en');
  try {
    const result = await s.call('computer_elements', { title: 'read', window: 6 });
    const text = result.content[0].type === 'text' ? result.content[0].text : '';
    expect(result.isError).toBe(true);
    expect(text).toContain('Window 6 no longer exists. List the windows again with computer_windows.');
  } finally { s.close(); }
});
