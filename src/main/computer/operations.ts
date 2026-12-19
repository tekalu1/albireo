import type { Element, Desktop, InputMode, WindowTarget } from './platform/types';

export function list(items: Element[]) {
  return items.map(({ n, role, name, fillable, actionable, expanded, empty }) => ({
    n, role, name: name.slice(0,250), click: actionable, fill: fillable, expanded, empty,
  }));
}

const refresh = 'computer_elements で番号を取り直してください。';

export class Apps {
  private targets: WindowTarget[] = [];
  private last?: { win: WindowTarget; items: Element[] };
  constructor(private desktop: Desktop, private acted?: (win: WindowTarget) => void) {}

  reset() {
    this.targets = [];
    this.last = undefined;
  }

  windows(displays: { index: number; bounds: { x: number; y: number; width: number; height: number } }[] = []) {
    this.last = undefined;
    this.targets = this.desktop.windows();
    return this.targets.map(({ title, app, rect }, i) => {
      const info = { window: i+1, title, app };
      if (!rect) return info;
      // 撮影と同じ物理画素で、窓が最も広く重なる画面を選ぶ。
      let area = 0, display: number | undefined;
      for (const { index, bounds: { x, y, width, height } } of displays) {
        const w = Math.min(rect.right, x + width) - Math.max(rect.left, x);
        const h = Math.min(rect.bottom, y + height) - Math.max(rect.top, y);
        if (w > 0 && h > 0 && w*h > area) { display = index; area = w*h; }
      }
      return { ...info, rect, display };
    });
  }

  remember(win: WindowTarget) {
    this.last = undefined;
    return this.targets.push(win);
  }

  target(id: number) {
    const win = this.targets[id-1];
    if (!win) throw new Error('computer.window: ' + id);
    return win;
  }

  async elements(id: number, signal: AbortSignal) {
    this.last = undefined;
    const win = this.target(id);
    const items = await this.desktop.elements(win, signal);
    this.last = { win, items };
    return items;
  }

  async act(id: number, n: number, signal: AbortSignal, mark: (item: Element) => void, text?: string, mode?: InputMode) {
    const win = this.target(id);
    const item = this.last?.items.find(i => i.n === n);
    if (win !== this.last?.win || !item || !(text === undefined ? item.actionable : item.fillable)) {
      throw new Error('computer.number: ' + refresh);
    }
    signal.throwIfAborted();
    mark(item);
    let result;
    try {
      result = await this.desktop.act(win, item, signal, text, mode);
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'computer.windowChanged') throw error;
      this.last = undefined;
      throw new Error('computer.windowChanged: ' + refresh);
    }
    // 窓の指定は照合の成否に関係なく明確なので、操作を送れた時点でキーの送り先にする（文字の照合の成否は結果の文に残す）。
    this.acted?.(win);
    let out;
    if (text === undefined && (item.role === 'TabItem' || item.role === 'Tab')) {
      this.last = undefined;
      out = 'ok: ' + refresh;
    }
    else if (result.delivered) out = 'ok: verified click delivered';
    else if (result.matched === false) return 'computer.inputUnverified';
    else if (result.matched && result.appended) out = 'ok: verified original and appended text match exactly';
    else if (result.matched) out = 'ok: verified input matches exactly';
    else if (result.menu?.length) out = 'ok: verified menu expanded ' + JSON.stringify({name:item.name, items:result.menu});
    else if (result.menu) return 'computer.menuUnverified';
    else out = 'ok';
    return out;
  }
}
