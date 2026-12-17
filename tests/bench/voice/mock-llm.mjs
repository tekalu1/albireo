#!/usr/bin/env node
// 後補正の経路を鍵なしで試すための、OpenAI 互換の偽 LLM サーバー（/v1/chat/completions）。
// 既知の聞き間違いを置換して返すだけ（--delay で応答の遅さも真似られる）。
//
//   node tests/bench/voice/mock-llm.mjs --port 8787 --delay 250
//   ALBIREO_BENCH_LLM_URL=http://127.0.0.1:8787/v1 FIREWORKS_API_KEY=dummy node tests/bench/voice/run.mjs \
//     --set temporary/stt-bench/sample-ja-en --speech /path/to/speech --engine correct-cohere-2.0-q4k-gpu --stream
import { createServer } from 'node:http';

const DEFAULT_PORT = 8787;
const DEFAULT_DELAY_MS = 250;
const REPLACEMENTS = [
  ['異臭', 'イシュー'], ['異週', 'イシュー'], ['一周', 'イシュー'], ['自社部', 'GitHub'], ['時差部', 'GitHub'], ['ジサブ', 'GitHub'], ['次サブ', 'GitHub'],
  ['アルミレオ', 'アルビレオ'], ['アルビデオ', 'アルビレオ'], ['さして', '指して'], ['挿して', '指して'], ['挿して', '指して'], ['バイクを刺して', 'マイクを指して'],
];

function parseArgs(argv) {
  const args = { port: DEFAULT_PORT, delay: DEFAULT_DELAY_MS };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port') args.port = Number(argv[++i]);
    else if (argv[i] === '--delay') args.delay = Number(argv[++i]);
    else if (argv[i] === '-h' || argv[i] === '--help') { console.log('node tests/bench/voice/mock-llm.mjs [--port 8787] [--delay 250]'); process.exit(0); }
    else throw new Error(`知らない引数: ${argv[i]}`);
  }
  return args;
}

function correct(text) {
  let s = text;
  for (const [from, to] of REPLACEMENTS) s = s.replaceAll(from, to);
  return s;
}

const args = parseArgs(process.argv.slice(2));
const server = createServer((req, res) => {
  if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) { res.writeHead(404).end('not found'); return; }
  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    let json;
    try { json = JSON.parse(body); } catch { res.writeHead(400).end('bad json'); return; }
    const user = (json.messages ?? []).filter(m => m.role === 'user').map(m => m.content).join('\n');
    const text = user.split(/(?:【音声認識の結果】|Transcript:)\s*\n?/).pop().trim();
    const reply = correct(text);
    const wait = new Promise(resolve => setTimeout(resolve, args.delay));
    req.on('close', () => { /* クライアントが中止したら返さない */ });
    wait.then(() => {
      if (res.writableEnded || res.destroyed) return;
      const payload = {
        id: 'mock', object: 'chat.completion', model: json.model ?? 'mock',
        choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
        usage: { prompt_tokens: Math.ceil((body.length / 4)), completion_tokens: Math.ceil(reply.length / 2), total_tokens: 0 },
      };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
  });
});
server.listen(args.port, '127.0.0.1', () => console.log(`mock-llm: http://127.0.0.1:${args.port}/v1（遅延 ${args.delay}ms）`));
