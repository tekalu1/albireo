// 自動更新の本体側の入口。electron-updater の autoUpdater と、作業中か（app-ipc）・トレイのメニュー・
// 更新後の字幕の覚え書き（store.ts）を flow.ts につなぐ。
// - 起動したら裏で確かめ、起動中も一定の間隔で確かめ直す（新しい版があれば自動でダウンロードする。設定にしない・いつもオン）
// - 画面（星の横の札・トレイ・設定の行）は update:state を見て、［再起動して更新］などを出す
// - 新しい版が見つかったら、その版の Release の添付 release-notes.json を 1 回だけ読み、変わることを update:state の notes に載せる
// - 署名のない Mac では electron-updater で入れられないので mode: 'page'：GitHub の最新リリースを見て、
//   新しい版があればダウンロードのページを開く
// - 開発中（未パッケージ）・app-update.yml が無いときは何もしない
import { app, net, shell } from 'electron';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { autoUpdater } from 'electron-updater';
import { getAppState, onAppStateChange } from '../app-ipc';
import { broadcast, handle } from '../ipc/handle';
import { setUpdateMenu } from '../windows/tray';
import { STARTUP_CHECK_MS, UPDATE_CHECK_INTERVAL_MS } from '@shared/execution-limits';
import type { UpdateState } from '@shared/update';
import type { UpdaterLike } from './controller';
import { createUpdateFlow, type UpdateFlow } from './flow';
import { UPDATE_LABELS, updateMenuRows } from './menu';
import { isDeveloperIdSigned, latestReleaseApiUrl, parsePublish, releaseNotesAssetUrl, releasesPageUrl, releaseTagPageUrl } from './platform';
import { compareVersions } from './version';
import { clearPending, readUpdateStore, rememberPending, resolveUpdated, writeUpdateStore, type UpdateStore } from './store';

const BUSY = new Set(['thinking', 'operating', 'speaking']);
const DEFAULT_REPO = { owner: 'tekalu1', repo: 'albireo' };
/**
 * リリースノート（Release の添付 release-notes.json。数十 KB）を読むのを諦めるまで。
 * 読めなくても更新は進み、画面は「ページで見る」を出すだけなので、ダウンロードより短く切る
 */
const NOTES_FETCH_TIMEOUT_MS = 20_000;

let flow: UpdateFlow | null = null;
let releaseRepo = DEFAULT_REPO;

/** 更新を確かめられる状態か（auto：配布版で app-update.yml があるとき。page：配布版） */
export function updaterEnabled(mode: 'auto' | 'page' = 'auto'): boolean {
  if (!app.isPackaged) return false;
  if (mode === 'page') return true;
  try {
    return fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'));
  } catch {
    return false;
  }
}

/** 署名のない Mac は electron-updater（Squirrel.Mac）で入れられないので page にする */
export function updateMode(): 'auto' | 'page' {
  if (process.platform !== 'darwin') return 'auto';
  try {
    const r = spawnSync('codesign', ['-dv', '--verbose=2', app.getPath('exe')], { encoding: 'utf8' });
    return isDeveloperIdSigned(`${r.stdout ?? ''}\n${r.stderr ?? ''}`) ? 'auto' : 'page';
  } catch {
    return 'page';
  }
}

function publishRepo(): { owner: string; repo: string } {
  try {
    const p = path.join(process.resourcesPath, 'app-update.yml');
    if (fs.existsSync(p)) return parsePublish(fs.readFileSync(p, 'utf8')) ?? DEFAULT_REPO;
  } catch {
    // 読めなければ既定の配布先
  }
  return DEFAULT_REPO;
}

/** 画面・トレイが見る今の状態（まだ登録されていなければ無効の状態） */
export function getUpdateState(): UpdateState {
  return flow?.state() ?? {
    phase: 'none', current: app.getVersion(), version: null, percent: null, error: null,
    enabled: false, mode: 'auto', waiting: false, restarting: false, updated: null,
  };
}

export function updateCheck(): Promise<UpdateState> {
  return flow?.check() ?? Promise.resolve(getUpdateState());
}
export function updateInstall(): void { flow?.install(); }
export function updateCancel(): void { flow?.cancel(); }

