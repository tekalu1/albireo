import { expect, it, vi } from 'vitest';
import { trackMainMode } from '../../../src/renderer/main/main-mode';

it('ホバーで表示して離れても本体の焦点を変えない', () => {
  const send = vi.fn();
  const sync = trackMainMode(send);
  sync(true, false, false);
  sync(false, false, false);
  expect(send).not.toHaveBeenCalled();
});

it('ホバー後のクリックやキーボード操作で入力に移り、本体の通知は送り返さない', () => {
  const send = vi.fn();
  const sync = trackMainMode(send);
  sync(true, false, false);
  sync(true, true, false);
  sync(true, true, true);
  sync(false, false, false);
  sync(false, false, true);
  expect(send.mock.calls).toEqual([['compose'], ['orb']]);
});

it('トレイから開いて画面側で畳むときは一度だけ本体へ知らせる', () => {
  const send = vi.fn();
  const sync = trackMainMode(send);
  sync(true, true, true);
  sync(true, false, false);
  sync(false, false, false);
  sync(false, false, false);
  expect(send.mock.calls).toEqual([['orb']]);
});
