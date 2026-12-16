// 設定・秘密情報・オンボーディングの IPC。持ち主：単位 F。
import { handle, broadcast } from '../ipc/handle';
import { loadSettings, saveSettings } from '../store/settings';
import { deleteSecret, listSecrets, setSecret } from '../store/secrets';

export function registerSettings(): void {
  handle('settings:get', () => loadSettings());
  handle('settings:set', (patch) => {
    const s = saveSettings(patch);
    broadcast('settings:changed', s);
    return s;
  });
  handle('secrets:list', () => listSecrets());
  handle('secrets:set', ({ name, value }) => setSecret(name, value));
  handle('secrets:delete', ({ name }) => deleteSecret(name));
  // TODO(F): onboarding:downloads / startDownload / detectAgents / finish
}
