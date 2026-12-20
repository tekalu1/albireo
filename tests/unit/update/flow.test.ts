import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUpdateFlow, type UpdateFlowDeps } from '../../../src/main/update/flow';
import type { UpdaterLike } from '../../../src/main/update/controller';
import type { UpdateState } from '@shared/update';

type Handler = (arg: unknown) => void;

/** 偽の更新元（electron-updater の autoUpdater の代わり）。emit で知らせを流す */
function fakeUpdater() {
  const handlers = new Map<string, Handler[]>();
  const u = {
    autoDownload: true,
    autoInstallOnAppQuit: false,
    allowPrerelease: false,
    allowDowngrade: true,
    checkForUpdates: vi.fn(async () => undefined),
    downloadUpdate: vi.fn(async () => undefined),
    quitAndInstall: vi.fn(),
    on: vi.fn((event: string, cb: Handler) => {
      handlers.set(event, [...(handlers.get(event) ?? []), cb]);
    }),
  };
  const emit = (event: string, arg?: unknown) => { for (const cb of handlers.get(event) ?? []) cb(arg); };
  return { updater: u as unknown as UpdaterLike, u, emit };
}

function makeFlow(over: Partial<UpdateFlowDeps> = {}) {
  const f = fakeUpdater();
  let busy = false;
  const busyListeners = new Set<() => void>();
  const seen: UpdateState[] = [];
  const deps: UpdateFlowDeps = {
    enabled: true,
    mode: 'auto',
    currentVersion: '0.4.2',
    updater: f.updater,
    isBusy: () => busy,
    onBusyChange: (cb) => { busyListeners.add(cb); return () => busyListeners.delete(cb); },
    openPage: vi.fn(),
    fetchLatest: vi.fn(async () => null),
    rememberUpdate: vi.fn(),
    forgetUpdate: vi.fn(),
    onChange: (s) => seen.push(s),
    ...over,
  };
  const flow = createUpdateFlow(deps);
  const setBusy = (b: boolean) => { busy = b; for (const cb of busyListeners) cb(); };
  return { flow, deps, ...f, seen, setBusy };
}

