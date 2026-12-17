import { expect, test, vi } from 'vitest';
import { expandHome, launchMac, planMacLaunch, type MacLaunchApi } from '../../../src/main/computer/platform/darwin/launch';
import type { WindowTarget } from '../../../src/main/computer/platform/types';

const none = () => false;
const win = (hwnd: number, title = '無題', app = 'TextEdit'): WindowTarget => ({ hwnd, pid: hwnd + 10, title, app });

test('Mac では名前は open -a、パス・URL は open、コマンドはシェルに分ける。固定の一覧は使わない', () => {
  expect(planMacLaunch('TextEdit', none)).toEqual({ kind: 'open', args: ['-a', 'TextEdit'] });
  expect(planMacLaunch('計算機', none)).toEqual({ kind: 'open', args: ['-a', '計算機'] });
  expect(planMacLaunch('https://example.com', none)).toEqual({ kind: 'open', args: ['https://example.com'] });
  expect(planMacLaunch('~/Memo.txt', p => p.endsWith('Memo.txt'))).toEqual({ kind: 'open', args: [expandHome('~/Memo.txt')] });
  expect(planMacLaunch('/Applications/TextEdit.app', none)).toEqual({ kind: 'open', args: ['/Applications/TextEdit.app'] });
  expect(planMacLaunch('open -a TextEdit', none)).toEqual({ kind: 'command', command: 'open -a TextEdit' });
  expect(planMacLaunch('/usr/bin/say hello', none)).toEqual({ kind: 'command', command: '/usr/bin/say hello' });
  expect(planMacLaunch('say hello | cat', none)).toEqual({ kind: 'command', command: 'say hello | cat' });
});

test('Mac の computer_open は open -a で開き、新しい窓を確認して返す', async () => {
  const api = {
    open: vi.fn(async () => {}),
    run: vi.fn(async () => {}),
    windows: vi.fn<() => WindowTarget[]>().mockReturnValueOnce([win(1, '別の窓', 'Finder')]).mockReturnValue([win(1, '別の窓', 'Finder'), win(2, 'メモ', 'TextEdit')]),
    exists: none, waitMs: 500, pollMs: 5,
  } satisfies MacLaunchApi;
  const result = await launchMac('TextEdit', AbortSignal.timeout(2000), api);
  expect(result).toMatchObject({ hwnd: 2, title: 'メモ', app: 'TextEdit' });
  expect(api.open).toHaveBeenCalledExactlyOnceWith(['-a', 'TextEdit'], expect.any(AbortSignal));
  expect(api.run).not.toHaveBeenCalled();
});

test('Mac の computer_open はパスとコマンドもそのまま開ける', async () => {
  const api = {
    open: vi.fn(async () => {}),
    run: vi.fn(async () => {}),
    windows: vi.fn<() => WindowTarget[]>().mockReturnValueOnce([win(1)]).mockReturnValue([win(1), win(3, 'Memo', 'TextEdit')]),
    exists: (p: string) => p === '/tmp/Memo.txt', waitMs: 500, pollMs: 5,
  };
  expect(await launchMac('/tmp/Memo.txt', AbortSignal.timeout(2000), api)).toMatchObject({ hwnd: 3 });
  expect(api.open).toHaveBeenCalledWith(['/tmp/Memo.txt'], expect.any(AbortSignal));

  api.windows.mockReset().mockReturnValueOnce([win(1)]).mockReturnValue([win(1), win(4, '計算機', 'Calculator')]);
  expect(await launchMac('open -a Calculator', AbortSignal.timeout(2000), api)).toMatchObject({ hwnd: 4 });
  expect(api.run).toHaveBeenCalledExactlyOnceWith('open -a Calculator', expect.any(AbortSignal));
});

test('新しい窓が出なくても同じアプリの既存の窓を返し、手掛かりが無ければ未確認で終える', async () => {
  const api = {
    open: vi.fn(async () => {}), run: vi.fn(async () => {}),
    windows: vi.fn(() => [win(5, 'メモ', 'TextEdit')]), exists: none, waitMs: 1, pollMs: 1,
  };
  expect(await launchMac('TextEdit', AbortSignal.timeout(2000), api)).toMatchObject({ hwnd: 5 });
  const fail = {
    open: vi.fn(async () => {}), run: vi.fn(async () => {}),
    windows: vi.fn(() => [win(1, '別の窓', 'Finder')]), exists: none, waitMs: 1, pollMs: 1,
  };
  await expect(launchMac('どこにもないアプリ', AbortSignal.timeout(2000), fail)).rejects.toThrow('computer.openUnverified');
});
