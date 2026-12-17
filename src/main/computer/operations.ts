import type { Element, Desktop, InputMode, WindowTarget } from './platform/types';

export function list(items: Element[]) {
  return items.map(({ n, role, name, fillable, actionable, expanded, empty }) => ({
    n, role, name: name.slice(0,250), click: actionable, fill: fillable, expanded, empty,
  }));
}

export class Apps {
  private targets: WindowTarget[] = [];
  private last?: { win: WindowTarget; items: Element[] };
  constructor(private desktop: Desktop) {}

  reset() {
    this.targets = [];
    this.last = undefined;
  }

  windows() {
    this.last = undefined;
    this.targets = this.desktop.windows();
    return this.targets.map(({ title, app }, i) => ({ window: i+1, title, app }));
  }

  remember(win: WindowTarget) {
    this.last = undefined;
    return this.targets.push(win);
  }

  target(id: number) {
    const win = this.targets[id-1];
    if (!win) throw new Error('computer.window');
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
      throw new Error('computer.number');
    }
    signal.throwIfAborted();
    mark(item);
    const result = await this.desktop.act(win, item, signal, text, mode);
    if (result.delivered) return 'ok: verified click delivered';
    if (result.matched === false) return 'computer.inputUnverified';
    if (result.matched && result.appended) return 'ok: verified original and appended text match exactly';
    if (result.matched) return 'ok: verified input matches exactly';
    if (result.menu?.length) return 'ok: verified menu expanded ' + JSON.stringify({name:item.name, items:result.menu});
    if (result.menu) return 'computer.menuUnverified';
    return 'ok';
  }
}
