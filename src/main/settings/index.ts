// 設定・秘密情報・オンボーディングの IPC。持ち主：単位 F。
// 起動のとき：まだオンボーディングを終えていなければ開く。終えていても、使えるエージェントが無ければ
// エージェントの手順だけ（?state=again）で開く（O-01・O-22）。
import { app, BrowserWindow, shell, systemPreferences } from 'electron';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DEFAULT_AGENT, NEXUS_MODEL, type AgentProfile } from '@shared/agent';
import type { EnvInfo, MacPerm } from '@shared/settings';
import { findExecutable } from '../agents/claude-path';
import { broadcast, handle, sendTo } from '../ipc/handle';
import { getMainWindow } from '../windows/main-window';
import { loadSettings, saveSettings } from '../store/settings';
import { deleteSecret, getSecret, hasSecret, listSecrets, setSecret } from '../store/secrets';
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
  env = { platform: process.platform, gpu };
  return env;
}

function macPerms(): Record<MacPerm, boolean> {
  if (process.platform !== 'darwin') return { acc: true, scr: true, mic: true };
  return {
    acc: systemPreferences.isTrustedAccessibilityClient(false),
    scr: systemPreferences.getMediaAccessStatus('screen') === 'granted',
    mic: systemPreferences.getMediaAccessStatus('microphone') === 'granted',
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
  // 入力中の鍵を試しただけでは保存しない。同じ鍵を保存した時点で成功したモデルを反映する。
  let pending: { hash: string; model: string } | undefined;
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  function saveFireworksModel(model: string) {
    const { agents } = loadSettings();
    const next = agents.map(a => a.secretRef === DEFAULT_AGENT.secretRef && a.model !== model &&
      (a.model === DEFAULT_AGENT.model || a.model === NEXUS_MODEL) ? { ...a, model } : a);
    if (next.some((a, i) => a !== agents[i])) broadcast('settings:changed', saveSettings({ agents: next }));
  }
  handle('settings:get', () => loadSettings());
  handle('settings:set', (patch) => {
    const s = saveSettings(patch);
    broadcast('settings:changed', s);
    return s;
  });
  handle('settings:env', () => getEnv());
  handle('settings:macPerms', () => macPerms());
  handle('settings:openMacPerm', ({ k }) => {
    if (process.platform !== 'darwin') return;
    if (k === 'acc') systemPreferences.isTrustedAccessibilityClient(true);
    if (k === 'mic') void systemPreferences.askForMediaAccess('microphone').catch(() => {});
    const pane = k === 'acc' ? 'Privacy_Accessibility' : k === 'mic' ? 'Privacy_Microphone' : 'Privacy_ScreenCapture';
    void shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${pane}`);
  });

  handle('settings:fit', ({ height, inner }, e) => fitSheet(BrowserWindow.fromWebContents(e.sender), height, inner));
  handle('secrets:list', () => listSecrets());
  handle('secrets:set', ({ name, value, user }) => {
    setSecret(name, value, user);
    if (name === DEFAULT_AGENT.secretRef) {
      if (pending?.hash === hash(value)) saveFireworksModel(pending.model);
      pending = undefined;
    }
    broadcast('secrets:changed', listSecrets());
  });
  handle('secrets:delete', ({ name }) => {
    deleteSecret(name);
    if (name === DEFAULT_AGENT.secretRef) pending = undefined;
    broadcast('secrets:changed', listSecrets());
  });
  handle('secrets:test', async ({ name, value, model }) => {
    const key = value ?? getSecret(name);
    const result = await testKey(name, key, model);
    if (key && name === DEFAULT_AGENT.secretRef && model === DEFAULT_AGENT.model && result.ok && result.model) {
      if (value) pending = { hash: hash(key), model: result.model };
      else if (key === getSecret(name)) saveFireworksModel(result.model);
    }
    return result;
  });

  handle('onboarding:state', () => ({ again: loadSettings().onboarded }));
  handle('onboarding:downloads', () => listDownloads());
  handle('onboarding:startDownload', ({ id }) => { void startDownload(id, (p) => broadcast('onboarding:progress', p)); });
  handle('onboarding:detectAgents', async () => {
    const path = await findOnPath('claude');
    return [{ kind: 'claude-code', found: !!path, ...(path ? { path } : {}) }];
  });
  handle('onboarding:finish', () => {
    const again = loadSettings().onboarded;
    const s = saveSettings({ onboarded: true });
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
