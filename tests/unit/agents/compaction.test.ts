// 会話を離れた後の自動の圧縮（compaction.ts。Pleiad の放置の圧縮の予約と compaction-scheduler.mjs）
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT, type AgentProfile } from '@shared/agent';
import { COMPACTION_MIN_TOKENS, IDLE_COMPACTION_AGENT_MS, IDLE_COMPACTION_CLAUDE_MS } from '@shared/execution-limits';

const dir = vi.hoisted(() => ({ path: '' }));
const mocks = vi.hoisted(() => ({ runClaude: vi.fn(), compactPleiad: vi.fn(), exists: vi.fn(() => true) }));
vi.mock('electron', () => ({ app: { getPath: () => dir.path } }));
vi.mock('../../../src/main/agents/connections', () => ({ connect: async (agent: AgentProfile) => ({ profile: agent, key: 'k' }) }));
vi.mock('../../../src/main/agents/claude', () => ({ runClaude: mocks.runClaude, transcriptExists: mocks.exists }));
vi.mock('../../../src/main/agents/pleiad', () => ({ compactPleiad: mocks.compactPleiad }));
dir.path = mkdtempSync(join(tmpdir(), 'albireo-compaction-'));
vi.useFakeTimers();
const { beforeTurn, scheduleCompaction, setCompactionBusy } = await import('../../../src/main/agents/compaction');
const { readNative, saveNative } = await import('../../../src/main/agents/native');

const claude = { ...DEFAULT_AGENT, id: 'c', kind: 'claude-code' as const, label: 'Claude Code', model: '' };
const agent = { ...DEFAULT_AGENT, id: 'p' };
const big = COMPACTION_MIN_TOKENS;

afterAll(() => { vi.useRealTimers(); rmSync(dir.path, { recursive: true }); });
beforeEach(() => {
  mocks.runClaude.mockReset().mockResolvedValue(undefined);
  mocks.compactPleiad.mockReset().mockResolvedValue(true);
  mocks.exists.mockReturnValue(true);
  setCompactionBusy(() => false);
});

it('Claude Code の大きな会話は、離れて 50 分たったら続けた会話に /compact を送り、大きさを忘れる', async () => {
  saveNative({ agent: 'c', id: 'n1', through: 'm1', tokens: big });
  scheduleCompaction(await beforeTurn(), claude, 'sys');
  await vi.advanceTimersByTimeAsync(IDLE_COMPACTION_CLAUDE_MS - 1);
  expect(mocks.runClaude).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(mocks.runClaude).toHaveBeenCalledOnce();
  expect(mocks.runClaude.mock.calls[0][0]).toMatchObject({
    system: 'sys', compact: true, tools: [], resume: { id: 'n1', prompt: '/compact', images: [] },
  });
  expect(readNative()).toEqual({ agent: 'c', id: 'n1', through: 'm1' });
});

it('Pleiad Agent の大きな会話は、離れて 25 分たったら Pleiad Agent の圧縮で詰め直す', async () => {
  saveNative({ agent: 'p', id: 'n2', through: 'm1', tokens: big + 1 });
  scheduleCompaction(await beforeTurn(), agent, 'sys');
  await vi.advanceTimersByTimeAsync(IDLE_COMPACTION_AGENT_MS);
  expect(mocks.compactPleiad).toHaveBeenCalledOnce();
  expect(mocks.compactPleiad.mock.calls[0][1]).toBe('n2');
});

it('小さい会話・圧縮しない接続先・別の接続先の会話は予約しない', async () => {
  saveNative({ agent: 'c', id: 'n3', through: 'm1', tokens: big - 1 });
  scheduleCompaction(await beforeTurn(), claude, 'sys');
  saveNative({ agent: 'x', id: 'n4', through: 'm1', tokens: big });
  scheduleCompaction(await beforeTurn(), { ...claude, id: 'x', kind: 'codex' }, 'sys');
  scheduleCompaction(await beforeTurn(), claude, 'sys');
  await vi.advanceTimersByTimeAsync(IDLE_COMPACTION_CLAUDE_MS);
  expect(mocks.runClaude).not.toHaveBeenCalled();
});

it('新しい回が始まったら予約を取り消し、回の間に別の回が始まったら予約しない。回が走っていれば圧縮しない', async () => {
  saveNative({ agent: 'c', id: 'n5', through: 'm1', tokens: big });
  scheduleCompaction(await beforeTurn(), claude, 'sys');
  const revision = await beforeTurn();
  await vi.advanceTimersByTimeAsync(IDLE_COMPACTION_CLAUDE_MS);
  expect(mocks.runClaude).not.toHaveBeenCalled();
  await beforeTurn();
  scheduleCompaction(revision, claude, 'sys');
  await vi.advanceTimersByTimeAsync(IDLE_COMPACTION_CLAUDE_MS);
  expect(mocks.runClaude).not.toHaveBeenCalled();
  setCompactionBusy(() => true);
  scheduleCompaction(await beforeTurn(), claude, 'sys');
  await vi.advanceTimersByTimeAsync(IDLE_COMPACTION_CLAUDE_MS);
  expect(mocks.runClaude).not.toHaveBeenCalled();
});

it('走っている圧縮は、次の回の始めに終わるまで待つ', async () => {
  let done!: () => void;
  mocks.runClaude.mockReturnValue(new Promise<void>(resolve => { done = resolve; }));
  saveNative({ agent: 'c', id: 'n6', through: 'm1', tokens: big });
  scheduleCompaction(await beforeTurn(), claude, 'sys');
  await vi.advanceTimersByTimeAsync(IDLE_COMPACTION_CLAUDE_MS);
  expect(mocks.runClaude).toHaveBeenCalledOnce();
  let started = false;
  const next = beforeTurn().then(() => { started = true; });
  await vi.advanceTimersByTimeAsync(0);
  expect(started).toBe(false);
  done();
  await next;
  expect(started).toBe(true);
});

it('Claude Code の会話の記録が無ければ、新しい会話に /compact を送らない', async () => {
  mocks.exists.mockReturnValue(false);
  saveNative({ agent: 'c', id: 'n7', through: 'm1', tokens: big });
  scheduleCompaction(await beforeTurn(), claude, 'sys');
  await vi.advanceTimersByTimeAsync(IDLE_COMPACTION_CLAUDE_MS);
  expect(mocks.runClaude).not.toHaveBeenCalled();
});
