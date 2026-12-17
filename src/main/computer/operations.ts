import type { ToolContext } from '@shared/tools';
import type { Element, Desktop, InputMode, WindowTarget } from './platform/types';

// 1 回の依頼の途中で止めたら、モデルが同じ操作をもう一度提案しても再開しない。
export class Operations {
  private current?: { id: string; controller: AbortController };
  private blocked = new Set<string>();
  private turn?: string;

  start(id: string) { this.turn = id; }
  end(id: string) {
    this.blocked.delete(id);
    if (this.turn === id) this.turn = undefined;
  }
  stop() {
    if (this.turn) this.blocked.add(this.turn);
    if (this.current) {
      this.blocked.add(this.current.id);
      this.current.controller.abort();
    }
  }

  async run<T = string>(ctx: ToolContext, action: (signal: AbortSignal) => Promise<T>): Promise<T | string> {
    if (this.current) return 'computer.busy';
    if (this.blocked.has(ctx.turnId) || ctx.signal.aborted) return 'computer.stopped';
    const controller = new AbortController();
    this.current = { id: ctx.turnId, controller };
    const signal = AbortSignal.any([ctx.signal, controller.signal]);
    try {
      const result = await action(signal);
      return signal.aborted ? 'computer.stopped' : result;
    } catch (error) {
      if (signal.aborted) return 'computer.stopped';
      return error instanceof Error && /^computer\.\w+$/.test(error.message) ? error.message : 'computer.failed';
    } finally { this.current = undefined; }
  }
}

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
