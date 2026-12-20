// 設定・秘密情報・オンボーディングの IPC。持ち主：単位 F。
// 起動のとき：まだオンボーディングを終えていなければ開く。終えていても、使えるエージェントが無ければ
// エージェントの手順だけ（?state=again）で開く（O-01・O-22）。
import { app, BrowserWindow, shell, systemPreferences } from 'electron';
import { execFile } from 'node:child_process';
import type { AgentProfile } from '@shared/agent';
import type { EnvInfo, MacPerm } from '@shared/settings';
import { findExecutable } from '../agents/claude-path';
import { noteModel } from '../agents/connections';
import { macHelperPermissions, requestMacHelperPermission } from '../computer/platform/darwin';
import { broadcast, handle, sendTo } from '../ipc/handle';
import { getMainWindow } from '../windows/main-window';
import { loadSettings, saveSettings } from '../store/settings';
import { deleteSecret, getSecret, hasSecret, listSecrets, setSecret } from '../store/secrets';
import { cancelFastDownload, fastDownloadStatus, memoryEnough } from '../fast/downloads';
import { currentIssue, reportIssue, testFastOpenRouterKey } from '../fast/decision';
import { localDevice, refreshLocal, registerLocal } from '../fast/local';
import { listDownloads, startDownload } from './downloads';
import { testKey } from './keytest';
import { runShots } from './shots';
import { closePageWindow, fitSheet, openPageWindow } from './windows';

/** 使えるエージェントがあるか（鍵が要るものは鍵があるか。Claude Code は手元の認証を使う） */
export function hasUsableAgent(agents: AgentProfile[], has: (name: string) => boolean = hasSecret): boolean {
  return agents.some((a) => a.enabled && (!a.secretRef || has(a.secretRef)));
}

let env: EnvInfo | null = null;
async function getEnv(): Promise<EnvInfo> {
  if (env) return env;
  let gpu = false;
  try {
    const info = (await app.getGPUInfo('basic')) as { gpuDevice?: { vendorId?: number }[] };
    gpu = !!info.gpuDevice?.some((d) => d.vendorId === 0x10de); // NVIDIA
  } catch { /* 取れなければ GPU なしとして Nano を選ぶ */ }
  // Mac は Apple Silicon なら Metal で Cohere Transcribe 2.0 を動かせる（Intel Mac には Metal 版が無い）
  const sttGpu = gpu || (process.platform === 'darwin' && process.arch === 'arm64');
  env = { platform: process.platform, gpu, sttGpu };
  return env;
}

/**
 * Mac の許可（アクセシビリティ・画面収録・マイク）。
 * アクセシビリティと画面収録は、実際に入力・撮影をする Swift のヘルパーの答えを正とする（本体と TCC の主体がずれても誤って「許可済み」にしない）。
 * ヘルパーが無い・答えないときだけ、Electron 本体（systemPreferences）の結果に戻す。マイクは本体が録るので本体の結果。
 */
async function macPerms(): Promise<Record<MacPerm, boolean>> {
  if (process.platform !== 'darwin') return { acc: true, scr: true, mic: true };
  const mic = systemPreferences.getMediaAccessStatus('microphone') === 'granted';
  const helper = await macHelperPermissions();
  if (helper) return { acc: helper.accessibility, scr: helper.screen, mic };
  return {
    acc: systemPreferences.isTrustedAccessibilityClient(false),
    scr: systemPreferences.getMediaAccessStatus('screen') === 'granted',
    mic,
  };
}

// Mac の GUI 起動は PATH が乏しいので、claude と同じ探し方（よくある場所・ログインシェルの PATH）を使う。
function findOnPath(cmd: string): Promise<string | undefined> {
  if (process.platform === 'darwin') return Promise.resolve(findExecutable(cmd));
  return new Promise((r) => {
    execFile(process.platform === 'win32' ? 'where' : 'which', [cmd], { timeout: 3000, windowsHide: true }, (err, out) =>
      r(err ? undefined : String(out).split(/\r?\n/)[0]?.trim() || undefined));
  });
}

