import { expect, it, vi } from 'vitest';
import { createVoiceRecovery, isModelMissing } from '../../../src/main/voice/recovery';
import type { DownloadProgress } from '@shared/onboarding';

type Start = (onProgress: (p: DownloadProgress) => void) => Promise<void>;

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void, reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

it('不足を知ったら 1 本だけ取り直し、進み具合と完了を知らせる', async () => {
  const run = deferred<void>();
  const start = vi.fn<Start>(() => run.promise);
  const notify = vi.fn();
  const recovery = createVoiceRecovery(start, notify);
  recovery.missing('voice.stt.unavailable');
  recovery.missing('voice.stt.unavailable');
  expect(start).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenLastCalledWith('voice.models.downloading', 0);
  const progress = start.mock.calls[0][0];
  progress({ id: 'stt', received: 25, total: 100, done: false });
  progress({ id: 'stt', received: 25, total: 100, done: false });
  expect(notify).toHaveBeenLastCalledWith('voice.models.downloading', 25);
  expect(notify.mock.calls.filter(([, p]) => p === 25)).toHaveLength(1);
  run.resolve();
  await run.promise;
  await new Promise(r => setTimeout(r, 0));
  expect(notify).toHaveBeenLastCalledWith('voice.models.ready');
});

it('失敗後は自動で繰り返さず、人のやり直しでだけもう一度始める', async () => {
  const runs = [deferred<void>(), deferred<void>()];
  let calls = 0;
  const start = vi.fn<Start>(() => runs[calls++].promise);
  const notify = vi.fn();
  const recovery = createVoiceRecovery(start, notify);
  recovery.missing('voice.stt.unavailable');
  const progress = start.mock.calls[0][0];
  progress({ id: 'stt', received: 0, total: 100, done: false, error: 'voice.download.network' });
  runs[0].resolve();
  await runs[0].promise;
  await new Promise(r => setTimeout(r, 0));
  expect(notify).toHaveBeenLastCalledWith('voice.download.network');
  recovery.missing('voice.stt.unavailable');
  expect(start).toHaveBeenCalledTimes(1);
  recovery.retry();
  recovery.missing('voice.stt.unavailable');
  expect(start).toHaveBeenCalledTimes(2);
});

it('取り直しが成功した後は、人のやり直しまで自動で繰り返さない', async () => {
  const runs = [deferred<void>(), deferred<void>()];
  let calls = 0;
  const start = vi.fn<Start>(() => runs[calls++].promise);
  const notify = vi.fn();
  const recovery = createVoiceRecovery(start, notify);
  recovery.missing('voice.stt.unavailable');
  runs[0].resolve();
  await runs[0].promise;
  await new Promise(r => setTimeout(r, 0));
  expect(notify).toHaveBeenLastCalledWith('voice.models.ready');
  recovery.missing('voice.stt.unavailable');
  expect(start).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenLastCalledWith('voice.stt.unavailable');
  recovery.missing('voice.tts.unavailable');
  expect(notify).toHaveBeenLastCalledWith('voice.tts.unavailable');
  recovery.retry();
  recovery.missing('voice.stt.unavailable');
  expect(start).toHaveBeenCalledTimes(2);
});

it('選んだモデルが無いときは画面に出さず裏で取得し、終わっても知らせを出さない', async () => {
  const run = deferred<void>();
  const start = vi.fn<Start>(() => run.promise);
  const notify = vi.fn();
  const recovery = createVoiceRecovery(start, notify);
  recovery.background();
  recovery.background();
  expect(start).toHaveBeenCalledTimes(1);
  expect(notify).not.toHaveBeenCalled();
  const progress = start.mock.calls[0][0];
  progress({ id: 'stt', received: 50, total: 100, done: false });
  expect(notify).not.toHaveBeenCalled();
  run.resolve();
  await run.promise;
  await new Promise(r => setTimeout(r, 0));
  expect(notify).not.toHaveBeenCalled();
  // 取得済みのあとで本当に不足したときは、取得を繰り返さず不足を知らせる
  recovery.missing('voice.stt.unavailable');
  expect(start).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenLastCalledWith('voice.stt.unavailable');
});

it('裏で取得している途中に不足が起きたら、進み具合と完了を知らせる', async () => {
  const run = deferred<void>();
  const start = vi.fn<Start>(() => run.promise);
  const notify = vi.fn();
  const recovery = createVoiceRecovery(start, notify);
  recovery.background();
  const progress = start.mock.calls[0][0];
  progress({ id: 'stt', received: 40, total: 100, done: false });
  recovery.missing('voice.tts.unavailable');
  expect(notify).toHaveBeenLastCalledWith('voice.models.downloading', 40);
  run.resolve();
  await run.promise;
  await new Promise(r => setTimeout(r, 0));
  expect(notify).toHaveBeenLastCalledWith('voice.models.ready');
});

it('モデル不足の誤りだけを取り直しの合図にする', () => {
  expect(isModelMissing(new Error('voice.nano.missing'), 'voice.nano.missing')).toBe(true);
  expect(isModelMissing(new Error('voice.worker.failed'), 'voice.nano.missing')).toBe(false);
  expect(isModelMissing('voice.nano.missing', 'voice.nano.missing')).toBe(false);
});
