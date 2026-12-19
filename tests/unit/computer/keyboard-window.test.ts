import { expect, it } from 'vitest';
import { FAKE_APPS } from '../../../src/pleiad/core/computer-use/driver.mjs';
import { BYPASS_MODE, createHarness } from '../../../src/pleiad/tests/lib/computer-harness.mjs';

const prefs = { computerUse: { allowAllApps: true } };
const targetWindow = (h: Awaited<ReturnType<typeof createHarness>>, options: {
  activate?: boolean;
  focused?: boolean;
  foreground?: unknown;
  receiverWindow?: { hwnd: number; pid: number; title: string; app?: string } | null;
} = {}) => {
  let prepares = 0;
  const base = FAKE_APPS.notepad as unknown as { pid: number };
  const notepad = { ...base, window: { id: 42, title: 'packing-list.txt' } };
  let receiver = options.receiverWindow === undefined
    ? { hwnd: 42, pid: base.pid, title: 'packing-list.txt', app: 'notepad.exe' }
    : options.receiverWindow;
  const target = {
    hwnd: 42, pid: base.pid, title: 'packing-list.txt', app: 'notepad.exe',
    prepare: async () => {
      prepares++;
      if (options.activate !== false) h.driver.setForeground(options.foreground ?? notepad);
      return options.activate !== false;
    },
    receiver: async () => options.focused === false ? null : receiver,
  };
  return {
    target,
    prepares: () => prepares,
    setReceiver(next: { hwnd: number; pid: number; title: string; app?: string } | null) { receiver = next; },
  };
};

it('要素で操作した窓を前面化してからキーを送り、結果に送り先の窓と未確認の旨を載せる', async () => {
  const h = await createHarness({ prefs });
  try {
    const client = h.connect({ sessionId: 'keyboard-target-ok', mode: BYPASS_MODE });
    h.driver.setForeground(FAKE_APPS.calc);
    const w = targetWindow(h);
    client.binding.setKeyboardWindowTarget(w.target);
    const result = await client.call('key', { text: 'ctrl+s', title: '保存する' });
    expect(result.isError).not.toBe(true);
    expect(w.prepares()).toBe(1);
    expect(h.inputs()).toMatchObject([{ type: 'key' }]);
    expect((h.driver.calls as { op: string; args: { expect?: unknown } }[]).find(c => c.op === 'input')?.args.expect).toMatchObject({ hwnd: 42, pid: (FAKE_APPS.notepad as unknown as { pid: number }).pid });
    expect(client.text(result)).toContain('packing-list.txt');
    expect(client.text(result)).toContain('アプリ内での結果は未確認です');
  } finally { await h.close(); }
});

it('対象の窓が出したダイアログが前面なら、type と key をそのダイアログへ送って結果に載せる', async () => {
  const h = await createHarness({ prefs });
  try {
    const client = h.connect({ sessionId: 'keyboard-target-dialog', mode: BYPASS_MODE });
    h.driver.setForeground(FAKE_APPS.calc);
    const base = FAKE_APPS.notepad as unknown as { pid: number };
    const w = targetWindow(h);
    client.binding.setKeyboardWindowTarget(w.target);

    const first = await client.call('type', { text: '本文', title: '本文を書く' });
    expect(first.isError).not.toBe(true);

    const dialogApp = { ...FAKE_APPS.notepad, window: { id: 43, title: '名前を付けて保存' } };
    h.driver.setForeground(dialogApp);
    w.setReceiver({ hwnd: 43, pid: base.pid, title: '名前を付けて保存', app: 'notepad.exe' });
    w.target.prepare = async () => true;
    const typed = await client.call('type', { text: 'memo.txt', title: 'ファイル名を入れる' });
    const pressed = await client.call('key', { text: 'enter', title: '保存を確定する' });
    expect(typed.isError).not.toBe(true);
    expect(pressed.isError).not.toBe(true);

    const expects = (h.driver.calls as { op: string; args: { expect?: { hwnd?: number } } }[])
      .filter(c => c.op === 'input').map(c => c.args.expect?.hwnd);
    expect(expects).toEqual([42, 43, 43]);
    expect(h.inputs()).toMatchObject([{ type: 'text' }, { type: 'text' }, { type: 'key' }]);
    expect(client.text(pressed)).toContain('名前を付けて保存');
  } finally { await h.close(); }
});

