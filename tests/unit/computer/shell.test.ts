// Pleiad の pleiad_shell（core/shell-bridge.mjs）を Albireo の薄い process.mjs で動かす確かめ。
// 実物のシェルで、run が待ちを過ぎたら止めずに裏へ移ること・output・stop・list・終わりの知らせを確かめる。
import { createServer } from 'node:http';
import { expect, test, vi } from 'vitest';
import { createShellBridge, SHELL_TOOL_NAMES, shellTools } from '../../../src/pleiad/core/shell-bridge.mjs';

/* eslint-disable @typescript-eslint/no-explicit-any */
async function open(signal = new AbortController().signal) {
  const ends: any[] = [];
  const bridge = (createShellBridge as any)({
    askPermission: async () => ({ allow: true }),
    onJobEnd: (_sessionId: string, job: any) => ends.push(job),
  });
  const port = bridge.open({
    origin: '', locale: 'ja',
    owner: async () => ({ sessionId: 'albireo', cwd: process.cwd(), mode: { scope: 'full', autonomy: 'never' }, signal, env: {} }),
  });
  const server = createServer((req, res) => { void bridge.handle(req, res); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp/shell`;
  let id = 0;
  async function call(name: string, args: object = {}) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...port.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }),
    });
    const data = await res.json() as any;
    return { text: String(data.result?.content?.[0]?.text ?? ''), isError: Boolean(data.result?.isError) };
  }
  return { bridge, call, ends, close: () => { void bridge.closeAll(); server.close(); } };
}

const windows = test.runIf(process.platform === 'win32');

windows('PowerShell の予備を一度だけ使い、複数行・日本語・$_ と終了コードを保つ', async () => {
  const { bridge, call, close } = await open();
  try {
    const standby = bridge.warmPowerShell({ cwd: process.cwd(), signal: new AbortController().signal });
    const pid = standby.pid;
    await call('run', { shell: 'bash', command: 'echo ok' });
    expect(standby.pid).toBe(pid);
    const command = `$value = @'
日本語
複数行
'@
"pid=$PID;"
$value
1,2 | ForEach-Object { "item=$_" }
[Console]::Error.WriteLine("標準エラー")
exit 7`;
    const first = await call('run', { shell: 'powershell', command });
    expect(first.text).toContain(`pid=${pid};`);
    expect(first.text.replaceAll('\r', '')).toContain('日本語\n複数行');
    expect(first.text).toContain('item=2');
    expect(first.text).toContain('標準エラー');
    expect(bridge.jobs('albireo')).toContainEqual(expect.objectContaining({ shell: 'powershell', exitCode: 7 }));
    const replacement = standby.pid;
    expect(replacement).toBeTruthy();
    const next = await call('run', { shell: 'powershell', command: '"pid=$PID;value=$value;"' });
    expect(next.text).toContain(`pid=${replacement};`);
    expect(next.text).not.toContain(`pid=${pid};`);
    expect(next.text).toContain('value=;');
  } finally { close(); }
});

windows.each(['cwd', 'env'])('予備と %s が違うときは通常起動に戻る', async key => {
  const { bridge, call, close } = await open();
  try {
    const { pid } = bridge.warmPowerShell({
      cwd: process.cwd(), signal: new AbortController().signal, env: key === 'env' ? { EXTRA_TEST_VAR: '1' } : {},
    });
    const result = await call('run', { shell: 'powershell', command: '"pid=$PID;"', cwd: key === 'cwd' ? 'src' : '.' });
    expect(result.text).toMatch(/pid=\d+;/);
    expect(result.text).not.toContain(`pid=${pid};`);
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
  } finally { close(); }
});

windows('予備で始めた run も待ち時間を過ぎたら裏に移して停止できる', async () => {
  const { bridge, call, close } = await open();
  try {
    const { pid } = bridge.warmPowerShell({ cwd: process.cwd(), signal: new AbortController().signal });
    const result = await call('run', { shell: 'powershell', command: 'Start-Sleep -Seconds 30', timeoutMs: 1000 });
    const [job] = bridge.jobs('albireo');
    expect(result.text).toContain(job.jobId);
    expect(job).toMatchObject({ kind: 'start', running: true });
    await call('stop', { jobId: job.jobId });
    expect(bridge.job('albireo', job.jobId).stopped).toBe(true);
    expect(() => process.kill(pid, 0)).toThrow();
  } finally { close(); }
});

windows.each(['abort', 'closeAll'])('ジョブが無くても %s で予備を止める', async action => {
  const { bridge, close } = await open();
  const controller = new AbortController();
  try {
    const { pid } = bridge.warmPowerShell({ cwd: process.cwd(), signal: controller.signal });
    expect(process.kill(pid, 0)).toBe(true);
    if (action === 'abort') controller.abort();
    else await bridge.closeAll();
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
  } finally { close(); }
});

test.each([true, false])('run は送り直しなら裏へ移し、人が止めれば終了する redirect=%s', async redirect => {
  const controller = new AbortController();
  const { bridge, call, close } = await open(controller.signal);
  try {
    const pending = call('run', { command: 'node -e "require(process.argv[1]).createServer().listen(0,process.argv[2])" net localhost' });
    await vi.waitFor(() => expect(bridge.jobs('albireo')).toHaveLength(1));
    const [job] = bridge.jobs('albireo');
    const jobs: unknown[] = [];
    controller.abort(redirect ? { redirect: true, jobs } : 'user');
    if (redirect) expect(jobs).toEqual([{ jobId: job.jobId, command: job.command }]);
    const result = await pending;
    expect(bridge.job('albireo', job.jobId)).toMatchObject({ running: redirect, kind: redirect ? 'start' : 'run' });
    if (redirect) expect(result.text).toContain(job.jobId);
  } finally { close(); }
});

test('シェルの道具は run・start・output・stop・list の 5 つで、スキーマが読める', () => {
  expect(SHELL_TOOL_NAMES).toEqual(['run', 'start', 'output', 'stop', 'list']);
  const tools = shellTools('ja');
  expect(tools.map((t: any) => t.name)).toEqual(SHELL_TOOL_NAMES);
  expect(tools.every((t: any) => t.description && t.inputSchema?.type === 'object')).toBe(true);
  // Albireo の変更: run・start は title が必須（作業中の札に出す。01-activity）
  for (const name of ['run', 'start']) {
    const tool: any = tools.find((t: any) => t.name === name);
    expect(tool.inputSchema.required).toEqual(['command', 'title']);
    expect(tool.inputSchema.properties.title.description).toContain('札');
  }
});

test('ジョブは run・start の title を覚え、output・stop の札に同じ文を出せる', async () => {
  const { bridge, call, close } = await open();
  try {
    const started = await call('start', { command: 'node -e "setTimeout(() => {}, 3000)"', title: '一覧を作る' });
    expect(started.isError).toBe(false);
    const [job] = bridge.jobs('albireo');
    expect(job.title).toBe('一覧を作る');
    expect(bridge.job('albireo', job.jobId).title).toBe('一覧を作る');
    await call('stop', { jobId: job.jobId });
  } finally { close(); }
});

test('run は待ちを過ぎても止めずに裏のジョブへ移り、output で続きを読み、stop で止められる', async () => {
  const { bridge, call, ends, close } = await open();
  try {
    const command = 'node -e "console.log(\'first\'); setTimeout(() => console.log(\'later\'), 4000)"';
    const run = await call('run', { command, timeoutMs: 1000 });
    expect(run.isError).toBe(false);
    expect(run.text).toContain('first');
    expect(run.text).toContain('裏のジョブ');
    const [job] = bridge.jobs('albireo');
    expect(job.kind).toBe('start');
    expect(job.running).toBe(true);

    const out = await call('output', { jobId: job.jobId, since: 0 });
    expect(out.text).toContain('first');
    const list = await call('list');
    expect(JSON.parse(list.text).jobs.map((j: any) => j.jobId)).toContain(job.jobId);

    const stopped = await call('stop', { jobId: job.jobId });
    expect(stopped.text).toContain('止め');
    const after = bridge.jobs('albireo').find((j: any) => j.jobId === job.jobId);
    expect(after.running).toBe(false);
    expect(after.stopped).toBe(true);
    // エージェントが stop した終わりは、会話への知らせにしない
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(ends.some(j => j.jobId === job.jobId && j.kind === 'start' && j.stoppedBy === 'agent')).toBe(true);
  } finally { close(); }
}, 20_000);

test('start で裏で始めたジョブは output（waitMs）で終わりまで待て、終わりは endReceived になる', async () => {
  const { bridge, call, ends, close } = await open();
  try {
    const started = await call('start', { command: 'node -e "console.log(\'hello\')"' });
    expect(started.text).toContain('ジョブ');
    const [job] = bridge.jobs('albireo');
    expect(job.kind).toBe('start');
    const out = await call('output', { jobId: job.jobId, since: 0, waitMs: 10_000 });
    expect(out.text).toContain('hello');
    expect(out.text).toContain('終了コード');
    expect(bridge.job('albireo', job.jobId)?.endReceived).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(ends.some(j => j.jobId === job.jobId)).toBe(true);
  } finally { close(); }
}, 20_000);
