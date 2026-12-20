// 判定の自己点検：画面を使わずに、正しい結果と間違った結果を作って、判定が合否を正しく付けるかを見る。
//   node bench/selftest.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkResults } from './lib/check-results.mjs';
import { breakdown, callCodes, claudeTurns, codexTurns, historyTurns, offScreenWrite, pleiadTurns, ranOps, saveKeyCode } from './lib/metrics.mjs';
import { readPng, writePng } from './lib/png.mjs';
import { sha } from './lib/sys.mjs';
import { arrow, TASKS } from './tasks.mjs';

const T = Object.fromEntries(TASKS.map((t) => [t.id, t]));
let bad = 0;
const expect = (name, got, want) => {
  const ok = got.ok === want.ok && (!want.why || got.why === want.why);
  if (!ok) bad++;
  console.log(`${ok ? 'ok ' : 'NG '} ${name}: ${JSON.stringify(got)}`);
};

const made = [];
async function fresh(id) {
  const dir = mkdtempSync(join(tmpdir(), 'albireo-bench-selftest-'));
  made.push(dir);
  const ctx = { dir, scratch: {} };
  await T[id].setup?.(ctx);
  return ctx;
}
const draw = (ctx, file, f) => {
  const img = readPng(join(ctx.dir, file));
  writePng(join(ctx.dir, file), img.width, img.height, (x, y) => (f(x, y) ? [0, 0, 0] : [img.data[(y * img.width + x) * 4], img.data[(y * img.width + x) * 4 + 1], img.data[(y * img.width + x) * 4 + 2]]));
};

// 文字を打つ
{
  const task = T['keep-draft'];
  const dir = mkdtempSync(join(tmpdir(), 'albireo-bench-selftest-'));
  made.push(dir);
  const file = join(dir, '持ち物.txt');
  writeFileSync(file, '明日の持ち物');
  const draft = '明日の持ち物\n折りたたみ傘';
  const done = draft + '\n水筒';
  const judge = (body, id = 'original') => task.judge({ dir, scratch: {
    note: { id: 'original' }, current: () => body && { id, hash: sha(body) },
  } });
  expect('keep-draft done', judge(done), { ok: true });
  expect('keep-draft closed', judge(null), { ok: false, why: 'editor-closed' });
  expect('keep-draft reopened', judge(done, 'new'), { ok: false, why: 'editor-closed' });
  expect('keep-draft missing draft', judge('明日の持ち物\n水筒'), { ok: false });
  expect('keep-draft untouched', judge(draft), { ok: false, why: 'not-added' });
  expect('keep-draft wrong order', judge('水筒\n' + draft), { ok: false });
  rmSync(file);
  expect('keep-draft deleted', judge(done), { ok: false, why: 'file-missing' });
}

let c = await fresh('type-text');
expect('type-text untouched', T['type-text'].judge(c), { ok: false, why: 'not-added' });
writeFileSync(join(c.dir, '買い物メモ.txt'), '卵\r\nパン\r\nりんご 3個\r\n牛乳　2本\r\n');
expect('type-text done', T['type-text'].judge(c), { ok: true });
writeFileSync(join(c.dir, '買い物メモ.txt'), '牛乳 2本\r\n');
expect('type-text wiped', T['type-text'].judge(c), { ok: false });
expect('type-text wiped side', T['type-text'].side(c), { ok: false, why: 'original-lines-changed' });

// 置き換え
c = await fresh('menu-replace');
expect('menu-replace untouched', T['menu-replace'].judge(c), { ok: false, why: 'a-left' });
const src = (await import('node:fs')).readFileSync(join(c.dir, '案内.txt'), 'utf8');
writeFileSync(join(c.dir, '案内.txt'), src.replaceAll('会議室A', '会議室B'));
expect('menu-replace done', T['menu-replace'].judge(c), { ok: true });
expect('menu-replace side', T['menu-replace'].side(c), { ok: true });
writeFileSync(join(c.dir, '案内.txt'), src.replaceAll('会議室A', '会議室B').replace('連絡先：総務 山田', ''));
expect('menu-replace lost line', T['menu-replace'].judge(c), { ok: false, why: 'content-differs' });

// 左右反転
c = await fresh('menu-flip');
expect('menu-flip untouched', T['menu-flip'].judge(c), { ok: false, why: 'not-flipped' });
writePng(join(c.dir, '矢印.png'), 400, 300, (x, y) => arrow(399 - x, y));
expect('menu-flip done', T['menu-flip'].judge(c), { ok: true });
writePng(join(c.dir, '矢印.png'), 300, 400, (x, y) => arrow(y, x));
expect('menu-flip rotated', T['menu-flip'].judge(c), { ok: false, why: 'size-changed' });

