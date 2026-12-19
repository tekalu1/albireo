import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { helperEnvironment } from '../../../src/main/computer/env';
import { windowsDesktop, win32 } from '../../../src/main/computer/platform/win32';

test.skipIf(process.platform !== 'win32' || !process.env.ALBIREO_SMOKE_DIR)(
  '専用のメモ窓を背面のまま UIA で記入・実行する', async () => {
    const api = win32();
    const fixture = spawn('powershell.exe', ['-NoProfile','-NonInteractive','-File', resolve('tests/unit/computer/fixture.ps1')],
      { windowsHide: true, env: helperEnvironment() });
    fixture.stderr.on('data', d => console.error(String(d)));
    const lines = createInterface({input: fixture.stdout})[Symbol.asyncIterator]();
    const signal = AbortSignal.timeout(14000);
    try {
      const hwnd = Number((await lines.next()).value);
      const win = { hwnd, pid: fixture.pid!, title: 'Albireo test memo' };
      expect(hwnd).toBeGreaterThan(0);
      expect(api.foreground()).not.toBe(hwnd);
      const cursor = api.cursor();
      win.title = 'Previous tab';
      await windowsDesktop.elements(win, signal);
      expect(win.title).toBe('Albireo test memo');
      const start = performance.now();
      const items = await windowsDesktop.elements(win, signal);
      const listed = performance.now();
      expect(api.foreground()).not.toBe(hwnd);
      expect(items.filter(i => i.role !== 'MenuItem').map(i => i.name)).toEqual(['Memo', 'Check', 'Subject']);
      expect(items.filter(i => i.role === 'MenuItem')).toEqual([
        expect.objectContaining({name:'Help', actionable:true, expanded:false}),
      ]);
      expect(items[0].fillable).toBe(true);
      expect(items[0].empty).toBe(true);
      expect(items[1].actionable).toBe(true);
      expect(await windowsDesktop.act(win, items[0], signal, 'テスト用のメモ')).toMatchObject({matched:true});
      const filled = performance.now();
      expect(api.foreground()).not.toBe(hwnd);
      expect(await windowsDesktop.act(win, items[2], signal, '題')).toMatchObject({matched:true});
      expect(api.foreground()).not.toBe(hwnd);
      const titled = performance.now();
      expect(await windowsDesktop.act(win, items[1], signal)).toMatchObject({delivered:true});
      console.info('UIA ms', { list: listed-start, fill: filled-listed, title:titled-filled, invoke: performance.now()-titled });
      expect((await lines.next()).value).toBe('result:題|テスト用のメモ');
      const after = await windowsDesktop.elements(win, signal);
      expect(after[0].empty).toBe(false);
      expect(JSON.stringify(after)).not.toContain('テスト用のメモ');
      expect(await windowsDesktop.act(win, after[0], signal, '次の行', 'newLine')).toMatchObject({matched:true,appended:true});
      expect(await windowsDesktop.act(win, after[0], signal, 'の続き', 'append')).toMatchObject({matched:true,appended:true});
      expect(await windowsDesktop.act(win, after[1], signal)).toMatchObject({delivered:true});
      expect((await lines.next()).value).toBe('result:題|テスト用のメモ');
      expect((await lines.next()).value).toBe('次の行の続き');
      expect(await windowsDesktop.act(win, after[0], signal, '置換', 'replace')).toMatchObject({matched:true,appended:false});
      expect(await windowsDesktop.act(win, after[1], signal)).toMatchObject({delivered:true});
      expect((await lines.next()).value).toBe('result:題|置換');
      expect(api.cursor()).toEqual(cursor);
      expect(api.foreground()).not.toBe(hwnd);
    } finally {
      windowsDesktop.close();
      fixture.kill();
    }
  }, 20000);
