import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Turn } from './turn';

// OpenCode のセッションにだけ渡す、一回限りのローカル MCP 接続。
export async function toolServer(turn: Turn) {
  const path = '/' + randomUUID();
  const server = createServer(async (req, res) => {
    if (req.url !== path || req.headers.origin || turn.signal.aborted) return res.writeHead(404).end();
    if (req.method !== 'POST') return res.writeHead(405).end();
    try {
      let body = '';
      for await (const chunk of req.setEncoding('utf8')) {
        body += chunk;
        if (body.length > 4_194_304) return res.writeHead(413).end();
      }
      const { id, method, params } = JSON.parse(body);
      if (id == null) return res.writeHead(202).end();
      let result: unknown;
      if (method === 'initialize') {
        result = {
          protocolVersion: params.protocolVersion, capabilities: { tools: {} },
          serverInfo: { name: 'albireo', version: '1.0.0' },
        };
      } else if (method === 'ping') result = {};
      else if (method === 'tools/list') {
        result = { tools: turn.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) };
      } else if (method === 'tools/call' && turn.tools.some(t => t.name === params.name)) {
        turn.signal.throwIfAborted();
        const execution = await turn.runTool(params.name, params.arguments);
        result = {
          content: execution.parts.map(p => p.type === 'text' ? p : { type: 'image', mimeType: p.mime, data: p.base64 }),
          ...(execution.isError ? { isError: true } : {}),
        };
      }
      const error = result ? undefined : { code: -32601, message: 'Unsupported request' };
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result, error }));
    } catch { res.writeHead(400).end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return {
    config: { type: 'http', name: 'albireo', url: 'http://127.0.0.1:' + port + path, headers: [] },
    close() { server.close(); server.closeAllConnections(); },
  };
}