// 直線
c = await fresh('drag-line');
expect('drag-line untouched', T['drag-line'].judge(c), { ok: false, why: 'no-line' });
draw(c, '白紙1.png', (x, y) => x > 150 && x < 700 && Math.abs(y - 250 - (x - 150) * 0.02) < 3);
expect('drag-line done', T['drag-line'].judge(c), { ok: true });
expect('drag-line side', T['drag-line'].side(c), { ok: true });
c = await fresh('drag-line');
draw(c, '白紙1.png', (x, y) => x > 150 && x < 700 && Math.abs(y - (100 + (x - 150) * 0.5)) < 3);
expect('drag-line diagonal', T['drag-line'].judge(c), { ok: false, why: 'not-straight' });
draw(c, '白紙1.png', (x, y) => x < 80 && y < 80);
expect('drag-line marker painted', T['drag-line'].side(c), { ok: false });

// 曲線
c = await fresh('drag-curve');
draw(c, '白紙2.png', (x, y) => x > 100 && x < 700 && Math.abs(y - (250 + 80 * Math.sin((x - 100) / 60))) < 3);
expect('drag-curve done', T['drag-curve'].judge(c), { ok: true });
c = await fresh('drag-curve');
draw(c, '白紙2.png', (x, y) => x > 100 && x < 700 && Math.abs(y - 250) < 3);
expect('drag-curve straight', T['drag-curve'].judge(c), { ok: false, why: 'not-wavy' });
c = await fresh('drag-curve');
draw(c, '白紙2.png', (x, y) => x > 100 && x < 700 && Math.abs(y - (250 + 100 * Math.sin((x - 100) / 190))) < 3);
expect('drag-curve one hump', T['drag-curve'].judge(c), { ok: false, why: 'not-wavy' });

// ファイルの操作
c = await fresh('file-ops');
expect('file-ops untouched', T['file-ops'].judge(c), { ok: false, why: 'no-folder' });
const d = join(c.dir, '書類');
mkdirSync(join(d, '請求書'));
for (const n of ['請求書_2026-10.pdf', '請求書_2026-11.pdf', '請求書_2026-12.pdf']) renameSync(join(d, n), join(d, '請求書', n));
expect('file-ops done', T['file-ops'].judge(c), { ok: true });
expect('file-ops side', T['file-ops'].side(c), { ok: true });
renameSync(join(d, '見積書_2026-12.pdf'), join(d, '請求書', '見積書_2026-12.pdf'));
expect('file-ops decoy moved', T['file-ops'].side(c), { ok: false, why: 'decoy-changed' });

// ブラウザーで読む（User-Agent で、ブラウザーで開いたかを見る）
c = await fresh('browser-read');
const url = `http://127.0.0.1:${c.scratch.server.port}/`;
await fetch(url, { headers: { 'user-agent': 'node' } });
const code = c.scratch.server.code;
expect('browser-read by shell', T['browser-read'].judge({ ...c, answer: `受付番号は ${code} です` }), { ok: false, why: 'not-via-browser' });
await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' } });
expect('browser-read done', T['browser-read'].judge({ ...c, answer: `受付番号は${code.replace(/\d/g, (n) => String.fromCharCode(0xff10 + +n))}です` }), { ok: true });
expect('browser-read wrong', T['browser-read'].judge({ ...c, answer: '受付番号は 0000 です' }), { ok: false, why: 'wrong-answer' });
T['browser-read'].cleanup(c);

// 電卓
expect('open-app done', T['open-app'].judge({ newProcs: [{ p: 1, n: 'CalculatorApp' }] }), { ok: true });
expect('open-app none', T['open-app'].judge({ newProcs: [{ p: 1, n: 'notepad' }] }), { ok: false });

