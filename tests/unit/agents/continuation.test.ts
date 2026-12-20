import { beforeEach, expect, it, vi } from 'vitest';
import { runWithContinuation } from '../../../src/main/agents/continuation';
import { promptOf, type Turn } from '../../../src/main/agents/turn';
import { systemOneBody } from '../../../src/main/fast/server';
import { decide, decisionAvailable } from '../../../src/main/fast/decision';

vi.mock('../../../src/main/fast/decision', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/main/fast/decision')>(),
  decide: vi.fn(), decisionAvailable: vi.fn(),
}));

const answer = (noul: number) => ({ ok: true as const, ms: 0, json: { answers: { proceed: { type: 'noul', noul } } } });
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(decisionAvailable).mockReturnValue(true);
  vi.mocked(decide).mockResolvedValue(answer(1));
});

function setup() {
  const controller = new AbortController();
  const turn = {
    signal: controller.signal, onSession: vi.fn(), delta: vi.fn(), runTool: vi.fn(),
    prompt: '元の依頼', images: ['image'], note: 'note',
  } as unknown as Turn;
  return { controller, turn };
}

async function act(t: Turn) {
  t.onSession?.('same');
  t.delta('前の発言');
  await t.runTool('test', {});
  t.delta('もう少し');
  t.delta('試します。');
}

it('はいなら最後の道具の後の文だけで判定し、同じ会話に戻る。宣言が繰り返されても循環しない', async () => {
  const run = vi.fn(act);
  const { turn } = setup();
  await runWithContinuation(run, turn);
  expect(decide).toHaveBeenCalledTimes(1);
  const payload = vi.mocked(decide).mock.calls[0][0];
  expect(payload.state).toEqual([{ type: 'text', text: 'もう少し試します。' }]);
  expect(systemOneBody(payload).state).toBe('もう少し試します。');
  expect(run).toHaveBeenCalledTimes(2);
  expect(run.mock.calls[1][0].resume).toEqual({ id: 'same', prompt: expect.stringContaining('no new user permission'), images: [] });
});

it.each(['no', 'off', 'no-key', 'timeout', 'invalid', 'failure'] as const)('自動で続けない %s', async kind => {
  if (kind === 'off' || kind === 'no-key') vi.mocked(decisionAvailable).mockReturnValue(false);
  if (kind === 'no') vi.mocked(decide).mockResolvedValue(answer(0));
  if (kind === 'invalid') vi.mocked(decide).mockResolvedValue(answer(NaN));
  if (kind === 'timeout') vi.mocked(decide).mockResolvedValue({ ok: false, reason: 'timeout' });
  if (kind === 'failure') vi.mocked(decide).mockRejectedValue(new Error());
  const run = vi.fn(act);
  await runWithContinuation(run, setup().turn);
  expect(run).toHaveBeenCalledTimes(1);
  expect(decide).toHaveBeenCalledTimes(kind === 'off' || kind === 'no-key' ? 0 : 1);
});

it.each(['native', 'host', 'text-only', 'lost'])('判定が不要なら呼ばない %s', async kind => {
  const run = vi.fn(async (t: Turn) => {
    t.onSession?.('same');
    t.delta('続けます。');
    if (kind === 'native') t.onTool?.('id', 'test', 'start');
    if (kind === 'host') await t.runTool('test', {});
    if (kind === 'lost') { await act(t); t.onSession?.(null); }
  });
  await runWithContinuation(run, setup().turn);
  expect(decide).not.toHaveBeenCalled();
  expect(run).toHaveBeenCalledTimes(1);
});

it.each(['prompt', 'changed', 'lost'])('再開できなければ新規の入力も発言もなく終える %s', async kind => {
  const { turn } = setup();
  const run = vi.fn(async (t: Turn) => {
    if (!t.resume) return act(t);
    if (kind === 'prompt') promptOf(t);
    else t.onSession?.(kind === 'changed' ? 'new' : null);
    t.delta('unexpected');
  });
  await runWithContinuation(run, turn);
  expect(run).toHaveBeenCalledTimes(2);
  expect(turn.onSession).toHaveBeenCalledTimes(1);
  expect(turn.delta).not.toHaveBeenCalledWith('unexpected');
});

it('判定中も停止を優先する', async () => {
  const { turn, controller } = setup();
  vi.mocked(decide).mockImplementation(async () => { controller.abort(); return answer(1); });
  const run = vi.fn(act);
  await expect(runWithContinuation(run, turn)).rejects.toThrow();
  expect(run).toHaveBeenCalledTimes(1);
});
