// OS ごとに差し替える画面写しとマウス（wait_until と borrow が使う）。
// Windows は win32/mouse.ts、Mac は darwin/mouse.ts。
import type { Mouse } from '../borrow';
import type { Point, Rect } from '../grounding';
import type { WindowTarget } from './types';
import * as win32 from './win32/mouse';
import * as darwin from './darwin/mouse';

export type Frame =
  | { rect: Rect; bgra: Buffer }
  | { rect: Rect; gray: Uint8Array; width: number; height: number };

const impl = () => (process.platform === 'darwin' ? darwin : win32);

export function readFrame(win: WindowTarget): Promise<Frame> {
  return impl().readFrame(win) as Promise<Frame>;
}

export function capture(win: WindowTarget): Promise<{ rect: Rect; png: Buffer }> {
  return impl().capture(win);
}

export function mouseFor(win: WindowTarget, rect: Rect, point: Point, allowed: () => boolean): Mouse {
  return impl().mouseFor(win, rect, point, allowed);
}
