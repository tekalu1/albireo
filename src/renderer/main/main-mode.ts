import type { MainWindowMode } from '@shared/app';

export type RevealSource = 'hover' | 'tab' | 'star' | 'composer' | 'main';

/** ホバーでの表示は画面内だけで扱い、本体が入力中と認識したときだけ畳む通知を送る。 */
export function trackMainMode(send: (mode: MainWindowMode) => void) {
  let mode: MainWindowMode = 'orb';
  return (open: boolean, source: RevealSource) => {
    if (open && source === 'hover') return false;
    const next = open ? 'compose' : 'orb';
    if (source !== 'main' && mode !== next) send(next);
    mode = next;
    // 入力欄の直接操作では、押した部品へのブラウザー標準の焦点移動に任せる。
    return open && (source === 'star' || source === 'main');
  };
}