describe('更新の流れ（createUpdateFlow）', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('知らせ → 自動でダウンロード → 準備できた → 1 クリックで入れて再起動（quitAndInstall の呼び出しまで）', async () => {
    vi.useFakeTimers();
    const { flow, u, emit, seen, deps } = makeFlow();
    await flow.check();
    expect(u.checkForUpdates).toHaveBeenCalledTimes(1);
    // 新しい版の知らせ：利用者の操作を待たずにダウンロードを始める
    emit('update-available', { version: '0.5.0' });
    expect(u.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(flow.state()).toMatchObject({ phase: 'downloading', version: '0.5.0', percent: 0 });
    emit('download-progress', { percent: 42.4 });
    expect(flow.state()).toMatchObject({ phase: 'downloading', percent: 42 });
    emit('update-downloaded', { version: '0.5.0' });
    expect(flow.state()).toMatchObject({ phase: 'ready', version: '0.5.0', percent: 100, waiting: false, restarting: false });
    // 入れて再起動（作業中でないのでそのまま）
    flow.install();
    expect(flow.state().restarting).toBe(true);
    flow.install();
    vi.advanceTimersByTime(1199);
    expect(u.quitAndInstall).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(u.quitAndInstall).toHaveBeenCalledWith(true, true);
    expect(flow.state()).toMatchObject({ restarting: true, waiting: false });
    // 再起動の前に、次の起動で字幕を出す版を覚える
    expect(deps.rememberUpdate).toHaveBeenCalledWith('0.5.0', true);
    // restarting を流してから quitAndInstall を呼ぶ（画面が「再起動しています…」を出せるように）
    const i = seen.findIndex((s) => s.restarting);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(seen.at(-1)?.restarting).toBe(true);
    // 再起動中の二度押しは何もしない
    flow.install();
    expect(u.quitAndInstall).toHaveBeenCalledTimes(1);
  });

  it('AI が作業中に押したら待つ。作業が終わったら自動で再起動する。取り消すと ready に戻る', async () => {
    vi.useFakeTimers();
    const { flow, u, emit, setBusy } = makeFlow();
    setBusy(true);
    await flow.check();
    emit('update-available', { version: '0.5.0' });
    emit('update-downloaded', { version: '0.5.0' });
    flow.install();
    expect(flow.state()).toMatchObject({ phase: 'ready', waiting: true, restarting: false });
    expect(u.quitAndInstall).not.toHaveBeenCalled();
    // 作業が終わっても、取り消したあとは再起動しない
    flow.cancel();
    expect(flow.state()).toMatchObject({ waiting: false, restarting: false });
    setBusy(false);
    expect(u.quitAndInstall).not.toHaveBeenCalled();
    // もう一度押して、今度は作業が終わるのを待つ
    setBusy(true);
    flow.install();
    expect(flow.state().waiting).toBe(true);
    expect(u.quitAndInstall).not.toHaveBeenCalled();
    setBusy(false);
    vi.advanceTimersByTime(1200);
    expect(u.quitAndInstall).toHaveBeenCalledWith(true, true);
    expect(flow.state()).toMatchObject({ waiting: false, restarting: true });
  });

  it('準備できたときにすでに作業が終わっていれば、待たずに再起動する', () => {
    vi.useFakeTimers();
    const { flow, u, emit } = makeFlow();
    // 作業中にダウンロードが終わったが、待ちに入る前に終わっていた場合
    void flow.check();
    emit('update-available', { version: '0.5.0' });
    emit('update-downloaded', { version: '0.5.0' });
    flow.install();
    vi.advanceTimersByTime(1200);
    expect(u.quitAndInstall).toHaveBeenCalledTimes(1);
  });

  it('失敗したら error。再試行（check）でまた知らせが来たら自動でダウンロードし直す', async () => {
    const { flow, u, emit } = makeFlow();
    await flow.check();
    emit('update-available', { version: '0.5.0' });
    emit('error', new Error('offline'));
    expect(flow.state()).toMatchObject({ phase: 'error', error: 'update.error.download', waiting: false });
    // error のときは入れられない
    flow.install();
    expect(u.quitAndInstall).not.toHaveBeenCalled();
    await flow.check();
    emit('update-available', { version: '0.5.0' });
    expect(u.downloadUpdate).toHaveBeenCalledTimes(2);
    emit('download-progress', { percent: 10 });
    expect(flow.state()).toMatchObject({ phase: 'downloading', percent: 10, error: null });
  });

  it('ダウンロード中・準備できたのときは確かめ直さない', async () => {
    const { flow, u, emit } = makeFlow();
    await flow.check();
    emit('update-available', { version: '0.5.0' });
    await flow.check();
    emit('update-downloaded', { version: '0.5.0' });
    await flow.check();
    expect(u.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('裏の自動の確認（auto）は、見つけた版の案内中・ダウンロード中・再起動待ち・確かめている最中は確かめ直さない', async () => {
    const { flow, u, emit } = makeFlow();
    let finish = () => {};
    u.checkForUpdates.mockImplementationOnce(() => new Promise<undefined>(resolve => { finish = () => resolve(undefined); }));
    const first = flow.auto();
    await flow.auto();
    expect(u.checkForUpdates).toHaveBeenCalledTimes(1);
    finish();
    await first;
    // 新しい版が無ければ、次の間隔でまた確かめる。失敗の後も確かめ直す
    await flow.auto();
    emit('error', new Error('offline'));
    await flow.auto();
    expect(u.checkForUpdates).toHaveBeenCalledTimes(3);
    emit('update-available', { version: '0.5.0' });
    await flow.auto();
    emit('update-downloaded', { version: '0.5.0' });
    await flow.auto();
    expect(u.checkForUpdates).toHaveBeenCalledTimes(3);
  });

  it('page：見つけた版の案内中は、裏の自動の確認で確かめ直さない', async () => {
    const fetchLatest = vi.fn(async () => 'v0.5.0');
    const { flow } = makeFlow({ mode: 'page', updater: null, fetchLatest });
    await flow.auto();
    await flow.auto();
    expect(fetchLatest).toHaveBeenCalledTimes(1);
    expect(flow.state()).toMatchObject({ phase: 'available', version: '0.5.0' });
  });

  it('無効（開発中）は何もしない', async () => {
    const { flow, u, emit } = makeFlow({ enabled: false, updater: null });
    await flow.check();
    flow.install();
    emit('update-available', { version: '0.5.0' });
    expect(flow.state()).toMatchObject({ enabled: false, phase: 'none', restarting: false, waiting: false });
    expect(u.checkForUpdates).not.toHaveBeenCalled();
    expect(u.downloadUpdate).not.toHaveBeenCalled();
    expect(u.quitAndInstall).not.toHaveBeenCalled();
  });

  it('ready のまま終了するときも、次の起動の字幕のために版を覚える', () => {
    const { flow, emit, deps } = makeFlow();
    void flow.check();
    emit('update-available', { version: '0.5.0' });
    emit('update-downloaded', { version: '0.5.0' });
    flow.noteQuit();
    expect(deps.rememberUpdate).toHaveBeenCalledWith('0.5.0');
  });

  it('再起動に失敗した知らせは確認後に消える', () => {
    const { flow } = makeFlow({ restartFailed: true });
    expect(flow.state().restartFailed).toBe(true);
    expect(flow.seen().restartFailed).toBe(false);
  });

  it('更新後の字幕は 1 回だけ。seen で updated を消して覚えたのを忘れる', () => {
    const { flow, deps } = makeFlow({ initialUpdated: '0.5.0' });
    expect(flow.state().updated).toBe('0.5.0');
    flow.seen();
    expect(flow.state().updated).toBeNull();
    expect(deps.forgetUpdate).toHaveBeenCalledTimes(1);
    flow.seen();
    expect(deps.forgetUpdate).toHaveBeenCalledTimes(1);
  });

  it('page（署名のない Mac）：新しい版があれば available、install でダウンロードのページを開く', async () => {
    const fetchLatest = vi.fn(async () => 'v0.5.0');
    const { flow, deps, u } = makeFlow({ mode: 'page', updater: null, fetchLatest });
    await flow.check();
    expect(flow.state()).toMatchObject({ phase: 'available', mode: 'page', version: '0.5.0', enabled: true });
    expect(u.checkForUpdates).not.toHaveBeenCalled();
    flow.install();
    expect(deps.openPage).toHaveBeenCalledTimes(1);
    expect(u.quitAndInstall).not.toHaveBeenCalled();
    // 新しい版でなければ none
    fetchLatest.mockResolvedValueOnce('v0.4.2');
    await flow.check();
    expect(flow.state()).toMatchObject({ phase: 'none', version: null });
    flow.install();
    expect(deps.openPage).toHaveBeenCalledTimes(1);
    // 先行版は正式版のときは見ない
    fetchLatest.mockResolvedValueOnce('v0.6.0-beta.1');
    await flow.check();
    expect(flow.state()).toMatchObject({ phase: 'none' });
    // つながらなければ error
    fetchLatest.mockRejectedValueOnce(new Error('offline'));
    await flow.check();
    expect(flow.state()).toMatchObject({ phase: 'error', error: 'update.error.check' });
  });

  const bundle = [
    { version: '0.5.0', date: '2026-12-20', title: { ja: '速くしました', en: 'Faster' }, sections: [{ kind: 'better', items: [{ ja: '速くなりました。', en: 'Faster.' }] }] },
    { version: '0.4.3', date: '2026-12-19', visible: false },
    { version: '0.4.2', date: '2026-12-18', visible: false },
  ];
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('新しい版が見つかったら、その版のリリースノートを 1 回だけ読んで notes に載せる（ダウンロード中・準備できたも保つ）', async () => {
    const fetchNotes = vi.fn(async () => bundle);
    const { flow, emit, seen } = makeFlow({ fetchNotes });
    expect(flow.state().notes).toBeUndefined();
    emit('update-available', { version: '0.5.0' });
    expect(fetchNotes).toHaveBeenCalledWith('0.5.0');
    // 読んでいる間は undefined（画面は「0.5.0 で変わること」の 1 行だけ）
    expect(flow.state().notes).toBeUndefined();
    await tick();
    expect(flow.state().notes?.map((r) => r.version)).toEqual(['0.5.0', '0.4.3']);
    expect(seen.at(-1)?.notes?.[0].title?.ja).toBe('速くしました');
    emit('download-progress', { percent: 50 });
    emit('update-downloaded', { version: '0.5.0' });
    expect(flow.state()).toMatchObject({ phase: 'ready', version: '0.5.0' });
    expect(flow.state().notes?.length).toBe(2);
    expect(fetchNotes).toHaveBeenCalledTimes(1);
  });

  it('リリースノートを読めなければ notes は null（更新はそのまま進む）。版が無ければ載せない', async () => {
    const fetchNotes = vi.fn(async () => { throw new Error('offline'); });
    const { flow, emit, u } = makeFlow({ fetchNotes });
    expect('notes' in flow.state()).toBe(false);
    emit('update-available', { version: '0.5.0' });
    await tick();
    expect(flow.state().notes).toBeNull();
    expect(u.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(flow.state().phase).toBe('downloading');
  });

  it('page でも見つかった版のリリースノートを読む。前の版（lastFrom）は状態が変わっても保つ', async () => {
    const fetchNotes = vi.fn(async () => bundle);
    const { flow } = makeFlow({ mode: 'page', updater: null, fetchLatest: vi.fn(async () => 'v0.5.0'), fetchNotes, initialLastFrom: '0.4.1' });
    expect(flow.state().lastFrom).toBe('0.4.1');
    await flow.check();
    await tick();
    expect(fetchNotes).toHaveBeenCalledWith('0.5.0');
    expect(flow.state()).toMatchObject({ phase: 'available', lastFrom: '0.4.1' });
    expect(flow.state().notes?.[0].version).toBe('0.5.0');
  });
});
