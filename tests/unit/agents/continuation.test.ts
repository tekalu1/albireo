import { expect, it, vi } from 'vitest';
import { runWithContinuation } from '../../../src/main/agents/continuation';
import type { Turn } from '../../../src/main/agents/turn';

function setup() {
  const controller = new AbortController();
  const turn = {
    signal: controller.signal, onSession: vi.fn(), delta: vi.fn(), runTool: vi.fn(),
    prompt: '元の依頼', images: ['image'], note: 'note',
  } as unknown as Turn;
  return { controller, turn };
}

it.each(['続けます。', '続けてクリックしてみます。', "I'll continue."])('宣言が繰り返されても循環しない %s', async text => {
  const run = vi.fn(async (t: Turn) => { t.onSession?.('same'); t.delta(text); });
  await runWithContinuation(run, setup().turn);
  expect(run).toHaveBeenCalledTimes(2);
  const next = run.mock.calls[1][0];
  expect(next.resume).toEqual({ id: 'same', prompt: expect.stringContaining('no new user permission'), images: [] });
  expect(next.prompt).toContain('Do not use tools');
  expect(next.prompt).not.toContain('元の依頼');
  expect(next.note).toBeUndefined();
});

it.each(['続けますか？', 'よければ続けます。', '「続けます」', '明日再開します。', '続けます。完了しました。'])('続行しない %s', async text => {
  const run = vi.fn(async (t: Turn) => { t.onSession?.('same'); t.delta(text); });
  await runWithContinuation(run, setup().turn);
  expect(run).toHaveBeenCalledTimes(1);
});

it.each(['native', 'host', 'lost'])('宣言の後に操作済み、または会話が失われた場合は戻さない %s', async kind => {
  const run = vi.fn(async (t: Turn) => {
    t.onSession?.('same');
    t.delta('続けます。');
    if (kind === 'native') t.onTool?.('id', 'test', 'start');
    if (kind === 'host') await t.runTool('test', {});
    if (kind === 'lost') t.onSession?.(null);
  });
  await runWithContinuation(run, setup().turn);
  expect(run).toHaveBeenCalledTimes(1);
});

it('停止を優先する', async () => {
  const { turn, controller } = setup();
  const run = vi.fn(async (t: Turn) => {
    t.onSession?.('same');
    t.delta('続けます。');
    controller.abort();
  });
  await expect(runWithContinuation(run, turn)).rejects.toThrow();
  expect(run).toHaveBeenCalledTimes(1);
});
