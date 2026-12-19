// albireo_computer: Albireo の PC 操作とブラウザーの道具を 1 つの HTTP の MCP サーバーで出す（どのエージェントからも同じ道具）。
// 形は Pleiad の core/computer-bridge.mjs と同じ（JSON-RPC 2.0 の POST・Bearer の鍵・initialize / ping / tools/list / tools/call）。
// - PC 操作は Pleiad の computer-bridge の handle に渡す
// - hand_to_user・close_browser_window・list_downloads・fill_secret は、Pleiad の browser-bridge の handle にそのまま渡す
// - シェルの run・start・output・stop・list は、Pleiad の shell-bridge の handle にそのまま渡す（同じ鍵で開く）
// - Albireo の要素の道具（computer_windows など）は、ここで呼ぶ
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { browserTools, claimToken, COMPUTER_TOOL_NAMES, computerTools, computerMarker, downloadTools, fillSecretTool, shellTools, SHELL_TOOL_NAMES } from './pleiad-host';
import type { LocalTool } from './elements';
import { isLocalFailureText, localErrorKey, localFailureText } from './local-errors';

/* eslint-disable @typescript-eslint/no-explicit-any -- Pleiad の JS の部品の境目 */
type Any = any;

export const SERVER_NAME = 'albireo_computer';
export const MCP_PATH = '/mcp';
// hand_to_user は reason が captcha だけ（Albireo の core/chrome/handoff.mjs の HANDOFF_REASONS。承認済み 2026-12-17 の 04-captcha）
const BROWSER_TOOLS = ['hand_to_user', 'close_browser_window', 'list_downloads', 'fill_secret'];
const BODY_MAX = 256_000;

export interface McpTool { name: string; description: string; inputSchema: Record<string, unknown> }
export interface McpContent { type: 'text'; text: string }
export interface McpImage { type: 'image'; mimeType: string; data: string }
export interface McpResult { isError?: boolean; content: (McpContent | McpImage)[] }

