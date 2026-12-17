// macOS の画面写し（wait_until の静止の比較と、grounding の原寸画像）と、borrow の Mouse。
// 撮影はヘルパーの capture（画面収録の許可が要る）、マウスは koffi で CoreGraphics を直接呼ぶ（Mouse は同期 API）。
import type { Mouse } from '../../borrow';
import type { Point, Rect } from '../../grounding';
import type { WindowTarget } from '../types';
import { macBackend, macError, type MacBackend } from './index';
import { fitScale } from './capture.cjs';
import { createMacCg } from './cg.cjs';
import koffi from 'koffi';

export interface DisplayLike {
  id: number;
  bounds: { x: number; y: number; width: number; height: number };
  scaleFactor?: number;
}

export interface MacCg {
  now(): number;
  cursor(): Point;
  inputTick(): number | null;
  probe(x: number, y: number, targetId: number): {
    target: { id: number; pid: number; bounds: Rect } | null;
    at: { id: number; pid: number; bounds: Rect } | null;
  };
  postMove(x: number, y: number): void;
  postClick(): void;
  postDown?(): void;
  postUp?(): void;
  postDrag?(x: number, y: number): void;
}

let cgCache: MacCg | undefined;
export function loadCg(): MacCg {
  if (!cgCache) cgCache = createMacCg(koffi) as MacCg;
  return cgCache;
}

function intersect(a: Rect, b: { x: number; y: number; width: number; height: number }): Rect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.width), bottom = Math.min(a.y + a.h, b.y + b.height);
  return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
}

function pickDisplay(displays: DisplayLike[], rect: Rect): DisplayLike | null {
  let best: DisplayLike | null = null, bestArea = 0;
  for (const d of displays) {
    const hit = intersect(rect, d.bounds);
    const area = hit ? hit.w * hit.h : 0;
    if (area > bestArea) { bestArea = area; best = d; }
  }
  return best;
}

const FRAME_EDGE = 320; // settle.mjs の SETTLE.frameEdge と同じ。静止の比較はこの長辺で足りる
const MAX_PIXELS = 1_200_000;
const MAX_EDGE = 1568;
const QUALITY = 75;

export interface MacMouseTools {
  readFrame(win: WindowTarget): Promise<{ rect: Rect; gray: Uint8Array; width: number; height: number }>;
  capture(win: WindowTarget): Promise<{ rect: Rect; png: Buffer }>;
  mouseFor(win: WindowTarget, rect: Rect, point: Point, allowed: () => boolean): Mouse;
}

