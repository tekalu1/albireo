import type { Mouse } from '../../borrow';
import type { Point, Rect } from '../../grounding';
import type { WindowTarget } from '../types';
import { win32, validWindow } from './index';

function bounds(win: WindowTarget): Rect {
  const { left,top,right,bottom } = validWindow(win);
  return { x:left, y:top, w:right-left, h:bottom-top };
}

export async function readFrame(win: WindowTarget) {
  const rect = bounds(win);
  const { w, h } = rect;
  if (w < 1 || h < 1 || w*h > 32000000) throw new Error('computer.bounds');
  const { bgra } = await win32().captureRect(win.hwnd,w,h);
  return { rect, bgra };
}

export async function capture(win: WindowTarget) {
  const { nativeImage } = await import('electron');
  const { rect, bgra } = await readFrame(win);
  const { w, h } = rect;
  for (let i=3; i<bgra.length; i+=4) bgra[i]=255;
  const png = nativeImage.createFromBitmap(bgra,{width:w,height:h}).toPNG();
  return { rect, png };
}

// Pleiad desktop/computer/input.cjs: 仮想画面全体の絶対位置で送る。
export function absolute(pixel:number, origin:number, size:number) {
  if (pixel < origin || pixel >= origin+size) throw new Error('computer.bounds');
  return Math.floor((pixel-origin+0.5)*65536/size);
}

export function mouseFor(win: WindowTarget, rect: Rect, point: Point, allowed: () => boolean): Mouse {
  const api = win32();
  const send = (flags: number[],dx=0,dy=0) => {
    const time = api.now();
    const event = (dwFlags:number) => ({ type:0, mi:{ dx,dy,dwFlags,time,mouseData:0,dwExtraInfo:0 } });
    const { sent } = api.sendInput(flags.map(event));
    if (sent !== flags.length) {
      if (sent === 1 && flags.length === 2) api.sendInput([event(4)]);
      throw new Error('computer.input');
    }
    return time;
  };
  return {
    inputTick:api.inputTick, cursor:api.cursor,
    check() {
      if (!allowed() || api.holding()) return false;
      const r = bounds(win);
      return r.x === rect.x && r.y === rect.y && r.w === rect.w && r.h === rect.h &&
        api.rootOf(api.windowAt(point.x,point.y)) === win.hwnd;
    },
    // ドラッグ中は自分が左ボタンを押しているので、ボタンの保持では止めない。
    dragCheck() {
      if (!allowed()) return false;
      const r = bounds(win);
      return r.x === rect.x && r.y === rect.y && r.w === rect.w && r.h === rect.h &&
        api.rootOf(api.windowAt(point.x,point.y)) === win.hwnd;
    },
    move(p) {
      const { x,y,w,h } = api.virtualBounds();
      return send([0x8000 | 0x4000 | 1],absolute(p.x,x,w),absolute(p.y,y,h));
    },
    click: () => send([2,4]),
    down: () => send([2]),
    up: () => send([4]),
  };
}
