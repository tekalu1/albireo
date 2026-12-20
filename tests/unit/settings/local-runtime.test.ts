import { expect, it, vi } from 'vitest';
import { linkSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FAST_LOAD_MS, SCREEN_DECISION_TIMEOUT_MS } from '../../../src/shared/execution-limits';
import { LocalServer, systemOneBody } from '../../../src/main/fast/server';
import * as downloads from '../../../src/main/fast/downloads';
import { FAST_MODEL } from '../../../src/main/fast/model';
import { executable, installRuntime } from '../../../src/main/fast/runtime';
import { locate } from '../../../src/main/voice/model-download';
import { registerLocal, stopLocal } from '../../../src/main/fast/local';
import { decide } from '../../../src/main/fast/decision';
import { judgeVoiceEnd } from '../../../src/main/voice/end-decision';
import { judgeTask } from '../../../src/main/agents/routing';
import { screenDecider } from '../../../src/main/computer/screen-decision';

const app = vi.hoisted(() => ({ on: vi.fn(), once: vi.fn(), quit: vi.fn() }));
vi.mock('electron', () => ({ app: { ...app, getPath: () => tmpdir(), getAppPath: () => process.cwd() } }));
vi.mock('../../../src/main/store/settings', () => ({ loadSettings: () => ({ fast: { enabled: true, way: 'local' } }) }));

it('画面の JPEG はデータ URL のまま images に入れる', () => {
  expect(systemOneBody({ model: '', questions: {}, state: [
    { type: 'text', text: 'Screenshot' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,YQ==' } },
  ] })).toEqual({ state: 'Screenshot', images: ['data:image/jpeg;base64,YQ=='], questions: {} });
});

const root = process.env.ALBIREO_DECIDER_FIXTURE;
it.skipIf(!root)('実機で三つの判定が返り、異常終了後に再起動し、終了時にプロセスを残さない', async () => {
  // 配布前は置き場所だけを差し替え、実際の分割ファイル・実行系を全て照合する。
  const dir = mkdtempSync(join(root!, 'trial-'));
  const send = globalThis.fetch;
  let direct: (() => Promise<void>) | undefined;
  let transport = 0;
  let calls = 0;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!url.endsWith('/v1/systemone')) return send(url, init);
    calls++;
    // 同じプロセスに同一の JSON を直接送り、アプリ側の処理時間を切り分ける。
    direct = async () => {
      const res = await send(url, { ...init, signal: AbortSignal.timeout(SCREEN_DECISION_TIMEOUT_MS) });
      if (!res.ok || !(await res.json() as { answers?: unknown }).answers) throw new Error('direct');
    };
    const start = performance.now();
    const response = await send(url, init);
    transport = performance.now() - start;
    return response;
  });
  try {
    for (const { file } of FAST_MODEL.files) linkSync(join(root!, 'dist2', 'assets', file), join(dir, file));
    expect(await locate([root!], { ...FAST_MODEL, dirName: dir.slice(root!.length + 1) })).toBe(dir);
    await installRuntime(dir);
    const exe = (await executable(dir))!;
    const stamp = statSync(exe).ino;
    vi.spyOn(downloads, 'installedModel').mockResolvedValue(dir);
    const launch = vi.spyOn(LocalServer.prototype, 'start');
    registerLocal();
    await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce(), { timeout: FAST_LOAD_MS });
    const server = launch.mock.instances[0] as LocalServer;
    expect(server.available()).toBe(false);
    expect(await launch.mock.results[0].value).toBe(true);
    const signal = new AbortController().signal;
    expect(calls).toBe(2);
    expect(server.available()).toBe(true);
    const jpeg = readFileSync(join(root!, 'dummy.jpg'));
    const cases = {
      voice: () => judgeVoiceEnd('今日はここまでです。ありがとうございました。', decide, signal),
      routing: () => judgeTask('短い挨拶を考えて', decide, signal),
      screen: () => screenDecider.ask({ jpeg, until: 'Is there text?' }),
    };
    const spy = vi.spyOn(server, 'decide');
    for (const [name, ask] of Object.entries(cases)) {
      const appMs: number[] = [], rawMs: number[] = [], overhead: number[] = [];
      const measure = async (fn: () => Promise<unknown>) => {
        const start = performance.now();
        await fn();
        return performance.now() - start;
      };
      for (let i = 0; i < 10; i++) {
        if (i % 2) rawMs.push(await measure(direct!));
        appMs.push(await measure(ask));
        overhead.push(appMs[i] - transport);
        expect((await spy.mock.results.at(-1)!.value).ok).toBe(true);
        if (!(i % 2)) rawMs.push(await measure(direct!));
      }
      const stats = (samples: number[]) => {
        samples.sort((a, b) => a - b);
        return [(samples[4] + samples[5]) / 2, samples[9]].map(n => n.toFixed(1));
      };
      console.info(name, 'app', stats(appMs), 'direct', stats(rawMs), 'outside fetch', stats(overhead));
    }
    const pid = server.pid!;
    process.kill(pid, 'SIGKILL');
    await vi.waitFor(() => expect(server.pid).toBeUndefined(), { timeout: FAST_LOAD_MS });
    await judgeVoiceEnd('終了です。', decide, signal);
    expect(launch).toHaveBeenCalledTimes(2);
    expect(await launch.mock.results[1].value).toBe(true);
    expect(server.pid).not.toBe(pid);
    expect(statSync(exe).ino).toBe(stamp);
    const next = server.pid!;
    const quit = app.on.mock.calls.find(([event]) => event === 'will-quit')![1];
    quit({ preventDefault: vi.fn() });
    await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce(), { timeout: FAST_LOAD_MS });
    expect(() => process.kill(next, 0)).toThrow();
  } finally {
    await stopLocal();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  }
}, FAST_LOAD_MS * 5);