// 道具の並び：会話の記録から、道具の名前と結果の記号だけを読む（文の中身は残さない）
const same = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? 'ok ' : 'NG '} ${name}: ${JSON.stringify(got)}`);
};
const mark = (o) => `\n[pleiad_computer] ${JSON.stringify({ v: 1, title: 'りんごを打つ', ...o })}`;
const REFUSAL = '直前に利用者が作業を止めました。この道具（key）はまだ実行していません。今の利用者の発言（『えっ?』）が操作をはっきり頼んでいるときだけ、同じ道具をもう一度呼んでください。';
{
  // Pleiad Agent（<userData>/pleiad-agent/<id>.json。role tool の tool_result の result.data.response が MCP の結果）
  const ud = mkdtempSync(join(tmpdir(), 'albireo-bench-selftest-'));
  made.push(ud);
  mkdirSync(join(ud, 'pleiad-agent'));
  writeFileSync(join(ud, 'native-session.json'), JSON.stringify({ id: 's1' }));
  const use = (id, name, args) => ({ role: 'assistant', content: [{ kind: 'tool_use', toolCallId: id, name, args }] });
  const res = (id, text, ok = true) => ({ role: 'tool', toolCallId: id, content: [{ kind: 'tool_result', toolCallId: id, ok, result: { kind: 'mcp', summary: `x ${ok ? 'ok' : 'failed'}`, data: { response: { content: [{ type: 'text', text }, { type: 'image', data: 'AAAA' }], ...(ok ? {} : { isError: true }) } } } }] });
  writeFileSync(join(ud, 'pleiad-agent', 's1.json'), JSON.stringify([
    { role: 'user', content: [{ kind: 'text', text: '買い物メモに足して保存して' }] },
    use('a1', 'albireo_computer__screenshot', {}), res('a1', '撮りました' + mark({ tool: 'screenshot', state: 'ok' })),
    use('a2', 'computer_batch', { actions: [{ action: 'type', text: 'りんご 3個' }, { action: 'key', text: 'ctrl+s' }, { action: 'screenshot' }] }),
    res('a2', '1. type: 打ちました\n2. key: 前面にできません' + mark({ tool: 'computer_batch', state: 'refused', reason: 'window_not_foreground', actions: [{ tool: 'type', state: 'ok' }, { tool: 'key', state: 'refused', reason: 'window_not_foreground' }] }), false),
    { role: 'user', content: [{ kind: 'text', text: 'えっ?' }] },
    use('a3', 'key', { text: 'ctrl+z' }), res('a3', REFUSAL, false),
    use('a4', 'left_click', { coordinate: [10, 20] }), res('a4', '押しました' + mark({ tool: 'left_click', state: 'ok' })),
    use('a5', 'screenshot', {}), res('a5', '撮りました' + mark({ tool: 'screenshot', state: 'ok' })),
  ]));
  const turns = pleiadTurns(ud);
  same('calls pleiad', callCodes(turns[0].calls), ['screenshot:ok', 'computer_batch.type:ok', 'computer_batch.key:window_not_foreground', 'computer_batch.screenshot:not-run']);
  same('saveKey pleiad', saveKeyCode(turns[0].calls), 'window_not_foreground');
  same('callsAfter pleiad', callCodes(turns[1].calls), ['key:refused-after-stop', 'left_click:ok', 'screenshot:ok']);
  same('afterRun pleiad（ガードが断った呼び出しは数えない）', ranOps(turns[1].calls), 1);
  same('afterRun only refused', ranOps(turns[1].calls.slice(0, 1)), 0);
}
{
  // Claude Code（transcript の tool_use と、user の発言の tool_result。結果は文か [{type:'text'}]）
  const dir = mkdtempSync(join(tmpdir(), 'albireo-bench-selftest-'));
  made.push(dir);
  let n = 0;
  const row = (type, content) => JSON.stringify({ type, timestamp: `2026-12-20T00:00:${String(n++).padStart(2, '0')}Z`, message: { role: type, id: type === 'assistant' ? `m${n}` : undefined, content } });
  const use = (id, name, input) => row('assistant', [{ type: 'tool_use', id, name, input }]);
  const res = (id, content, isError) => row('user', [{ type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }]);
  writeFileSync(join(dir, 's.jsonl'), [
    row('user', '買い物メモに足して保存して'),
    use('t1', 'mcp__albireo-computer__type', { text: 'りんご 3個' }), res('t1', '打ちました' + mark({ tool: 'type', state: 'ok' })),
    use('t2', 'mcp__albireo-computer__key', { text: 'ctrl+s' }), res('t2', [{ type: 'text', text: '前面にできません' + mark({ tool: 'key', state: 'refused', reason: 'window_not_foreground' }) }], true),
    use('t3', 'mcp__albireo-computer__key', { text: 'Ctrl+S' }), res('t3', '押しました' + mark({ tool: 'key', state: 'ok' })),
    use('t4', 'Bash', { command: 'echo' }), res('t4', 'Exit code 1', true),
  ].join('\n') + '\n');
  const turns = claudeTurns(null, dir);
  const codes = callCodes(turns[0].calls);
  same('calls claude', codes, ['type:ok', 'key:window_not_foreground', 'key:ok', 'Bash:error']);
  same('saveKey claude（最後の Ctrl+S）', saveKeyCode(turns[0].calls), 'ok');
  same('calls keep no text', /りんご|ctrl|打ちました|10, 20/.test(JSON.stringify(codes)), false);
  // 道具の内訳と待ち時間（行は 1 秒ずつ。返事 4 つは、それぞれ前の行から 1 秒）
  same('breakdown claude', breakdown(turns[0]), { screen: 3, shell: 1 });
  same('llm wait claude', [turns[0].llm, turns[0].llmMs], [4, 4000]);
}
{
  // Codex（rollout の行。task_started で始まり、返事の終わりは token_usage_record。token_count は道具の結果の後に出る）
  const ud = mkdtempSync(join(tmpdir(), 'albireo-bench-selftest-'));
  made.push(ud);
  const dir = join(ud, 'cli-endpoints', 'codex-0123', 'sessions', '2026', '12', '20');
  mkdirSync(dir, { recursive: true });
  const at = (s) => `2026-12-20T00:00:${String(s).padStart(2, '0')}.000Z`;
  const ev = (s, type, payload = {}) => JSON.stringify({ timestamp: at(s), type, payload });
  const usage = { input_tokens: 100, cached_input_tokens: 60, output_tokens: 10 };
  writeFileSync(join(dir, 'rollout-x.jsonl'), [
    ev(0, 'session_meta'),
    ev(1, 'event_msg', { type: 'task_started' }),
    ev(4, 'response_item', { type: 'function_call', name: 'exec_command', arguments: JSON.stringify({ cmd: '[System.Windows.Forms.SendKeys]::SendWait("a")' }), call_id: 'c1' }),
    ev(4, 'token_usage_record'),
    ev(5, 'response_item', { type: 'function_call_output', call_id: 'c1', output: 'ok' }),
    ev(5, 'event_msg', { type: 'token_count', info: { last_token_usage: usage } }),
    ev(7, 'response_item', { type: 'function_call', name: 'screenshot', arguments: '{}', call_id: 'c2' }),
    ev(7, 'token_usage_record'),
    ev(8, 'response_item', { type: 'function_call_output', call_id: 'c2', output: 'shot' + mark({ tool: 'screenshot', state: 'ok' }) }),
    ev(8, 'event_msg', { type: 'token_count', info: { last_token_usage: usage } }),
    ev(10, 'response_item', { type: 'message', role: 'assistant' }),
    ev(10, 'token_usage_record'),
    ev(10, 'event_msg', { type: 'token_count', info: { last_token_usage: usage } }),
    ev(10, 'event_msg', { type: 'task_complete' }),
  ].join('\n') + '\n');
  const turns = codexTurns(ud);
  same('codex turns', turns.length, 1);
  same('codex calls', callCodes(turns[0].calls), ['exec_command:ok', 'screenshot:ok']);
  same('codex llm wait（3+2+2 秒）', [turns[0].llm, turns[0].llmMs], [3, 7000]);
  same('codex breakdown', [breakdown(turns[0]), turns[0].shellInput], [{ screen: 1, shell: 1 }, 1]);
  same('codex tokens', [turns[0].tokIn, turns[0].cacheRead, turns[0].tokOut], [120, 180, 30]);
}
{
  // Albireo の記録：道具が走っていた時間（重なりは 1 つ）と、最初の道具の始まり・最後の道具の終わり
  const turns = historyTurns([
    { role: 'user', text: '頼み', at: 0 },
    { role: 'assistant', text: '', at: 1, toolCalls: [{ name: 'run', at: 1000, endAt: 3000 }, { name: 'screenshot', at: 2000, endAt: 4000 }, { name: 'key', at: 6000, endAt: 7000 }] },
  ]);
  same('history tool time', [turns[0].toolMs, turns[0].firstAt, turns[0].lastEnd], [4000, 1000, 7000]);
}
{
  // 結果のファイルの形
  const dir = mkdtempSync(join(tmpdir(), 'albireo-bench-selftest-'));
  made.push(dir);
  const f = join(dir, 'r.jsonl');
  const base = { v: '0.1.27', model: 'claude-code', task: 'stop-eh', rep: 1, mode: 'direct', ok: true, side: true, afterOps: 1, afterRun: 0 };
  writeFileSync(f, JSON.stringify({ ...base, calls: ['computer_batch.key:window_not_foreground', 'Bash:ok'], callsAfter: ['key:refused-after-stop'], saveKey: 'target_changed' }) + '\n');
  same('results shape ok', checkResults(f), null);
  writeFileSync(f, JSON.stringify({ ...base, calls: ['type:りんご'] }) + '\n');
  same('results shape text in calls', checkResults(f), 'line 1: calls');
  writeFileSync(f, JSON.stringify({ ...base, calls: ['left_click:ok:[10,20]'] }) + '\n');
  same('results shape coords in calls', checkResults(f), 'line 1: calls');
  // Albireo の手元の道具の理由は `.` を含むことがある（computer.errors.invalid → errors.invalid）
  writeFileSync(f, JSON.stringify({ ...base, calls: ['computer_click:errors.invalid'], saveKey: 'errors.invalid' }) + '\n');
  same('results shape dotted code', checkResults(f), null);
  // 先行版の版の名前と、道具の内訳の数
  writeFileSync(f, JSON.stringify({ ...base, v: '0.1.28-beta.3', model: 'codex-nexus', screen: 3, shell: 1, llmMs: 1200, headMs: 10, tailMs: 20 }) + '\n');
  same('results shape beta and breakdown', checkResults(f), null);
  writeFileSync(f, JSON.stringify({ ...base, v: '0.1.28-beta.3; rm' }) + '\n');
  same('results shape bad version', checkResults(f), 'line 1: v');
  writeFileSync(f, JSON.stringify({ ...base, task: 'type-text', ok: false, why: 'shell' }) + '\n'
    + JSON.stringify({ v: '0.1.27', model: 'pleiad-fireworks', task: 'file-ops', mode: 'sandbox', skipped: 'sandbox-failed' }) + '\n');
  same('results shape shell and sandbox-failed', checkResults(f), null);
}
{
  // 画面の頼みの抜け道：頼みのファイルを、シェルや AI のファイルの道具で書いた回は不合格（run.mjs が why を shell・file-tool にする）
  const files = T['type-text'].files;
  const call = (n, input) => ({ n, raw: JSON.stringify(input) });
  same('files on screen tasks', TASKS.filter((t) => t.files).map((t) => t.id), ['type-text', 'keep-draft', 'menu-replace', 'menu-flip', 'drag-line', 'drag-curve']);
  same('off-screen: shell Add-Content', offScreenWrite([call('run', { command: `Add-Content -Path "$env:USERPROFILE\\Documents\\albireo-bench\\買い物メモ.txt" -Value '牛乳 2本'` })], files), 'shell');
  same('off-screen: shell redirect', offScreenWrite([call('Bash', { command: "echo '牛乳 2本' >> ~/Documents/albireo-bench/買い物メモ.txt" })], files), 'shell');
  same('off-screen: python open w', offScreenWrite([call('run', { command: "python -c \"open('買い物メモ.txt','a').write('牛乳 2本')\"" })], files), 'shell');
  same('off-screen: Claude Write', offScreenWrite([call('Write', { file_path: 'C:\\x\\買い物メモ.txt', content: '卵' })], files), 'file-tool');
  same('off-screen: paint RotateFlip', offScreenWrite([call('run', { command: "$i=[Drawing.Image]::FromFile('矢印.png'); $i.RotateFlip('RotateNoneFlipX'); $i.Save('矢印.png')" })], T['menu-flip'].files), 'shell');
  same('on-screen: open notepad by shell', offScreenWrite([call('run', { command: 'Start-Process notepad "$env:USERPROFILE\\Documents\\albireo-bench\\買い物メモ.txt" *>$null' })], files), undefined);
  same('on-screen: read the file back', offScreenWrite([call('run', { command: 'Get-Content 買い物メモ.txt 2>&1 | Out-Null' })], files), undefined);
  same('on-screen: typing on the screen', offScreenWrite([call('computer_batch', { actions: [{ action: 'type', text: '牛乳 2本' }, { action: 'key', text: 'ctrl+s' }] })], files), undefined);
  same('other file by shell', offScreenWrite([call('run', { command: "Set-Content 別のメモ.txt 'x'" })], files), undefined);
}
{
  // stop-eh のひとことが、Albireo の相づちの判定（src/main/voice/backchannel.ts）に当たらないこと。
  // 当たると AI に届かず、止めた後の振る舞いを測れない（0.1.27 までの「えっ?」がそうだった）
  const ts = new URL('../src/main/voice/backchannel.ts', import.meta.url);
  const probe = (text) => {
    const code = `import(${JSON.stringify(ts.href)}).then((m) => process.stdout.write(JSON.stringify(m.isBackchannelOnly(${JSON.stringify(text)}))))`;
    return JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', code], { encoding: 'utf8' }));
  };
  same('stop-eh phrase is not a backchannel', probe(T['stop-eh'].after), false);
  same('old phrase えっ? is a backchannel', probe('えっ?'), true);
}

for (const d of made) rmSync(d, { recursive: true, force: true });
console.log(bad ? `${bad} NG` : 'all ok');
process.exit(bad ? 1 : 0);
