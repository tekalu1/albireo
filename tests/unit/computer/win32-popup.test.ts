// computer_elements がダイアログ・ポップアップ（窓が所有する別の窓）の要素にも届き、そこへ記入・実行できる。
// 実際の窓を出すため、win32.test.ts と同じく ALBIREO_SMOKE_DIR があるときだけ走らせる（前面を奪わない窓。入力は送らない）。
//  - WinForms のダイアログ: UIA では持ち主の窓の木の中に出る（記入・押すは、ダイアログ自身を根として確かめる）
//  - WPF の窓: 持ち主とは別の UIA の根（WinUI のポップアップと同じ形。持ち主の木の外にあるので、所有している窓を探して足す）
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { helperEnvironment } from '../../../src/main/computer/env';
import { windowsDesktop, win32 } from '../../../src/main/computer/platform/win32';

test.skipIf(process.platform !== 'win32' || !process.env.ALBIREO_SMOKE_DIR)(
  '窓が所有するポップアップの要素にも届き、そこへ記入・実行できる', async () => {
    const api = win32();
    const fixture = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-File', resolve('tests/unit/computer/popup-fixture.ps1')],
      { windowsHide: true, env: helperEnvironment() });
    fixture.stderr.on('data', d => console.error(String(d)));
    const lines = createInterface({ input: fixture.stdout })[Symbol.asyncIterator]();
    const signal = AbortSignal.timeout(14000);
    try {
      const hwnd = Number((await lines.next()).value);
      const win = { hwnd, pid: fixture.pid!, title: 'Albireo popup main' };
      expect(hwnd).toBeGreaterThan(0);
      const items = await windowsDesktop.elements(win, signal);
      expect(api.foreground()).not.toBe(hwnd);
      expect(items.map(i => i.name).sort()).toEqual(['MainButton', 'PopupField', 'PopupOK', 'WpfField', 'WpfOK']);
      const named = (name: string) => items.find(i => i.name === name)!;
      expect(named('PopupField').fillable).toBe(true);
      expect(named('WpfField').fillable).toBe(true);
      expect(await windowsDesktop.act(win, named('PopupField'), signal, 'ダイアログへ')).toMatchObject({ matched: true });
      expect(await windowsDesktop.act(win, named('PopupOK'), signal)).toMatchObject({ delivered: true });
      expect((await lines.next()).value).toBe('result:ダイアログへ');
      expect(await windowsDesktop.act(win, named('WpfField'), signal, 'WPFへ')).toMatchObject({ matched: true });
      await windowsDesktop.act(win, named('WpfOK'), signal);
      expect((await lines.next()).value).toBe('wpf:WPFへ');
    } finally {
      windowsDesktop.close();
      fixture.kill();
    }
  }, 20000);
