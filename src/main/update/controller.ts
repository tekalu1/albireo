// 自動更新の状態の機械。electron-updater の autoUpdater を直接触らず、同じ口のもの（UpdaterLike）を渡して使う。
// 単体試験は偽の UpdaterLike を渡して、この機械だけを確かめる（electron を読み込まない）。
// ここは electron-updater の知らせを状態に写すだけ。自動のダウンロード・作業中は待つ・再起動は flow.ts が受け持つ。
import type { UpdateMode, UpdateState } from '@shared/update';

/** electron-updater の autoUpdater のうち、ここで使う口だけ */
export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowPrerelease: boolean;
  allowDowngrade: boolean;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  on(event: 'update-available', cb: (info: { version: string }) => void): unknown;
  on(event: 'update-not-available', cb: (info: unknown) => void): unknown;
  on(event: 'download-progress', cb: (p: { percent: number }) => void): unknown;
  on(event: 'update-downloaded', cb: (info: { version: string }) => void): unknown;
  on(event: 'error', cb: (e: Error) => void): unknown;
}

export interface UpdateController {
  state(): UpdateState;
  /** 新しい版を確かめる。enabled でなければ何もしない。ダウンロード中・準備できたのときは何もしない */
  check(): Promise<UpdateState>;
  /** 見つかった版をダウンロードする（available のときだけ） */
  download(): Promise<UpdateState>;
  /** 入れて再起動する（ready のときだけ） */
  install(): void;
}

export function createUpdateController(
  updater: UpdaterLike,
  opts: { enabled: boolean; currentVersion: string; onChange?: (s: UpdateState) => void; mode?: UpdateMode },
): UpdateController {
  let state: UpdateState = {
    phase: 'none',
    current: opts.currentVersion,
    version: null,
    percent: null,
    error: null,
    enabled: opts.enabled,
    mode: opts.mode ?? 'auto',
    waiting: false,
    restarting: false,
    updated: null,
  };
  const set = (patch: Partial<UpdateState>) => {
    state = { ...state, ...patch };
    opts.onChange?.(state);
  };

  if (opts.enabled) {
    // 自動ではダウンロードしない（flow.ts が update-available の直後に download() を呼ぶ）。
    // 終了したときに入れる（モックの推奨「入れる」：ボタンを押さない人も次の起動で最新になる）
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = true;
    updater.allowDowngrade = false;
    // 先行版のタグ（版に - が入る）で配った版だけ先行版を見る
    updater.allowPrerelease = opts.currentVersion.includes('-');

    updater.on('update-available', (info) => {
      // ダウンロード中に別の知らせが来ても、進み具合は消さない
      if (state.phase === 'downloading') set({ version: info.version });
      else set({ phase: 'available', version: info.version, percent: null, error: null });
    });
    updater.on('update-not-available', () => {
      if (state.phase === 'downloading') return;
      set({ phase: 'none', version: null, percent: null, error: null });
    });
    updater.on('download-progress', (p) => {
      set({ phase: 'downloading', percent: Math.max(0, Math.min(100, Math.round(p.percent))), error: null });
    });
    updater.on('update-downloaded', (info) => {
      set({ phase: 'ready', version: info.version, percent: 100, error: null });
    });
    updater.on('error', () => {
      const key = state.phase === 'downloading' ? 'update.error.download' : 'update.error.check';
      set({ phase: 'error', percent: null, error: key });
    });
  }

  return {
    state: () => state,
    async check() {
      if (!opts.enabled) return state;
      if (state.phase === 'downloading' || state.phase === 'ready') return state;
      set({ phase: 'none', percent: null, error: null });
      try {
        await updater.checkForUpdates();
      } catch {
        set({ phase: 'error', percent: null, error: 'update.error.check' });
      }
      return state;
    },
    async download() {
      if (!opts.enabled || state.phase !== 'available') return state;
      set({ phase: 'downloading', percent: 0, error: null });
      try {
        await updater.downloadUpdate();
      } catch {
        set({ phase: 'error', percent: null, error: 'update.error.download' });
      }
      return state;
    },
    install() {
      if (!opts.enabled || state.phase !== 'ready') return;
      updater.quitAndInstall(false, true);
    },
  };
}
