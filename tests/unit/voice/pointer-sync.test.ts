// 話している箇所の指差しの行き先と、読み上げで動かさない回の代わりの時計（src/main/pointer-sync.ts）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentStreamEvent } from '@shared/agent';

async function load(voice = false) {
  vi.resetModules();
  const sync = await import('../../../src/main/pointer-sync');
  const { stopAll } = await import('../../../src/main/stop-all');
  const screen = vi.fn(), content = vi.fn();
  sync.setScreenPointer(screen);
  sync.setContentPointer(content);
  sync.setVoiceDriver(() => voice);
  let fn: (e: AgentStreamEvent) => void = () => {};
  sync.registerPointerSync((f) => { fn = f; return () => {}; });
  return { sync, screen, content, emit: (e: AgentStreamEvent) => fn(e), stopAll };
}

describe('pointer-sync', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('直前に印を書いた所を指し、対象が書いてあればそちら。切り替えたら前の所を外す', async () => {
    const { sync, screen, content } = await load();
    sync.noteContentAnnotated('c2');
    sync.applyPoint({ index: 1 });
    expect(content.mock.calls).toEqual([['c2', 1]]);
    sync.applyPoint({ index: 2, target: 'screen' });
    expect(content.mock.calls.at(-1)).toEqual(['c2', null]);
    expect(screen.mock.calls).toEqual([[2]]);
    sync.applyPoint({ index: null });
    expect(screen.mock.calls.at(-1)).toEqual([null]);
  });

  it('読み上げで動かさない回は差分ごとにすぐ指し、返事の終わりから少し待って外す。次の回の始まりで待ちを取り消す', async () => {
    const { sync, screen, emit } = await load(false);
    sync.noteScreenAnnotated();
    emit({ type: 'start', agentId: 'a', turnId: '1' });
    emit({ type: 'delta', turnId: '1', text: 'a', point: { index: 1 } });
    emit({ type: 'delta', turnId: '1', text: 'b', point: { index: 2 } });
    expect(screen.mock.calls).toEqual([[1], [2]]);
    emit({ type: 'end', turnId: '1', text: '' });
    vi.advanceTimersByTime(sync.POINT_HOLD_MS - 1);
    expect(screen.mock.calls.at(-1)).toEqual([2]);
    vi.advanceTimersByTime(1);
    expect(screen.mock.calls.at(-1)).toEqual([null]);
    // 待ちの間に次の回が始まれば外さない
    emit({ type: 'start', agentId: 'a', turnId: '2' });
    emit({ type: 'delta', turnId: '2', text: 'c', point: { index: 3 } });
    emit({ type: 'end', turnId: '2', text: '' });
    emit({ type: 'start', agentId: 'a', turnId: '3' });
    vi.advanceTimersByTime(sync.POINT_HOLD_MS * 2);
    expect(screen.mock.calls.at(-1)).toEqual([3]);
  });

  it('読み上げが鳴る回は流れでは動かさない（reply.ts の時計に任せる）。止めるボタンで外す', async () => {
    const { sync, screen, emit, stopAll } = await load(true);
    sync.noteScreenAnnotated();
    emit({ type: 'delta', turnId: '1', text: 'a', point: { index: 1 } });
    expect(screen).not.toHaveBeenCalled();
    sync.applyPoint({ index: 1 });
    stopAll('button');
    expect(screen.mock.calls).toEqual([[1], [null]]);
  });
});