export function createComputerServer({ computerBridge, browserBridge, shellBridge, local, owner, locale, before }: {
  computerBridge: Any; browserBridge: Any; shellBridge: Any; local: () => LocalTool[];
  owner: () => Promise<Any>; locale: () => string;
  /** 道具を呼ぶ直前（Albireo の状態の札・オフのときは断る）。文字列を返したらその文で断る */
  before: (name: string, args: Record<string, unknown>) => string | undefined;
}) {
  const token = claimToken(new Map());
  let port = 0;
  // Pleiad の 3 つの橋に同じ鍵で口を開く（どれも会話ごとの Bearer。Albireo は会話が 1 本なので 1 つ）
  const computer = computerBridge.open({ origin: '', owner, locale: locale(), token });
  browserBridge.open({ origin: '', owner, locale: locale(), token });
  shellBridge.open({ origin: '', owner, locale: locale(), token });
  const auth = `Bearer ${token}`;

  function tools(lc = locale()): McpTool[] {
    const browser = [...browserTools(lc), fillSecretTool(lc), ...downloadTools(lc)].filter((t: McpTool) => BROWSER_TOOLS.includes(t.name));
    const en = lc === 'en';
    const screenshot = en
      ? 'Include the current desktop when run returns without an error. A background job may still be running. Use only for an immediate visual check.'
      : 'エラーなく応答した時点のデスクトップも返す。裏に移ったジョブは実行中の場合がある。直後の画面を見たいときだけ指定する。';
    const hints: Record<string, string> = {
      run: en
        ? 'Bash uses pipefail. On Windows pass PowerShell code directly in command with shell: "powershell". Avoid temporary .ps1 files because Windows PowerShell can misread UTF-8 comments and skip commands.'
        : 'Bash は pipefail 有効。Windows では shell: "powershell" でコードを command に直接渡す。一時 .ps1 は文字化けでコメントの次の命令が消えることがある。',
      ...(process.platform === 'win32' ? {
        open_application: en
          ? 'For a running app this attempts to bring its window forward. Verify focus before typing.'
          : '起動済みなら窓の前面化を試みる。入力前に前面の窓を確認する。',
        computer_click: en
          ? 'To bring an app forward use open_application. Clicking a numbered control activates it.'
          : '窓を前に出すには open_application を使う。要素番号をクリックするとその操作が実行される。',
      } : {}),
      computer_batch: en
        ? 'Without automatic screenshots append {"action":"screenshot"} to actions. Stop there if the next action depends on the image.'
        : '自動撮影がない場合は actions の末尾に {"action":"screenshot"} を入れる。画像で次の操作を決める場合はそこで区切る。',
      left_click_drag: en
        ? 'With path, omit both endpoint arguments.'
        : 'path を使うときは始点と終点の引数を省く。',
    };
    const tools: McpTool[] = [
      ...local().map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
      ...computerTools(lc, process.platform),
      ...browser,
      ...shellTools(lc),
    ];
    for (const tool of tools) {
      if (hints[tool.name]) tool.description += ' ' + hints[tool.name];
      if (tool.name === 'run') {
        tool.description += ' screenshot=true: ' + screenshot;
        tool.inputSchema.properties = {
          ...tool.inputSchema.properties as object,
          screenshot: { type: 'boolean', description: screenshot },
        };
      }
    }
    return tools;
  }

  /** Pleiad の橋の handle に、読み終えた本文をもう一度渡す */
  function forward(bridge: Any, req: IncomingMessage, body: Buffer, res: ServerResponse) {
    const replay = Object.assign(Readable.from([body]), { headers: req.headers, method: req.method });
    return bridge.handle(replay, res);
  }

  async function callLocal(name: string, args: Record<string, unknown>): Promise<McpResult> {
    const tool = local().find(t => t.name === name);
    if (!tool) return { isError: true, content: [{ type: 'text', text: `unknown tool: ${name}` }] };
    const lc = locale() === 'en' ? 'en' as const : 'ja' as const;
    const failure = (raw: string): McpResult => {
      const key = localErrorKey(raw);
      const reason = key.startsWith('computer.') ? key.slice('computer.'.length) : undefined;
      const marker = name.startsWith('computer_') ? '\n' + computerMarker({
        tool: name, state: 'failed', reason, title: typeof args.title === 'string' ? args.title : undefined,
      }) : '';
      const text = localFailureText(raw, lc) + marker;
      return { isError: true, content: [{ type: 'text', text }] };
    };
    const info = await owner();
    try {
      const result = await tool.run(args, info.signal);
      if (typeof result !== 'string') {
        return {
          content: result.parts.map(part => part.type === 'image'
            ? { type: 'image' as const, mimeType: part.mime, data: part.base64 }
            : { type: 'text' as const, text: part.text }),
          ...(result.isError ? { isError: true } : {}),
        };
      }
      if (isLocalFailureText(result)) return failure(result);
      return { content: [{ type: 'text', text: result }] };
    } catch (error) {
      return failure(String((error as Error)?.message ?? error));
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const reply = (status: number, body?: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    if (req.headers.authorization !== auth) return reply(401, { error: 'Unauthorized' });
    if (req.method !== 'POST' || (req.url ?? '').split('?')[0] !== MCP_PATH) return reply(405);
    if (req.headers.origin) {
      try { if (new URL(req.headers.origin).host !== req.headers.host) return reply(403); } catch { return reply(403); }
    }
    let body: Buffer, m: Any;
    try {
      const chunks: Buffer[] = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > BODY_MAX) return reply(413); chunks.push(chunk); }
      body = Buffer.concat(chunks);
      m = JSON.parse(body.toString('utf8'));
    } catch { return reply(400, { error: 'Invalid JSON' }); }
    if (m?.jsonrpc !== '2.0' || typeof m.method !== 'string') return reply(400);
    if (m.id === undefined) return reply(202);
    const ok = (result: unknown) => reply(200, { jsonrpc: '2.0', id: m.id, result });
    if (m.method === 'initialize') return ok({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: SERVER_NAME, version: '1.0.0' } });
    if (m.method === 'ping') return ok({});
    if (m.method === 'tools/list') return ok({ tools: tools() });
    if (m.method !== 'tools/call') return reply(200, { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
    const name = String(m.params?.name ?? '');
    const raw = m.params?.arguments;
    const args = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    if (name === 'run' && 'screenshot' in args) {
      const { screenshot, ...command } = args;
      if (typeof screenshot !== 'boolean') return ok({ isError: true, content: [{ type: 'text', text: 'screenshot must be boolean' }] });
      if (!screenshot) {
        m.params.arguments = command;
        body = Buffer.from(JSON.stringify(m));
      } else {
        return ok(await runWithScreenshot(command, res));
      }
    }
    const refused = before(name, args);
    if (refused) return ok({ isError: true, content: [{ type: 'text', text: refused }] });
    if (COMPUTER_TOOL_NAMES.includes(name)) return forward(computerBridge, req, body, res);
    if (BROWSER_TOOLS.includes(name)) return forward(browserBridge, req, body, res);
    if (SHELL_TOOL_NAMES.includes(name)) return forward(shellBridge, req, body, res);
    return ok(await callLocal(name, args));
  }

  async function runWithScreenshot(command: Record<string, unknown>, res: ServerResponse): Promise<McpResult> {
    // 通常の入口を順に通し、停止・オフ・撮影の制限をそれぞれに適用する。
    const connection = new AbortController();
    res.once('close', () => connection.abort());
    const turn = await owner();
    const signal = AbortSignal.any([connection.signal, turn.signal]);
    const run: McpResult = await rpc('tools/call', { name: 'run', arguments: command }, signal);
    if (run.isError || signal.aborted) return run;
    try {
      if ((await owner()).turnId !== turn.turnId) return run;
      const shot: McpResult = await rpc('tools/call', { name: 'screenshot', arguments: { title: command.title } }, signal);
      return { ...shot, content: [...run.content, ...shot.content] };
    } catch {
      return { isError: true, content: [...run.content, { type: 'text', text: 'run returned, but screenshot failed.' }] };
    }
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(error => {
      console.warn('[computer] mcp failed:', error);
      if (!res.headersSent) { res.writeHead(500); res.end(); }
    });
  });
  const ready = new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => {
    port = (server.address() as { port: number }).port;
    resolve();
  }));

  /** MCP の口（url と鍵）。エージェントの設定（Claude の mcpServers など）にそのまま渡す */
  async function endpoint() {
    await ready;
    return { url: `http://127.0.0.1:${port}${MCP_PATH}`, headers: { Authorization: auth } };
  }

  /** 組み込みの MCP の客（Fireworks 直結の経路）: HTTP で tools/list・tools/call を呼ぶ */
  async function rpc(method: string, params: object, signal?: AbortSignal): Promise<Any> {
    const { url, headers } = await endpoint();
    const res = await fetch(url, {
      method: 'POST', signal, headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const data = await res.json() as Any;
    if (data.error) throw new Error(data.error.message);
    return data.result;
  }

  return {
    endpoint,
    captureScreen: (): Promise<McpResult> => computer.captureScreen(),
    setKeyboardWindowTarget: (target: unknown) => computer.setKeyboardWindowTarget?.(target),
    tools,
    list: async (signal?: AbortSignal): Promise<McpTool[]> => (await rpc('tools/list', {}, signal)).tools,
    call: (name: string, args: unknown, signal?: AbortSignal): Promise<McpResult> => rpc('tools/call', { name, arguments: args ?? {} }, signal),
    close: () => server.close(),
  };
}

export type ComputerServer = ReturnType<typeof createComputerServer>;