export function registerUpdate(): void {
  const mode = updateMode();
  releaseRepo = publishRepo();
  const enabled = updaterEnabled(mode);
  const storePath = path.join(app.getPath('userData'), 'update.json');
  let store = readUpdateStore(storePath);
  const resolved = resolveUpdated(store, app.getVersion(), compareVersions);
  const save = (next: UpdateStore) => {
    if (JSON.stringify(next) !== JSON.stringify(store)) writeUpdateStore(storePath, next);
    store = next;
  };
  save(resolved.store);

  const quiet = !!process.env.ALBIREO_QUIET || !!process.env.ALBIREO_SMOKE_DIR || !!process.env.ALBIREO_SHOT_DIR || !!process.env.ALBIREO_UPDATE_SHOTS;
  const updater = enabled && mode === 'auto' ? (autoUpdater as unknown as UpdaterLike) : null;
  flow = createUpdateFlow({
    enabled,
    mode,
    currentVersion: app.getVersion(),
    updater,
    isBusy: () => { const s = getAppState(); return !s.off && BUSY.has(s.state); },
    onBusyChange: (cb) => onAppStateChange(cb),
    openPage: () => { void shell.openExternal(releasesPageUrl(releaseRepo.owner, releaseRepo.repo)); },
    fetchLatest: async () => {
      const res = await net.fetch(latestReleaseApiUrl(releaseRepo.owner, releaseRepo.repo), {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Albireo' },
      });
      if (!res.ok) throw new Error(`update.http.${res.status}`);
      const json = (await res.json()) as { tag_name?: unknown };
      return typeof json.tag_name === 'string' ? json.tag_name : null;
    },
    rememberUpdate: (version, tried) => save(rememberPending(store, version, app.getVersion(), tried)),
    forgetUpdate: () => save(clearPending(store, app.getVersion())),
    initialUpdated: resolved.updated,
    restartFailed: resolved.failed,
    initialLastFrom: resolved.lastFrom,
    fetchNotes: async (version) => {
      const res = await net.fetch(releaseNotesAssetUrl(releaseRepo.owner, releaseRepo.repo, version), {
        headers: { Accept: 'application/json', 'User-Agent': 'Albireo' },
        signal: AbortSignal.timeout(NOTES_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`update.notes.http.${res.status}`);
      return res.json();
    },
    onChange: (s) => broadcast('update:state', s),
  });
  const f = flow;

  handle('update:state', () => f.state());
  handle('update:check', () => f.check());
  handle('update:download', () => f.download());
  handle('update:install', () => { f.install(); });
  handle('update:cancel', () => { f.cancel(); return f.state(); });
  handle('update:seen', () => f.seen());
  handle('update:notesPage', () => {
    const s = f.state();
    const v = s.version && ['available', 'downloading', 'ready'].includes(s.phase) ? s.version : null;
    void shell.openExternal(releaseTagPageUrl(releaseRepo.owner, releaseRepo.repo, v));
  });

  // トレイ（通知領域）のメニューの先頭の行。開くたびに今の状態から作る
  setUpdateMenu((lang) => {
    const L = UPDATE_LABELS[lang] ?? UPDATE_LABELS.ja;
    return updateMenuRows(f.state(), (k) => L[k]).map((r) => ({
      id: `update-${r.action}`,
      label: r.label,
      checked: r.checked,
      run: () => {
        if (r.action === 'install' || r.action === 'open') f.install();
        else if (r.action === 'cancel') f.cancel();
        else if (r.action === 'retry') void f.check();
      },
    }));
  });

  // 終了したときに入る（autoInstallOnAppQuit）ので、ready のまま閉じるときも次の起動で字幕を出せるように覚える
  app.on('before-quit', () => f.noteQuit());

  // 起動したら裏で確かめ、起動中も一定の間隔で確かめ直す（新しい版は自動でダウンロードされる）。
  // 開きっぱなしで使うと、起動時の 1 回だけでは何日も新しい版に気付かない。再起動待ちなどの間は auto() が何もしない
  if (enabled && !quiet) {
    const auto = () => { void f.auto(); };
    setTimeout(auto, STARTUP_CHECK_MS).unref?.();
    setInterval(auto, UPDATE_CHECK_INTERVAL_MS).unref?.();
  }

  // 更新の画面写し（ALBIREO_UPDATE_SHOTS）：見えない窓で各状態を撮って終わる（モックと並べて比べるため）
  if (process.env.ALBIREO_UPDATE_SHOTS) {
    const dir = process.env.ALBIREO_UPDATE_SHOTS;
    void app.whenReady().then(() => setImmediate(async () => {
      try {
        const { runUpdateShots } = await import('./shots');
        await runUpdateShots(dir);
      } catch (e) {
        console.error('update shots:', e);
      }
      app.quit();
    }));
  }
}
