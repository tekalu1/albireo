// ダウンロードの束ね：手元の決定モデルの取得を、音声の実行ファイルが未準備というだけで止めない
import { expect, it, vi } from 'vitest';
import type { DownloadProgress } from '../../../src/shared/onboarding';

const fake = vi.hoisted(() => ({
  fast: { enabled: true, way: 'local' } as { enabled: boolean; way?: string },
  memory: true,
  supported: true,
  start: vi.fn(async (_id: string, emit: (p: DownloadProgress) => void) => { emit({ id: 'fast', received: 100, total: 100, done: true }); }),
}));
vi.mock('../../../src/main/fast/downloads', () => ({
  fastDownloads: () => [{ id: 'fast', label: 'レスポンスを速くする', bytes: 100, owner: 'agent' }],
  memoryEnough: () => fake.memory,
  startFastDownload: fake.start,
}));
vi.mock('../../../src/main/fast/local', () => ({ localSupported: () => fake.supported }));
vi.mock('../../../src/main/store/settings', () => ({ loadSettings: () => ({ fast: fake.fast }) }));

const { startDownload } = await import('../../../src/main/settings/downloads');

it('音声の実行ファイルが未準備でも、対応する土台があれば取得を始める', async () => {
  Object.assign(fake, { fast: { enabled: true, way: 'local' }, memory: true, supported: true });
  fake.start.mockClear();
  const events: DownloadProgress[] = [];
  await startDownload('fast', p => events.push(p));
  expect(fake.start).toHaveBeenCalledWith('fast', expect.any(Function));
  expect(events.some(p => p.error === 'fast.download.stop')).toBe(false);
});

it('メモリ不足は stop ではなく memory として返す', async () => {
  Object.assign(fake, { fast: { enabled: true, way: 'local' }, memory: false, supported: true });
  fake.start.mockClear();
  const events: DownloadProgress[] = [];
  await startDownload('fast', p => events.push(p));
  expect(events.at(-1)).toMatchObject({ error: 'fast.download.memory' });
  expect(fake.start).not.toHaveBeenCalled();
});

it('対応しない PC では止まったとして返す', async () => {
  Object.assign(fake, { fast: { enabled: true, way: 'local' }, memory: true, supported: false });
  fake.start.mockClear();
  const events: DownloadProgress[] = [];
  await startDownload('fast', p => events.push(p));
  expect(events.at(-1)).toMatchObject({ error: 'fast.download.stop' });
  expect(fake.start).not.toHaveBeenCalled();
});
