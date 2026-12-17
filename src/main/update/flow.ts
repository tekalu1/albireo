// 更新の流れ（画面の知らせ・トレイ・設定の行が読む 1 つの状態をまとめる）。electron を読み込まないので単体で試験できる。
// - 自動の確認とダウンロード：check() で新しい版が見つかったら、そのまま裏でダウンロードを始める（モック：いつもオン）
// - 裏の自動の確認：auto() は起動の後と起動中の一定の間隔で呼ぶ。見つけた版の案内中・ダウンロード中・再起動待ちの間は確かめ直さない
// - 1 クリックで入れて再起動：install() は ready のときだけ。AI が作業中なら waiting にして、作業が終わったら再起動する
// - 待つのをやめる：cancel() で ready に戻る
// - 終了したときに入る（controller の autoInstallOnAppQuit）：ready のまま終わるときは次の起動で字幕を出せるよう覚える
// - mode: 'page'（署名のない Mac）：electron-updater は使わず、GitHub の最新リリースを見て、あればダウンロードのページを開く
import type { UpdateMode, UpdateState } from '@shared/update';
import { createUpdateController, type UpdaterLike } from './controller';
import { displayVersion, isNewerVersion } from './version';

export interface UpdateFlowDeps {
  enabled: boolean;
  mode: UpdateMode;
  currentVersion: string;
  /** auto のときの electron-updater（page・無効のときは null） */
  updater: UpdaterLike | null;
  /** AI が作業中か（考える・操作する・話す） */
  isBusy: () => boolean;
  /** 作業中かが変わったら呼ぶ。返り値は購読をやめる関数 */
  onBusyChange: (cb: () => void) => () => void;
  /** page：ダウンロードのページをブラウザーで開く */
  openPage: () => void;
  /** page：最新の版（タグ。例 'v0.5.0'）。無ければ null、つながらなければ投げる */
  fetchLatest: () => Promise<string | null>;
  /** 次の起動で「{版} にアップデートしました」と言うために覚える */
  rememberUpdate: (version: string) => void;
  /** 更新後の字幕を見た（覚えたのを消す） */
  forgetUpdate?: () => void;
  /** この起動で字幕を出す版（更新した直後の起動のときだけ） */
  initialUpdated?: string | null;
  onChange: (s: UpdateState) => void;
}

export interface UpdateFlow {
  state(): UpdateState;
  check(): Promise<UpdateState>;
  /**
   * 裏の自動の確認（起動の後と、起動中の一定の間隔。index.ts）。見つけた版の案内中（available）・ダウンロード中・
   * 入れる準備ができた（再起動待ち）間と、確かめている最中は何もしない（Pleiad desktop/updates.cjs の auto に倣う）
   */
  auto(): Promise<UpdateState>;
  download(): Promise<UpdateState>;
  install(): void;
  cancel(): void;
  /** アプリを終えるときに呼ぶ（ready のまま閉じるときは次の起動の字幕のために覚える） */
  noteQuit(): void;
  /** 更新後の字幕を見た */
  seen(): UpdateState;
  dispose(): void;
}

export function createUpdateFlow(deps: UpdateFlowDeps): UpdateFlow {
  let state: UpdateState = {
    phase: 'none',
    current: deps.currentVersion,
    version: null,
    percent: null,
    error: null,
    enabled: deps.enabled,
    mode: deps.mode,
    waiting: false,
    restarting: false,
    updated: deps.initialUpdated ?? null,
  };
  let controller: ReturnType<typeof createUpdateController> | null = null;
  let autoDownloading = false;
  let pageChecking = false;
  let autoChecking = false;
  let disposed = false;
  let offBusy: (() => void) | null = null;

  const emit = (next: UpdateState) => {
    state = next;
    if (!disposed) deps.onChange(state);
  };
  const set = (patch: Partial<UpdateState>) => emit({ ...state, ...patch });

  function restart(): void {
    if (!controller || state.restarting || state.phase !== 'ready') return;
    if (state.version) deps.rememberUpdate(state.version);
    emit({ ...state, waiting: false, restarting: true });
    controller.install();
  }

  function onController(s: UpdateState): void {
    if (disposed) return;
    const next: UpdateState = {
      ...s,
      mode: deps.mode,
      waiting: s.phase === 'ready' ? state.waiting : false,
      restarting: state.restarting,
      updated: state.updated,
    };
    state = next;
    // 新しい版が見つかったら、そのまま裏でダウンロードを始める（利用者の操作は要らない）
    if (s.phase === 'available' && !autoDownloading && controller) {
      autoDownloading = true;
      void controller.download();
    }
    if (s.phase !== 'available' && s.phase !== 'downloading') autoDownloading = false;
    if (!disposed) deps.onChange(state);
    // 待っている間に作業が終わっていたら、そのまま再起動へ
    if (s.phase === 'ready' && state.waiting && !state.restarting && !deps.isBusy()) restart();
  }

  if (deps.enabled && deps.mode === 'auto' && deps.updater) {
    controller = createUpdateController(deps.updater, {
      enabled: true,
      currentVersion: deps.currentVersion,
      mode: 'auto',
      onChange: onController,
    });
    offBusy = deps.onBusyChange(() => {
      if (disposed) return;
      if (state.waiting && !state.restarting && !deps.isBusy()) restart();
    });
  }

  async function pageCheck(): Promise<UpdateState> {
    if (pageChecking) return state;
    pageChecking = true;
    try {
      const latest = await deps.fetchLatest();
      if (disposed) return state;
      if (latest && isNewerVersion(latest, deps.currentVersion)) {
        set({ phase: 'available', version: displayVersion(latest), percent: null, error: null });
      } else {
        set({ phase: 'none', version: null, percent: null, error: null });
      }
    } catch {
      if (!disposed) set({ phase: 'error', version: null, percent: null, error: 'update.error.check' });
    } finally {
      pageChecking = false;
    }
    return state;
  }

  return {
    state: () => state,
    async check() {
      if (!deps.enabled) return state;
      if (deps.mode === 'page') return pageCheck();
      if (!controller) return state;
      await controller.check();
      return state;
    },
    async auto() {
      if (autoChecking || state.restarting || ['available', 'downloading', 'ready'].includes(state.phase)) return state;
      autoChecking = true;
      try { return await this.check(); } finally { autoChecking = false; }
    },
    async download() {
      if (!deps.enabled || deps.mode !== 'auto' || !controller) return state;
      await controller.download();
      return state;
    },
    install() {
      if (!deps.enabled) return;
      if (deps.mode === 'page') {
        if (state.phase === 'available') deps.openPage();
        return;
      }
      if (!controller || state.phase !== 'ready' || state.restarting) return;
      if (deps.isBusy()) { set({ waiting: true }); return; }
      restart();
    },
    cancel() {
      if (state.waiting && !state.restarting) set({ waiting: false });
    },
    noteQuit() {
      if (state.phase === 'ready' && state.version && !state.restarting) deps.rememberUpdate(state.version);
    },
    seen() {
      if (state.updated !== null) {
        set({ updated: null });
        deps.forgetUpdate?.();
      }
      return state;
    },
    dispose() {
      disposed = true;
      offBusy?.();
      offBusy = null;
    },
  };
}
