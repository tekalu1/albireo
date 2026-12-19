import { describe, expect, it } from 'vitest';
import { createInput } from '../../../src/pleiad/desktop/computer/input.cjs';
import { createMacInput } from '../../../src/main/computer/platform/darwin/mac-input.cjs';

const from = { x: 0, y: 0 }, corner = { x: 16, y: 0 }, to = { x: 16, y: 8 };
const drag = { type: 'drag', from, via: [corner], to };

function fixture(platform: string, interrupt?: string) {
  const controller = new AbortController();
  const events: string[] = [];
  let position = from;
  const cursor = () => position;
  const record = (event: string, x: number, y: number) => {
    if (event === 'move') position = { x, y };
    events.push(event === 'move' ? x + ',' + y : event);
  };
  const sleep = async () => {
    if (events.at(-1) !== '8,0') return;
    if (interrupt === 'abort') controller.abort();
    if (interrupt === 'human') position = { x: 8, y: 20 };
  };
  const helper = { async call(op: string, { event, x, y }: any) {
    record(op === 'releaseAll' ? 'up' : event, x, y);
  } };
  // 仮想画面の幅・高さを SendInput の座標範囲に合わせる。
  const virtualBounds = () => ({ x: 0, y: 0, width: 65536, height: 65536 });
  const win32 = { cursor, sendInput([{ mi }]: any) {
    record(mi.dwFlags === 2 ? 'down' : mi.dwFlags === 4 ? 'up' : 'move', mi.dx, mi.dy);
    return { sent: 1 };
  } };
  const input = platform === 'mac' ? createMacInput({ helper, cursor, sleep }) : createInput({ win32, virtualBounds, sleep });
  return { events, input, signal: controller.signal };
}

describe.each(['mac', 'win'])('%s drag', platform => {
  it('補間して角を通り、一度だけ押して離す', async () => {
    const { input, events, signal } = fixture(platform);
    await input.perform(drag, signal);
    expect(events).toEqual(['0,0', 'down', '8,0', '16,0', '16,8', 'up']);
  });
  it.each(['abort', 'human'])('%s で中断したら次の点に進まず離す', async reason => {
    const { input, events, signal } = fixture(platform, reason);
    await expect(input.perform(drag, signal)).rejects.toMatchObject({ code: 'stopped' });
    expect(events).toEqual(['0,0', 'down', '8,0', 'up']);
    expect(input.pressed().buttons).toEqual([]);
  });
  it('経由点のない短い直線は従来どおり5分割する', async () => {
    const { input, events, signal } = fixture(platform);
    await input.perform({ type: 'drag', from, to: { x: 10, y: 0 } }, signal);
    expect(events).toEqual(['0,0', 'down', '2,0', '4,0', '6,0', '8,0', '10,0', 'up']);
  });
});
