import { expect, test, vi, afterEach } from 'vitest';
import { borrow } from '../../../src/main/computer/borrow';
import type { Point } from '../../../src/main/computer/grounding';

vi.mock('node:timers/promises', () => ({
  setTimeout: (ms:number, _:unknown, opts:{signal:AbortSignal}) => new Promise<void>((resolve,reject) => {
    const timer = setTimeout(resolve,ms);
    opts.signal.addEventListener('abort',() => {clearTimeout(timer);reject();},{once:true});
  }),
}));

function start() {
  vi.useFakeTimers();
  const controller = new AbortController();
  let tick = 0, cursor = {x:1,y:2};
  const stop = () => controller.abort();
  const release = vi.fn();
  const ui = { stop, event: vi.fn(), escape: vi.fn(() => release) };
  const mouse = {
    cursor: () => cursor, inputTick: () => tick,
    move: vi.fn((p:Point) => { cursor=p; return ++tick; }),
    click: vi.fn(() => ++tick), check: vi.fn(() => true),
  };
  const task = borrow(mouse,{x:10,y:20},controller.signal,ui).then(() => 'ok', () => 'stopped');
  return { ui, mouse, release, task, input() { tick++; } };
}
afterEach(() => vi.useRealTimers());

test('3 秒間は借りず Esc も奪わない。自分の入力なら押して元に戻す', async () => {
  const {ui,mouse,task,release}=start();
  await vi.advanceTimersByTimeAsync(2999);
  expect(ui.escape).not.toHaveBeenCalled();
  expect(mouse.move).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(ui.escape).toHaveBeenCalledOnce();
  expect(mouse.move).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(80);
  expect(await task).toBe('ok');
  expect(mouse.click).toHaveBeenCalledOnce();
  expect(mouse.cursor()).toEqual({x:1,y:2});
  expect(release).toHaveBeenCalledOnce();
  expect(ui.event.mock.calls.map(([e])=>e.phase)).toEqual(['countdown','borrowing','returned']);
});

test('カウント中のキー入力で中止',async () => {
  const {input,ui,mouse,task}=start();
  input();
  await vi.advanceTimersByTimeAsync(15);
  expect(await task).toBe('stopped');
  expect(mouse.move).not.toHaveBeenCalled();
  expect(ui.event).toHaveBeenLastCalledWith({phase:'cancelled'});
});

test('人が動かしたら次のクリックも位置の復元も行わない',async () => {
  const {mouse,release,task}=start();
  await vi.advanceTimersByTimeAsync(3001);
  mouse.move({x:7,y:4});
  await vi.advanceTimersByTimeAsync(15);
  expect(await task).toBe('stopped');
  expect(mouse.click).not.toHaveBeenCalled();
  expect(mouse.cursor()).toEqual({x:7,y:4});
  expect(release).toHaveBeenCalledOnce();
});

test('星からの停止はポーリングを待たずに解放', async () => {
  const {ui,mouse,release,task}=start();
  await vi.advanceTimersByTimeAsync(3001);
  ui.stop();
  expect(release).toHaveBeenCalledOnce();
  expect(mouse.cursor()).toEqual({x:1,y:2});
  expect(await task).toBe('stopped');
  expect(mouse.click).not.toHaveBeenCalled();
});
