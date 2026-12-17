import { describe, expect, it, vi } from 'vitest';
import { createUpdateController, type UpdaterLike } from '../../../src/main/update/controller';
import type { UpdateState } from '@shared/update';

type Handler = (arg: unknown) => void;

function fakeUpdater() {
  const handlers = new Map<string, Handler[]>();
  const u = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    allowPrerelease: false,
    allowDowngrade: true,
    checkForUpdates: vi.fn(async () => undefined),
    downloadUpdate: vi.fn(async () => undefined),
    quitAndInstall: vi.fn(),
    on: vi.fn((event: string, cb: Handler) => {
      handlers.set(event, [...(handlers.get(event) ?? []), cb]);
    }),
  };
  const emit = (event: string, arg?: unknown) => {
    for (const cb of handlers.get(event) ?? []) cb(arg);
  };
  return { updater: u as unknown as UpdaterLike, u, emit };
}

describe('自動更新の状態の機械（createUpdateController）', () => {
  it('開発中（enabled=false）は何もしない', async () => {
    const { updater, u } = fakeUpdater();
    const c = createUpdateController(updater, { enabled: false, currentVersion: '0.1.0' });
    expect(c.state()).toEqual({
      phase: 'none', current: '0.1.0', version: null, percent: null, error: null, enabled: false,
      mode: 'auto', waiting: false, restarting: false, updated: null,
    });
    await c.check();
    await c.download();
    c.install();
    expect(u.checkForUpdates).not.toHaveBeenCalled();
    expect(u.downloadUpdate).not.toHaveBeenCalled();
    expect(u.quitAndInstall).not.toHaveBeenCalled();
    // 自動の設定も触らない
    expect(u.autoDownload).toBe(true);
  });

  it('自動ではダウンロードせず、終了したときに入れる（autoInstallOnAppQuit）。先行版は版の - で決める', () => {
    const a = fakeUpdater();
    createUpdateController(a.updater, { enabled: true, currentVersion: '0.1.0' });
    expect(a.u.autoDownload).toBe(false);
    // モックの推奨「入れる」：押さなくても次に Albireo を終了したときに入る
    expect(a.u.autoInstallOnAppQuit).toBe(true);
    expect(a.u.allowDowngrade).toBe(false);
    expect(a.u.allowPrerelease).toBe(false);
    const b = fakeUpdater();
    createUpdateController(b.updater, { enabled: true, currentVersion: '0.2.0-beta.1' });
    expect(b.u.allowPrerelease).toBe(true);
  });

  it('確かめる → ある → ダウンロード → 準備できた → 入れて再起動', async () => {
    const { updater, u, emit } = fakeUpdater();
    const seen: UpdateState[] = [];
    const c = createUpdateController(updater, { enabled: true, currentVersion: '0.1.0', onChange: (s) => seen.push(s) });
    // ダウンロード前は入れられない
    c.install();
    expect(u.quitAndInstall).not.toHaveBeenCalled();
    await c.check();
    expect(u.checkForUpdates).toHaveBeenCalledTimes(1);
    emit('update-available', { version: '0.1.1' });
    expect(c.state()).toMatchObject({ phase: 'available', version: '0.1.1', percent: null });
    await c.download();
    expect(u.downloadUpdate).toHaveBeenCalledTimes(1);
    emit('download-progress', { percent: 42.4 });
    expect(c.state()).toMatchObject({ phase: 'downloading', percent: 42 });
    emit('download-progress', { percent: 120 });
    expect(c.state().percent).toBe(100);
    emit('update-downloaded', { version: '0.1.1' });
    expect(c.state()).toMatchObject({ phase: 'ready', version: '0.1.1', percent: 100 });
    c.install();
    expect(u.quitAndInstall).toHaveBeenCalledWith(false, true);
    // 変化のたびに知らせる
    expect(seen.at(-1)?.phase).toBe('ready');
  });

  it('新しい版が無ければ none、失敗したら error と i18n のキー', async () => {
    const { updater, u, emit } = fakeUpdater();
    const c = createUpdateController(updater, { enabled: true, currentVersion: '0.1.0' });
    await c.check();
    emit('update-not-available', {});
    expect(c.state()).toMatchObject({ phase: 'none', version: null, error: null });
    u.checkForUpdates.mockRejectedValueOnce(new Error('offline'));
    await c.check();
    expect(c.state()).toMatchObject({ phase: 'error', error: 'update.error.check' });
    emit('update-available', { version: '0.1.1' });
    await c.download();
    emit('error', new Error('boom'));
    expect(c.state()).toMatchObject({ phase: 'error', error: 'update.error.download', percent: null });
  });

  it('ダウンロード中・準備できたのときは確かめ直さない', async () => {
    const { updater, u, emit } = fakeUpdater();
    const c = createUpdateController(updater, { enabled: true, currentVersion: '0.1.0' });
    await c.check();
    emit('update-available', { version: '0.1.1' });
    await c.download();
    await c.check();
    expect(u.checkForUpdates).toHaveBeenCalledTimes(1);
    emit('update-downloaded', { version: '0.1.1' });
    await c.check();
    expect(u.checkForUpdates).toHaveBeenCalledTimes(1);
    // available でなければダウンロードしない
    const d = fakeUpdater();
    const c2 = createUpdateController(d.updater, { enabled: true, currentVersion: '0.1.0' });
    await c2.download();
    expect(d.u.downloadUpdate).not.toHaveBeenCalled();
  });
});
