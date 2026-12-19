import type { ActionResult, Element, Desktop, InputMode, WindowTarget } from './platform/types';

export function list(items: Element[]) {
  return items.map(({ n, role, name, fillable, actionable, expanded, empty }) => ({
    n, role, name: name.slice(0,250), click: actionable, fill: fillable, expanded, empty,
  }));
}

const refresh = '窓やタブが変わった場合は computer_windows → computer_elements の順に番号を取り直してください。';

export class Apps {
  private targets: WindowTarget[] = [];
  private last?: { win: WindowTarget; items: Element[] };
  constructor(private desktop: Desktop) {}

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
    if (!win) throw new Error('computer.window: ' + refresh);
    return win;
  }

  async focus(id: number, maximize: boolean, signal: AbortSignal) {
    signal.throwIfAborted();
    this.last = undefined;
    await this.desktop.focus(this.target(id), maximize, signal).catch(error => this.failed(error));
    return 'ok: screenshot で前面を確認し、computer_elements で番号を取り直してください。';
  }

  async elements(id: number, signal: AbortSignal) {
    this.last = undefined;
    const win = this.target(id);
    const items = await this.desktop.elements(win, signal).catch(error => this.failed(error));
    this.last = { win, items };
    return items;
  }

  private failed(error: unknown): never {
    this.last = undefined;
    if (error instanceof Error && error.message === 'computer.windowChanged') {
      this.reset();
      throw new Error(error.message + ': ' + refresh);
    }
    throw error;
  }

  async act(id: number, n: number, signal: AbortSignal, mark: (item: Element) => void, text?: string, mode?: InputMode) {
    const win = this.target(id);
    const item = this.last?.items.find(i => i.n === n);
    if (win !== this.last?.win || !item || !(text === undefined ? item.actionable : item.fillable)) {
      throw new Error('computer.number: ' + refresh);
    }
    signal.throwIfAborted();
    const tab = text === undefined && ['TabItem', 'Tab'].includes(item.role);
    try {
      const expectedForeground = this.desktop.checkForeground?.(win, item);
      mark(item);
      const result = await this.desktop.act(win, item, signal, text, mode, expectedForeground);
      if (tab) {
        this.reset();
        return 'ok: ' + refresh;
      }
      return this.describe(result, item);
    } catch (error) { this.failed(error); }
  }

  private describe(result: ActionResult, item: Element) {
    if (result.delivered) return 'ok: verified click delivered';
    if (result.matched === false) return 'computer.inputUnverified';
    if (result.matched && result.appended) return 'ok: verified original and appended text match exactly';
    if (result.matched) return 'ok: verified input matches exactly';
    if (result.menu?.length) return 'ok: verified menu expanded ' + JSON.stringify({name:item.name, items:result.menu});
    if (result.menu) return 'computer.menuUnverified';
    return 'ok';
  }
}
