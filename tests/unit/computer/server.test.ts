import { request } from 'node:http';
import { expect, test } from 'vitest';
import { z } from 'zod';
import { COMPUTER_TOOL_NAMES, computerTools } from '../../../src/pleiad/core/computer-use/tools.mjs';
import { createBrowserBridge } from '../../../src/pleiad/core/browser-bridge.mjs';
import { SHELL_TOOL_NAMES } from '../../../src/pleiad/core/shell-bridge.mjs';
import { createComputerServer } from '../../../src/main/computer/server';

/* eslint-disable @typescript-eslint/no-explicit-any */
function server(local: any[] = []) {
  const calls: string[] = [];
  const shellCalls: string[] = [];
  const reply = (res: any, text: string) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }] } }));
  };
  const computerBridge = { open: () => ({}), handle: async (req: any, res: any) => {
    let body = ''; for await (const c of req) body += c;
    calls.push(JSON.parse(body).params.name);
    reply(res, 'pleiad');
  } };
  const shellBridge = { open: () => ({}), handle: async (req: any, res: any) => {
    let body = ''; for await (const c of req) body += c;
    shellCalls.push(JSON.parse(body).params.name);
    reply(res, 'shell');
  } };
  const browserBridge = (createBrowserBridge as any)({ handoffs: { ask() {}, wait: async () => ({}) }, closeWindow: async () => ({ closed: true }), fillSecret: async () => ({ ok: true, text: 'filled' }) });
  const s = createComputerServer({ computerBridge, browserBridge, shellBridge, local: () => local, owner: async () => ({ turnId: 't', sessionId: 'albireo', signal: new AbortController().signal }), locale: () => 'ja', before: () => undefined });
  return { s, calls, shellCalls };
}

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
