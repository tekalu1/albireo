import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { LocalServer } from '../../../src/main/fast/server';

const kill = vi.hoisted(() => vi.fn());
vi.mock('../../../src/main/fast/runtime', () => ({ executable: async () => 'fixture' }));
vi.mock('node:child_process', async original => ({
  ...await original<typeof import('node:child_process')>(),
  spawn: () => {
    const child = new EventEmitter();
    return Object.assign(child, { kill: kill.mockImplementation(() => child.emit('close')) });
  },
}));

it.each([1, 2])('慣らしの %i 問目で失敗したら子を止め、利用可能にしない', async n => {
  const request = vi.fn().mockResolvedValueOnce(new Response('ok'));
  if (n === 2) request.mockResolvedValueOnce(Response.json({ answers: { ready: { noul: 1 } } }));
  request.mockResolvedValue(Response.json({ answers: {} }));
  vi.stubGlobal('fetch', request);
  const server = new LocalServer({ dir: '', model: '', projector: '', device: '' });
  try {
    expect(await server.start()).toBe(false);
    expect(request).toHaveBeenCalledTimes(n + 1);
    expect(kill).toHaveBeenCalledOnce();
  } finally {
    await server.stop();
    kill.mockClear();
    vi.unstubAllGlobals();
  }
});

it('起動に失敗したらすぐには再試行せず、判定のたびに子を起こし直さない', async () => {
  const request = vi.fn().mockResolvedValueOnce(new Response('ok')).mockResolvedValue(Response.json({ answers: {} }));
  vi.stubGlobal('fetch', request);
  const server = new LocalServer({ dir: '', model: '', projector: '', device: '' });
  try {
    expect(await server.start()).toBe(false);
    const calls = request.mock.calls.length;
    expect(await server.start()).toBe(false);
    expect(request).toHaveBeenCalledTimes(calls);
    expect(kill).toHaveBeenCalledOnce();
  } finally {
    await server.stop();
    kill.mockClear();
    vi.unstubAllGlobals();
  }
});
