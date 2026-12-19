// 要素の操作の光の枠。Pleiad desktop/computer-overlay.cjs と同じく透明・常に手前・フォーカスを奪わず入力を通す。
// マウスとキーボードの操作中は Pleiad の computer-overlay が AI のカーソル表示と Esc による停止を担う。
import { BrowserWindow, screen } from 'electron';
import { makeClickThrough } from '../windows/mouse';
import type { OperateMark } from '@shared/computer';
import { sendTo } from '../ipc/handle';
import { getOrbBounds } from '../windows/main-window';
import { loadPage, secureWebPreferences } from '../windows/pages';
import type { Element } from './platform/types';

/** 光の枠を最後の操作から消すまでの時間。Pleiad の desktop/computer-overlay.cjs の TIMING.idleMs と同じ */
const MARK_IDLE_MS = 6000;

export class Overlay {
  private highlight?: BrowserWindow;
  private ready?: Promise<void>;
  private hide?: NodeJS.Timeout;
  private sequence = 0;

  /** 要素で直接押す・入れるときに、その要素を光の枠で示す */
  readonly appMark = (item: Element) => this.draw({layer:'element',rect:item.rect,label:item.name});

  private draw(mark: OperateMark) {
    if (!mark.rect) return;
    const {x,y,w,h} = mark.rect;
    const r = screen.screenToDipRect(null,{x,y,width:w,height:h});
    const bounds = screen.getDisplayMatching(r).bounds;
    const seq = ++this.sequence;
    clearTimeout(this.hide);
    if (!this.highlight) {
      const win = new BrowserWindow({
        ...bounds,show:false,transparent:true,frame:false,hasShadow:false,
        focusable:false,skipTaskbar:true,movable:false,resizable:false,
        webPreferences:secureWebPreferences(),
      });
      makeClickThrough(win);
      win.setAlwaysOnTop(true,'screen-saver');
      this.highlight = win;
      win.on('closed', () => { if (this.highlight === win) this.highlight = undefined; });
      const orb = getOrbBounds();
      this.ready = loadPage(win,'overlay',{
        startX:String(orb.x + orb.width/2 - bounds.x),startY:String(orb.y + orb.height/2 - bounds.y),
      });
    }
    const win = this.highlight;
    void this.ready?.then(() => {
      if (seq !== this.sequence || win.isDestroyed()) return;
      win.setBounds(bounds);
      const rect = {x:r.x-bounds.x, y:r.y-bounds.y, w:r.width, h:r.height};
      sendTo(win,'computer:mark',{...mark,rect});
      win.showInactive();
      this.hide = setTimeout(() => win.destroy(), MARK_IDLE_MS);
    }).catch(() => win.destroy());
  }

  clear() {
    ++this.sequence;
    clearTimeout(this.hide);
    this.highlight?.destroy();
  }
}
