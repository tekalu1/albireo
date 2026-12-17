// 回の始めの待ち（短い返事が 0.3 秒から 1.4〜1.7 秒になった件）。
// - 回の終わり（settle）に、Windows で先に起こしたデーモンを止めない（止めると、次の回の始めがプロセスの一覧を待ち、デーモンを起こし直す）
// - 記録の pid が生きていなければ、プロセスの一覧（tasklist。約 0.9 秒）を引かずに「もう居ない」とする
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stopBrowserDaemon } from '../../../src/pleiad/core/agent-browser.mjs';

const settleBrowserEnvironment = vi.fn(async () => true);
vi.mock('../../../src/main/computer/pleiad-host', () => ({
  agentT: () => '', browserConfigFile: () => '', browserEnvironment: vi.fn(), browserInstruction: () => '',
  createChromeDownloads: () => ({}), settleBrowserEnvironment, stopBrowserDaemon: vi.fn(),
  createSecretFill: () => async () => ({ ok: false, text: '' }), normalizeSite: (s: string) => s, siteMatches: () => null,
}));
vi.mock('../../../src/main/store/secrets', () => ({ getSecret: () => null, listSecrets: () => [] }));
vi.mock('../../../src/main/computer/helper', () => ({ browserExecutable: () => undefined }));

let dir = '';
afterEach(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = '';
  settleBrowserEnvironment.mockClear();
});

describe('agent-browser のデーモンと回の始めの待ち', () => {
  it('回の終わりに、Windows では先に起こしたデーモンを止めない（ほかの OS は今までどおり片付ける）', async () => {
    const { createBrowser } = await import('../../../src/main/computer/browser');
    const browser = createBrowser({ userData: os.tmpdir(), locale: () => 'ja' });
    await browser.settle(() => false, 'win32');
    expect(settleBrowserEnvironment).not.toHaveBeenCalled();
    await browser.settle(() => false, 'darwin');
    expect(settleBrowserEnvironment).toHaveBeenCalledTimes(1);
  });

  it('記録の pid が生きていなければ、プロセスの一覧を引かずに gone。生きていれば今までどおり名前で確かめる', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'albireo-daemon-'));
    const socketDir = path.join(dir, 'socket');
    fs.mkdirSync(socketDir);
    const session = `ply-${crypto.createHash('sha256').update(path.resolve(dir)).digest('hex').slice(0, 24)}`;
    fs.writeFileSync(path.join(socketDir, `${session}.pid`), '4242');
    const processes = vi.fn(async () => new Map([[4242, 'notepad.exe']]));
    expect(await stopBrowserDaemon(dir, { processes, isAlive: () => false }, socketDir)).toBe('gone');
    expect(processes).not.toHaveBeenCalled();
    // pid が使い回されて別のプロセスが生きている: 一覧で名前を見て、agent-browser でなければ落とさない
    const kill = vi.fn();
    expect(await stopBrowserDaemon(dir, { processes, kill, isAlive: () => true }, socketDir)).toBe('gone');
    expect(processes).toHaveBeenCalledTimes(1);
    expect(kill).not.toHaveBeenCalled();
  });
});
