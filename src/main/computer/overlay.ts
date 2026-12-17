// Pleiad desktop/computer-overlay.cjs と同じく透明・常に手前・フォーカスを奪わず入力を通す。
import { BrowserWindow, screen } from 'electron';
import type { OperateMark } from '@shared/computer';
import { sendTo } from '../ipc/handle';
import { getOrbBounds } from '../windows/main-window';
import { loadPage, secureWebPreferences } from '../windows/pages';
import type { Element } from './platform/types';
import type { Point } from './grounding';

export class Overlay {
  private highlight?: BrowserWindow;
  private preview?: BrowserWindow;
  private ready?: Promise<void>;
  private hide?: NodeJS.Timeout;
  private sequence = 0;

  async showBrowser(port: number) {
    this.hideBrowser();
    const area = screen.getPrimaryDisplay().workArea;
    const width = Math.min(800,Math.round(area.width * .55));
    const height = Math.min(Math.round(width * .58),area.height);
    const win = new BrowserWindow({
      width,height, x:area.x + area.width - width, y:area.y, show:false,
      autoHideMenuBar:true, webPreferences:secureWebPreferences(),
    });
    this.preview = win;
    win.on('closed', () => { if (this.preview === win) this.preview = undefined; });
    await loadPage(win,'overlay',{port:String(port)});
    if (this.preview === win) win.showInactive();
  }

  hideBrowser() {
    const win = this.preview;
    this.preview = undefined;
    if (win && !win.isDestroyed()) win.destroy();
  }

  readonly browserMark = (item: Element) => {
    if (this.preview) sendTo(this.preview,'computer:mark',{ layer:'browser',rect:item.rect,label:item.name });
  };

  readonly appMark = (item: Element) => this.draw({layer:'element',rect:item.rect,label:item.name});

  point(p: Point, browser=false) {
    const rect = {x:p.x-16,y:p.y-16,w:32,h:32};
    if (!browser) this.draw({layer:'mouse',rect});
    else if (this.preview) sendTo(this.preview,'computer:mark',{layer:'browser',rect});
  }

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
      win.setIgnoreMouseEvents(true);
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
      this.hide = setTimeout(() => win.destroy(),3200);
    }).catch(() => win.destroy());
  }

  clear() {
    ++this.sequence;
    clearTimeout(this.hide);
    if (this.preview) sendTo(this.preview,'computer:mark',null);
    this.highlight?.destroy();
  }
}
