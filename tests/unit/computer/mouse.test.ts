import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import koffi from 'koffi';
import { helperEnvironment } from '../../../src/main/computer/env';
import { windowsDesktop, win32 } from '../../../src/main/computer/platform/win32';
import { mouseFor } from '../../../src/main/computer/platform/win32/mouse';
import { borrow } from '../../../src/main/computer/borrow';
import { pixels } from '../../../src/main/computer/grounding';

test.skipIf(process.platform !== 'win32' || !process.env.ALBIREO_SMOKE_DIR || process.env.ALBIREO_TEST_MOUSE !== '1')(
  '実入力は専用の非アクティブ窓の中だけ。自前で描いた青い四角を押して返す',async () => {
    const api = win32();
    // node.exe と Electron で同じ物理座標を使う。終わったらこのスレッドの設定を元に戻す。
    const dpi=koffi.load('user32.dll').func('intptr_t __stdcall SetThreadDpiAwarenessContext(intptr_t context)');
    const before=dpi(-4);
    const fixture = spawn('powershell.exe',['-NoProfile','-NonInteractive','-File',resolve('tests/unit/computer/canvas.ps1')],
      {windowsHide:true,env:helperEnvironment()});
    const lines = createInterface({input:fixture.stdout})[Symbol.asyncIterator]();
    const ctrl = new AbortController();
    try {
      const hwnd = Number((await lines.next()).value);
      expect(hwnd).toBeGreaterThan(0);
      const win = { hwnd,pid:fixture.pid!,title:'Albireo test canvas' };
      const r=api.windowInfo(hwnd).rect!;
      const rect={x:r.left,y:r.top,w:r.right-r.left,h:r.bottom-r.top};
      expect(await windowsDesktop.elements(win,ctrl.signal)).toEqual([]);
      expect(api.foreground()).not.toBe(hwnd);
      const original=api.cursor();
      const point=pixels(rect,{x:750,y:500});
      const own = (p:typeof point) => api.rootOf(api.windowAt(p.x,p.y))===hwnd;
      expect(own(original) && own(point)).toBe(true);
      const mouse=mouseFor(win,rect,point,()=>own(original));
      expect(rect.w).toBe(320);
      expect((api.now()-api.inputTick())>>>0).toBeGreaterThan(1000);
      const phases:string[]=[];
      const start=performance.now();
      await borrow(mouse,point,ctrl.signal,{
        event(e) { phases.push(e.phase); },
        escape:()=>()=>{},stop:()=>ctrl.abort(),
      });
      expect(performance.now()-start).toBeGreaterThanOrEqual(3000);
      expect(phases).toEqual(['countdown','borrowing','returned']);
      expect(api.cursor()).toEqual(original);
      expect((await lines.next()).value).toBe('blue');
      expect(api.foreground()).not.toBe(hwnd);

      // 別の入力元が専用窓内でポインターを動かしたら、AI は押さずに手を放す。
      let clicked=false;
      let intervened=false;
      const other = mouseFor(win,rect,point,()=>own(original));
      await expect(borrow({
        ...mouse,
        move(p) {
          const tick=mouse.move(p);
          if (p===point) setTimeout(() => {
            const now=api.cursor();
            if (ctrl.signal.aborted || !own(original) || !own(point) || now.x!==point.x ||
              now.y!==point.y || api.inputTick()!==tick) return;
            other.move(original);
            intervened=true;
          },25);
          return tick;
        },
        click() { clicked=true; throw new Error(); },
      },point,ctrl.signal,{ event:e=>phases.push(e.phase),escape:()=>()=>{},stop:()=>ctrl.abort() })).rejects.toThrow();
      expect(intervened).toBe(true);
      expect(clicked).toBe(false);
      expect(phases.at(-1)).toBe('returned');
      expect(api.cursor()).toEqual(original);
    } finally {
      ctrl.abort();
      windowsDesktop.close();
      fixture.kill();
      dpi(before);
    }
  },21000);
