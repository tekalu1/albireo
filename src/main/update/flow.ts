// 更新の流れ（画面の知らせ・トレイ・設定の行が読む 1 つの状態をまとめる）。electron を読み込まないので単体で試験できる。
// - 自動の確認とダウンロード：check() で新しい版が見つかったら、そのまま裏でダウンロードを始める（モック：いつもオン）
// - 裏の自動の確認：auto() は起動の後と起動中の一定の間隔で呼ぶ。見つけた版の案内中・ダウンロード中・再起動待ちの間は確かめ直さない
// - 1 クリックで入れて再起動：install() は ready のときだけ。AI が作業中なら waiting にして、作業が終わったら再起動する
// - 待つのをやめる：cancel() で ready に戻る
// - 終了したときに入る（controller の autoInstallOnAppQuit）：ready のまま終わるときは次の起動で字幕を出せるよう覚える
// - mode: 'page'（署名のない Mac）：electron-updater は使わず、GitHub の最新リリースを見て、あればダウンロードのページを開く
// - リリースノート：新しい版が見つかったら、その版の分を 1 回だけ読んで state.notes に載せる（設定のアップデートの画面と、星の横の［再起動して更新］の吹き出しが読む）
import type { Release, UpdateMode, UpdateState } from '@shared/update';
import { createUpdateController, type UpdaterLike } from './controller';
import { notesBetween } from './notes';
import { displayVersion, isNewerVersion } from './version';

// 閉じる前に再起動の字幕を読めるようにする。
const RESTART_CAPTION_MS = 1_200;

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
  rememberUpdate: (version: string, tried?: boolean) => void;
  restartFailed?: boolean;
  /** 更新後の字幕を見た（覚えたのを消す） */
  forgetUpdate?: () => void;
  /** この起動で字幕を出す版（更新した直後の起動のときだけ） */
  initialUpdated?: string | null;
  /** 最後に更新する前の版（update.json の last。次に更新するまで「変わったこと」を出す） */
  initialLastFrom?: string | null;
  /**
   * 見つかった版のリリースノート（その版の Release の添付 release-notes.json の中身）を読む。版ごとに 1 回だけ呼ぶ。
   * 読めなければ投げる（state.notes は null になり、画面は「ページで見る」を出す）
   */
  fetchNotes?: (version: string) => Promise<unknown>;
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
    restartFailed: deps.restartFailed,
    updated: deps.initialUpdated ?? null,
    lastFrom: deps.initialLastFrom ?? null,
  };
  let controller: ReturnType<typeof createUpdateController> | null = null;
  let autoDownloading = false;
  let pageChecking = false;
  let autoChecking = false;
  let restartTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let offBusy: (() => void) | null = null;
  // リリースノートを読んだ版と、その中身（読んでいる間は undefined・読めなければ null）
  let notesFor: string | null = null;
  let notes: Release[] | null | undefined;

  /** state.notes は、見つかった版の分を読んだ（読もうとした）ときだけ載せる */
  const withNotes = (s: UpdateState): UpdateState => {
    const out: UpdateState = { ...s };
    delete out.notes;
    if (s.version && s.version === notesFor && notes !== undefined) out.notes = notes;
    return out;
  };
  const emit = (next: UpdateState) => {
    state = withNotes(next);
    if (!disposed) deps.onChange(state);
    loadNotes();
  };
  const set = (patch: Partial<UpdateState>) => emit({ ...state, ...patch });

  /** 新しい版が見つかったら（案内中・ダウンロード中・準備できた）、その版のリリースノートを 1 回だけ読む */
  function loadNotes(): void {
    const v = state.version;
    if (!deps.fetchNotes || disposed || !v || notesFor === v || !['available', 'downloading', 'ready'].includes(state.phase)) return;
    notesFor = v; notes = undefined;
    void deps.fetchNotes(v)
      .then((json) => notesBetween(json, deps.currentVersion, v))
      .catch(() => null)
      .then((list) => {
        if (disposed || notesFor !== v) return;
        notes = list;
        if (state.version === v) emit(state);
      });
  }

  function restart(): void {
    if (!controller || state.restarting || state.phase !== 'ready') return;
    if (state.version) deps.rememberUpdate(state.version, true);
    emit({ ...state, waiting: false, restarting: true });
    restartTimer = setTimeout(() => controller?.install(), RESTART_CAPTION_MS);
  }

  function onController(s: UpdateState): void {
    if (disposed) return;
    const next: UpdateState = {
      ...s,
      mode: deps.mode,
      waiting: s.phase === 'ready' ? state.waiting : false,
      restarting: state.restarting,
      updated: state.updated,
      restartFailed: state.restartFailed,
      lastFrom: state.lastFrom,
    };
    state = withNotes(next);
    // 新しい版が見つかったら、そのまま裏でダウンロードを始める（利用者の操作は要らない）
    if (s.phase === 'available' && !autoDownloading && controller) {
      autoDownloading = true;
      void controller.download();
    }
    if (s.phase !== 'available' && s.phase !== 'downloading') autoDownloading = false;
    if (!disposed) deps.onChange(state);
    loadNotes();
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
      if (state.updated !== null || state.restartFailed) {
        set({ updated: null, restartFailed: false });
        deps.forgetUpdate?.();
      }
      return state;
    },
    dispose() {
      disposed = true;
      clearTimeout(restartTimer);
      offBusy?.();
      offBusy = null;
    },
  };
}
