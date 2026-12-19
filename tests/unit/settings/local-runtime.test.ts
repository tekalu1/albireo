import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FAST_LOAD_MS } from '../../../src/shared/execution-limits';
import { LocalServer, systemOneBody } from '../../../src/main/fast/server';
import * as downloads from '../../../src/main/fast/downloads';
import { FAST_MODEL } from '../../../src/main/fast/model';
import { locate } from '../../../src/main/voice/model-download';
import { registerLocal, stopLocal } from '../../../src/main/fast/local';
import { decide } from '../../../src/main/fast/decision';
import { judgeVoiceEnd } from '../../../src/main/voice/end-decision';
import { judgeTask } from '../../../src/main/agents/routing';
import { screenDecider } from '../../../src/main/computer/screen-decision';

const app = vi.hoisted(() => ({ once: vi.fn(), quit: vi.fn() }));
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
  const dir = await locate([join(root!, 'dist2')], { ...FAST_MODEL, dirName: 'assets' });
  expect(dir).toBeTruthy();
  vi.spyOn(downloads, 'installedModel').mockResolvedValue(dir);
  const launch = vi.spyOn(LocalServer.prototype, 'start');
  const spy = vi.spyOn(LocalServer.prototype, 'decide');
  registerLocal();
  try {
    await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce(), { timeout: FAST_LOAD_MS });
    const server = launch.mock.instances[0] as LocalServer;
    expect(await launch.mock.results[0].value).toBe(true);
    const signal = new AbortController().signal;
    await judgeVoiceEnd('今日はここまでです。ありがとうございました。', decide, signal);
    await judgeTask('短い挨拶を考えて', decide, signal);
    const screen = await screenDecider.ask({ jpeg: readFileSync(join(root!, 'dummy.jpg')), until: 'Is there text?' });
    expect(spy).toHaveBeenCalledTimes(3);
    for (const result of spy.mock.results) {
      const r = await result.value;
      expect(r.ok).toBe(true);
      if (r.ok) console.info('判定時間 (ms)', r.ms);
    }
    expect(screen.ok).toBe(true);
    const pid = server.pid!;
    process.kill(pid, 'SIGKILL');
    await vi.waitFor(() => expect(server.pid).toBeUndefined(), { timeout: FAST_LOAD_MS });
    await judgeVoiceEnd('終了です。', decide, signal);
    expect(launch).toHaveBeenCalledTimes(2);
    expect(await launch.mock.results[1].value).toBe(true);
    expect(server.pid).not.toBe(pid);
    const next = server.pid!;
    const quit = app.once.mock.calls.find(([event]) => event === 'will-quit')![1];
    quit({ preventDefault: vi.fn() });
    await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce(), { timeout: FAST_LOAD_MS });
    expect(() => process.kill(next, 0)).toThrow();
  } finally {
    await stopLocal();
    vi.restoreAllMocks();
  }
}, FAST_LOAD_MS * 3);