export function createMacMouseTools({ backend, displays, cg = loadCg }: {
  backend: MacBackend;
  displays: () => DisplayLike[];
  cg?: () => MacCg;
}): MacMouseTools {
  async function windowRect(win: WindowTarget): Promise<Rect> {
    let data: Record<string, unknown>;
    try { data = await backend.helper.call('windowRect', { id: win.hwnd, pid: win.pid }); }
    catch (error) { throw macError(error, backend.helper); }
    const rect = {
      x: Math.round(Number(data.x)), y: Math.round(Number(data.y)),
      w: Math.round(Number(data.width)), h: Math.round(Number(data.height)),
    };
    if (!(rect.w >= 1 && rect.h >= 1) || rect.w * rect.h > 32_000_000) throw new Error('computer.bounds');
    return rect;
  }

  async function captureOnDisplay(win: WindowTarget, gray: boolean) {
    const rect = await windowRect(win);
    const display = pickDisplay(displays(), rect);
    if (!display) throw new Error('computer.bounds');
    const wanted = intersect(rect, display.bounds);
    if (!wanted) throw new Error('computer.bounds');
    let width: number, height: number;
    if (gray) {
      const scale = Math.min(1, FRAME_EDGE / Math.max(wanted.w, wanted.h));
      width = Math.max(1, Math.floor(wanted.w * scale));
      height = Math.max(1, Math.floor(wanted.h * scale));
    } else {
      const scaleFactor = display.scaleFactor || 1;
      const pixelW = wanted.w * scaleFactor, pixelH = wanted.h * scaleFactor;
      const factor = fitScale(pixelW, pixelH, { maxPixels: MAX_PIXELS, maxEdge: MAX_EDGE });
      width = Math.max(1, Math.floor(pixelW * factor));
      height = Math.max(1, Math.floor(pixelH * factor));
    }
    let data: Record<string, unknown>;
    try {
      data = await backend.helper.call('capture', {
        display: Number(display.id), rect: { x: wanted.x, y: wanted.y, width: wanted.w, height: wanted.h },
        width, height, quality: QUALITY, gray, excludePid: backend.selfPid,
      });
    } catch (error) { throw macError(error, backend.helper); }
    return { rect, data, width, height };
  }

  return {
    async readFrame(win) {
      const { rect, data, width, height } = await captureOnDisplay(win, true);
      const gray = new Uint8Array(Buffer.from(String(data.gray ?? ''), 'base64'));
      return { rect, gray, width: Number(data.width ?? width), height: Number(data.height ?? height) };
    },
    async capture(win) {
      const { rect, data } = await captureOnDisplay(win, false);
      const { nativeImage } = await import('electron');
      const jpeg = Buffer.from(String(data.jpeg ?? ''), 'base64');
      const png = nativeImage.createFromBuffer(jpeg).toPNG();
      return { rect, png };
    },
    mouseFor(win, rect, point, allowed) {
      const api = cg();
      let lastRaw = 0, lastTick = 0;
      let mine = 0, mineAt = 0;
      const sameRect = (a: Rect, b: Rect) =>
        Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.w - b.w) <= 1 && Math.abs(a.h - b.h) <= 1;
      // 自分が送った移動・クリックを「人の入力」と取り違えないように、送った直後の入力時刻は自分の値に固定する。
      function post(send: () => void): number {
        send();
        mineAt = api.now();
        mine = mineAt;
        return mine;
      }
      function inputTick(): number {
        const now = api.now();
        const raw = api.inputTick();
        if (mine && now - mineAt <= 150) {
          // 自分が送った後に、それより新しい入力があれば人の入力として扱う
          if (!(raw !== null && raw > mineAt + 25)) return mine;
        }
        if (raw === null) return lastTick || now;
        // 何も入力が無いときの丸めの揺れを同じ値に保つ
        if (!lastTick || Math.abs(raw - lastRaw) > 25) { lastRaw = raw; lastTick = Math.round(raw); }
        return lastTick;
      }
      return {
        inputTick,
        cursor: () => api.cursor(),
        check() {
          if (!allowed()) return false;
          if (point.x < rect.x || point.x >= rect.x + rect.w || point.y < rect.y || point.y >= rect.y + rect.h) return false;
          const hit = api.probe(point.x, point.y, win.hwnd);
          if (!hit.target || !hit.at) return false;
          if (!sameRect(hit.target.bounds, rect)) return false;
          if (hit.at.pid !== win.pid) return false;
          return hit.at.id === win.hwnd || sameRect(hit.at.bounds, rect);
        },
        move(p) { return post(() => api.postMove(p.x, p.y)); },
        click: () => post(() => api.postClick()),
        down: () => post(() => { if (!api.postDown) throw new Error('computer.input'); api.postDown(); }),
        up: () => post(() => { if (!api.postUp) throw new Error('computer.input'); api.postUp(); }),
        drag(p) { return post(() => { if (!api.postDrag) throw new Error('computer.input'); api.postDrag(p.x, p.y); }); },
      };
    },
  };
}

let defaultTools: MacMouseTools | undefined;
let defaultScreen: typeof import('electron').screen | undefined;

function ensureTools(): MacMouseTools {
  if (!defaultTools) {
    defaultTools = createMacMouseTools({ backend: macBackend(), displays: () => defaultScreen?.getAllDisplays() ?? [] });
  }
  return defaultTools;
}

async function tools(): Promise<MacMouseTools> {
  if (!defaultScreen) defaultScreen = (await import('electron')).screen;
  return ensureTools();
}

export async function readFrame(win: WindowTarget) {
  return (await tools()).readFrame(win);
}

export async function capture(win: WindowTarget) {
  return (await tools()).capture(win);
}

export function mouseFor(win: WindowTarget, rect: Rect, point: Point, allowed: () => boolean): Mouse {
  return ensureTools().mouseFor(win, rect, point, allowed);
}

export function resetMacMouse() {
  defaultTools = undefined;
  defaultScreen = undefined;
}
