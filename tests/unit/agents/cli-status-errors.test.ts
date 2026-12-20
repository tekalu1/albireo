// CLI の状態確認：1 つの CLI だけを調べられ、例外は「未インストール」ではなく「確かめられなかった」になる
import { expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('../../../src/main/agents/claude-path', () => ({
  cliEnv: () => ({}),
  findCli: (kind: string) => { fake.calls.push(kind); return `/fake/${kind}`; },
}));
vi.mock('../../../src/main/agents/codex-app', () => ({
  codexLogin: async () => { throw new Error('boom'); },
}));
vi.mock('../../../src/main/agents/copilot', () => ({
  copilotLogin: async () => ({ loggedIn: true, account: null }),
}));

const { cliInfos, clearCliCache } = await import('../../../src/main/agents/cli-status');

it('ログイン確認の例外は未インストールにせず、その CLI だけを調べる', async () => {
  clearCliCache();
  fake.calls.length = 0;
  const infos = await cliInfos({ refresh: true, kind: 'codex' });
  expect(infos).toEqual({
    codex: expect.objectContaining({
      installed: true,
      login: { loggedIn: false, unconfirmed: true },
      loginCommand: 'codex login',
    }),
  });
  expect(fake.calls).toEqual(['codex']);
});
