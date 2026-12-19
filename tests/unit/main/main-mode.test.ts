import { expect, it, vi } from 'vitest';
import { trackMainMode } from '../../../src/renderer/main/main-mode';

it('ホバーで表示して離れても本体の焦点を変えない', () => {
  const send = vi.fn();
  const sync = trackMainMode(send);
  sync(true, 'hover');
  sync(false, 'hover');
  expect(send).not.toHaveBeenCalled();
});

it('ホバー後に入力欄を直接押すと本体が入力モードになる', () => {
  const send = vi.fn();
  const sync = trackMainMode(send);
  sync(true, 'hover');
  expect(send).not.toHaveBeenCalled();
  sync(true, 'composer');
  expect(send.mock.calls).toEqual([['compose']]);
});

it('Tabでは星に焦点を残し、星を押すと入力欄に移す', () => {
  const send = vi.fn();
  const sync = trackMainMode(send);
  expect(sync(true, 'tab')).toBe(false);
  expect(send.mock.calls).toEqual([['compose']]);
  expect(sync(true, 'star')).toBe(true);
  sync(false, 'hover');
  sync(false, 'main');
  expect(send.mock.calls).toEqual([['compose'], ['orb']]);
});

it('トレイから開いて画面側で畳むときは一度だけ本体へ知らせる', () => {
  const send = vi.fn();
  const sync = trackMainMode(send);
  expect(sync(true, 'main')).toBe(true);
  sync(true, 'hover');
  sync(false, 'hover');
  sync(false, 'hover');
  expect(send.mock.calls).toEqual([['orb']]);
});