export function registerSettings(): void {
  registerLocal();
  handle('fast:state', async () => ({
    memoryEnough: memoryEnough(), hasKey: hasSecret('OPENROUTER_API_KEY'), issue: currentIssue(), download: await fastDownloadStatus(),
    accelerator: await localDevice() ? (process.platform === 'darwin' ? 'metal' : 'nvidia') : 'cpu',
  } as const));
  handle('fast:testKey', async ({ value }) => {
    const key = value ?? getSecret('OPENROUTER_API_KEY');
    // 保存してある鍵があるのに読み出せない（復号できない）ときは「鍵が違う」と混同しない
    if (!value && !key && hasSecret('OPENROUTER_API_KEY')) return { ok: false, error: 'unreadable' as const, detail: 'cannot decrypt saved key' };
    const r = await testFastOpenRouterKey(key);
    if (!value && (r.ok || r.error === 'key' || r.issue)) reportIssue(r.ok ? null : r.issue ?? 'key');
    return r;
  });
  handle('settings:get', () => loadSettings());
  handle('settings:set', (patch) => {
    const s = saveSettings(patch);
    if (patch.fast) refreshLocal();
    if (patch.fast && (!s.fast?.enabled || s.fast.way !== 'local')) cancelFastDownload();
    broadcast('settings:changed', s);
    return s;
  });
  handle('settings:env', () => getEnv());
  handle('settings:macPerms', () => macPerms());
  handle('settings:openMacPerm', ({ k }) => {
    if (process.platform !== 'darwin') return;
    // 許可を求めるのは、実際に操作するヘルパー（初回は OS の窓が出て、システム設定の一覧に載る）。
    // ヘルパーが無い・答えないときは、アクセシビリティだけ本体で求める（画面収録は本体から求める API が無いのでペインを開くだけ）。
    // 窓の返事を待つことがあるので待たずにペインを開く
    if (k === 'acc') {
      void requestMacHelperPermission('accessibility').then((ok) => {
        if (!ok) systemPreferences.isTrustedAccessibilityClient(true);
      });
    }
    if (k === 'scr') void requestMacHelperPermission('screen');
    if (k === 'mic') void systemPreferences.askForMediaAccess('microphone').catch(() => {});
    const pane = k === 'acc' ? 'Privacy_Accessibility' : k === 'mic' ? 'Privacy_Microphone' : 'Privacy_ScreenCapture';
    void shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${pane}`);
  });

  handle('settings:fit', ({ height, inner }, e) => fitSheet(BrowserWindow.fromWebContents(e.sender), height, inner));
  handle('secrets:list', () => listSecrets());
  handle('secrets:set', ({ name, value, user }) => {
    setSecret(name, value, user);
    if (name === 'OPENROUTER_API_KEY') reportIssue(null);
    broadcast('secrets:changed', listSecrets());
  });
  handle('secrets:delete', ({ name }) => {
    deleteSecret(name);
    if (name === 'OPENROUTER_API_KEY') reportIssue(null);
    broadcast('secrets:changed', listSecrets());
  });
  handle('secrets:test', async ({ name, value, model }) => {
    const key = value ?? getSecret(name);
    // 保存してある鍵があるのに読み出せない（復号できない）ときは「鍵が違う」と混同しない
    if (!value && !key && hasSecret(name)) return { ok: false, error: 'unreadable' as const, detail: 'cannot decrypt saved key' };
    // 既定のモデルのどれが通ったかは鍵（の hash）ごとに覚える。設定には書かないので、保存前の鍵でもよい
    const { model: passed, ...result } = await testKey(name, key, model);
    if (key && result.ok && passed) noteModel(name, key, passed);
    return result;
  });

  handle('onboarding:state', () => ({ again: loadSettings().onboarded }));
  handle('onboarding:downloads', () => listDownloads());
  handle('onboarding:startDownload', ({ id }) => {
    void startDownload(id, (p) => {
      if (p.done && (id === 'fast' || id === 'stt')) refreshLocal();
      broadcast('onboarding:progress', p);
    });
  });
  handle('onboarding:detectAgents', async () => {
    const path = await findOnPath('claude');
    return [{ kind: 'claude-code', found: !!path, ...(path ? { path } : {}) }];
  });
  handle('onboarding:finish', () => {
    const again = loadSettings().onboarded;
    // 途中経過は終わったら消す（設定ファイルに残さない）
    const s = saveSettings({ onboarded: true, onboarding: undefined });
    broadcast('settings:changed', s);
    closePageWindow('onboarding');
    // 本物の星（A）が横の吹き出しで挨拶を引き継ぐ（オンボーディングの最後の一言と同じ）
    const m = getMainWindow();
    if (m && !m.isDestroyed()) sendTo(m, 'win:greet', { again });
  });

  // 画面写し（ALBIREO_SHOT_DIR）：各状態を見えない窓で撮って終わる
  if (process.env.ALBIREO_SHOT_DIR) { void runShots(process.env.ALBIREO_SHOT_DIR); return; }
  // 煙試験（ALBIREO_SMOKE_DIR）と更新の画面写し（ALBIREO_UPDATE_SHOTS）の間は開かない（窓の試験を邪魔しない）
  if (process.env.ALBIREO_SMOKE_DIR || process.env.ALBIREO_UPDATE_SHOTS) return;
  const s = loadSettings();
  if (!s.onboarded) openPageWindow('onboarding');
  else if (!hasUsableAgent(s.agents)) openPageWindow('onboarding', { state: 'again' });
}
