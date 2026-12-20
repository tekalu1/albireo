// Pleiad の pleiad_shell（core/shell-bridge.mjs）を Albireo の薄い process.mjs で動かす確かめ。
// 実物のシェルで、run が待ちを過ぎたら止めずに裏へ移ること・output・stop・list・終わりの知らせを確かめる。
import { createServer } from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import * as processRunner from '../../../src/pleiad/core/process.mjs';
import { afterEach, expect, test, vi } from 'vitest';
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

// 実プロセスの起動・終了を待つ試験だけ、既存のシェル結合試験と同じ上限にする。
const SHELL_TEST_TIMEOUT_MS = 20_000;

test('Bash はパイプの途中の失敗を返す', async () => {
  const { bridge, call, close } = await open();
  try {
    await call('run', { shell: 'bash', command: '(exit 7) | head -5' });
    expect(bridge.jobs('albireo')).toContainEqual(expect.objectContaining({ exitCode: 7 }));
  } finally { close(); }
}, SHELL_TEST_TIMEOUT_MS);

const windows = test.runIf(process.platform === 'win32');

vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

afterEach(() => {
  vi.mocked(spawn).mockReset();
  vi.restoreAllMocks();
});

function fakeChild(pid: number) {
  return Object.assign(new EventEmitter(), { pid, kill: vi.fn() }) as unknown as ChildProcess;
}

// 予備の管理は実装を通し、OS の起動と実行だけを差し替える。
function fakeProcesses() {
  let pid = 0;
  vi.mocked(spawn).mockImplementation(() => fakeChild(++pid));
  return vi.spyOn(processRunner, 'run').mockResolvedValue({ exitCode: 0 });
}

windows('Bash は予備を消費せず、PowerShell の run ごとに別の予備を渡す', async () => {
  const run = fakeProcesses();
  const { bridge, call, close } = await open();
  try {
    const standby = bridge.warmPowerShell({ cwd: process.cwd(), signal: new AbortController().signal });
    const first = standby.pid;
    await call('run', { shell: 'bash', command: 'echo ok' });
    expect(standby.pid).toBe(first);
    expect(run.mock.calls[0][2]).not.toHaveProperty('preparedChild');
    for (const command of ['$value = 1', '$value']) {
      const pid = standby.pid;
      await call('run', { shell: 'powershell', command });
      expect(run.mock.calls.at(-1)?.[2]).toMatchObject({ preparedChild: { pid }, input: command });
      expect(standby.pid).toBeDefined();
      expect(standby.pid).not.toBe(pid);
    }
    expect(spawn).toHaveBeenCalledTimes(3);
  } finally { close(); }
});

windows('PowerShell の予備で複数行・日本語・$_ と終了コードを保つ', async () => {
  const { bridge, call, close } = await open();
  try {
    const { pid } = bridge.warmPowerShell({ cwd: process.cwd(), signal: new AbortController().signal });
    // 次の予備はこの試験では使わない。
    vi.mocked(spawn).mockReturnValueOnce(fakeChild(0));
    const command = `# 日本語のコメント\n$value = @'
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
  } finally { close(); }
}, SHELL_TEST_TIMEOUT_MS);

windows.each(['cwd', 'env'])('予備と %s が違うときは通常起動に戻る', async key => {
  const run = fakeProcesses();
  const { bridge, call, close } = await open();
  try {
    const { pid } = bridge.warmPowerShell({
      cwd: process.cwd(), signal: new AbortController().signal, env: key === 'env' ? { EXTRA_TEST_VAR: '1' } : {},
    });
    const child = vi.mocked(spawn).mock.results[0].value;
    await call('run', { shell: 'powershell', command: '"pid=$PID;"', cwd: key === 'cwd' ? 'src' : '.' });
    expect(child.pid).toBe(pid);
    expect(child.kill).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0][2]).not.toHaveProperty('preparedChild');
  } finally { close(); }
});

windows('予備で始めた run も待ち時間を過ぎたら裏に移して停止できる', async () => {
  const { bridge, call, close } = await open();
  try {
    const { pid } = bridge.warmPowerShell({ cwd: process.cwd(), signal: new AbortController().signal });
    vi.mocked(spawn).mockReturnValueOnce(fakeChild(0));
    const result = await call('run', { shell: 'powershell', command: 'Start-Sleep -Seconds 30', timeoutMs: 1000 });
    const [job] = bridge.jobs('albireo');
    expect(result.text).toContain(job.jobId);
    expect(job).toMatchObject({ kind: 'start', running: true });
    await call('stop', { jobId: job.jobId });
    expect(bridge.job('albireo', job.jobId).stopped).toBe(true);
    expect(() => process.kill(pid, 0)).toThrow();
  } finally { close(); }
}, SHELL_TEST_TIMEOUT_MS);

windows.each(['abort', 'closeAll'])('ジョブが無くても %s で予備を止める', async action => {
  const { bridge, close } = await open();
  const controller = new AbortController();
  try {
    const child = fakeChild(1);
    vi.mocked(spawn).mockReturnValueOnce(child);
    bridge.warmPowerShell({ cwd: process.cwd(), signal: controller.signal });
    expect(child.kill).not.toHaveBeenCalled();
    if (action === 'abort') controller.abort();
    else await bridge.closeAll();
    expect(child.kill).toHaveBeenCalledOnce();
  } finally { close(); }
});

const serverCommand = 'node -e "require(process.argv[1]).createServer().listen(0,process.argv[2])" net localhost';

test('送り直しで既に裏で動いていたジョブは止めない', async () => {
  const controller = new AbortController();
  const { bridge, call, close } = await open(controller.signal);
  try {
    await call('start', { command: serverCommand });
    const [job] = bridge.jobs('albireo');
    controller.abort({ redirect: true });
    expect(bridge.job('albireo', job.jobId)).toMatchObject({ running: true, kind: 'start' });
    await call('stop', { jobId: job.jobId });
  } finally { close(); }
}, SHELL_TEST_TIMEOUT_MS);

test.each([true, false])('待機中の run は送り直しでも通常の停止でも終了する redirect=%s', async redirect => {
  const controller = new AbortController();
  const { bridge, call, close } = await open(controller.signal);
  try {
    const pending = call('run', { command: serverCommand });
    await vi.waitFor(() => expect(bridge.jobs('albireo')).toHaveLength(1));
    const [job] = bridge.jobs('albireo');
    controller.abort(redirect ? { redirect: true } : 'user');
    await pending;
    expect(bridge.job('albireo', job.jobId)).toMatchObject({ running: false, stopped: true, kind: 'run' });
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
}, SHELL_TEST_TIMEOUT_MS);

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
}, SHELL_TEST_TIMEOUT_MS);