it('対象の窓のダイアログではなく別のアプリが前面ならキーを送らない', async () => {
  const h = await createHarness({ prefs });
  try {
    const client = h.connect({ sessionId: 'keyboard-target-other-app', mode: BYPASS_MODE });
    const w = targetWindow(h, { focused: false, foreground: FAKE_APPS.calc });
    client.binding.setKeyboardWindowTarget(w.target);
    const result = await client.call('key', { text: 'enter', title: '確定する' });
    expect(result.isError).toBe(true);
    expect(client.read(result)?.computer?.reason).toBe('window_not_foreground');
    expect(h.inputs()).toHaveLength(0);
  } finally { await h.close(); }
});

it('要素で操作した窓の指定は、前に残っていたアプリ単位の送り先より優先する', async () => {
  const h = await createHarness({ prefs });
  try {
    const client = h.connect({ sessionId: 'keyboard-target-priority', mode: BYPASS_MODE });
    (client.binding as { keyboardTarget?: unknown }).keyboardTarget = FAKE_APPS.calc;
    h.driver.setForeground(FAKE_APPS.calc);
    const w = targetWindow(h);
    client.binding.setKeyboardWindowTarget(w.target);
    const result = await client.call('key', { text: 'ctrl+s', title: '保存する' });
    expect(result.isError).not.toBe(true);
    expect(w.prepares()).toBe(1);
    expect(h.inputs()).toMatchObject([{ type: 'key' }]);
  } finally { await h.close(); }
});

it('要素で操作した窓を前面化できなければキーを送らず、窓をクリックして送り直す失敗を返す', async () => {
  const h = await createHarness({ prefs });
  try {
    const client = h.connect({ sessionId: 'keyboard-target-fail', mode: BYPASS_MODE });
    h.driver.setForeground(FAKE_APPS.calc);
    const w = targetWindow(h, { activate: false });
    client.binding.setKeyboardWindowTarget(w.target);
    const result = await client.call('key', { text: 'ctrl+s', title: '保存する' });
    expect(result.isError).toBe(true);
    expect(client.read(result)?.computer?.reason).toBe('window_not_foreground');
    expect(client.text(result)).toContain('その窓をクリックして前面にしてから送り直してください');
    expect(w.prepares()).toBe(1);
    expect(h.inputs()).toHaveLength(0);
  } finally { await h.close(); }
});

it('同じアプリでも指定した窓が前面でなければキーを送らない', async () => {
  const h = await createHarness({ prefs });
  try {
    const client = h.connect({ sessionId: 'keyboard-target-window', mode: BYPASS_MODE });
    const w = targetWindow(h, { focused: false });
    client.binding.setKeyboardWindowTarget(w.target);
    const result = await client.call('key', { text: 'ctrl+s', title: '保存する' });
    expect(result.isError).toBe(true);
    expect(client.read(result)?.computer?.reason).toBe('window_not_foreground');
    expect(h.inputs()).toHaveLength(0);
  } finally { await h.close(); }
});

it('AI が別の窓をクリックしたら要素で操作した窓への送り先指定を外す', async () => {
  const h = await createHarness({ prefs });
  try {
    const client = h.connect({ sessionId: 'keyboard-target-click', mode: BYPASS_MODE });
    await client.call('screenshot', { title: '画面を見る' });
    const w = targetWindow(h);
    client.binding.setKeyboardWindowTarget(w.target);
    expect(await client.call('left_click', { coordinate: [100, 100], title: '別の場所を押す' })).not.toMatchObject({ isError: true });
    h.driver.setForeground(FAKE_APPS.calc);
    const result = await client.call('key', { text: 'ctrl+s', title: '保存する' });
    expect(result.isError).toBe(true);
    expect(client.read(result)?.computer?.reason).toBe('foreground_changed');
    expect(w.prepares()).toBe(0);
    expect(h.inputs().filter(a => a.type === 'key')).toHaveLength(0);
  } finally { await h.close(); }
});

it('computer_batch で先に別の窓をクリックしたら、後のキーは要素で操作した窓へ戻さない', async () => {
  const h = await createHarness({ prefs });
  try {
    const client = h.connect({ sessionId: 'keyboard-target-batch', mode: BYPASS_MODE });
    await client.call('screenshot', { title: '画面を見る' });
    const w = targetWindow(h);
    client.binding.setKeyboardWindowTarget(w.target);
    h.driver.setForeground(FAKE_APPS.calc);
    const result = await client.call('computer_batch', { title: '押して保存する', actions: [
      { action: 'left_click', coordinate: [100, 100], title: '別の場所を押す' },
      { action: 'key', text: 'ctrl+s', title: '保存する' },
    ] });
    expect(result.isError).toBe(true);
    expect(client.text(result)).toContain('foreground_changed');
    expect(w.prepares()).toBe(0);
    expect(h.inputs().filter(a => a.type === 'key')).toHaveLength(0);
  } finally { await h.close(); }
});
