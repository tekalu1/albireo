import type { MainWindowMode } from '@shared/app';

/** ホバーでの表示は画面内だけで扱い、本体が入力中と認識したときだけ畳む通知を送る。 */
export function trackMainMode(send: (mode: MainWindowMode) => void) {
  let mode: MainWindowMode = 'orb';
  return (open: boolean, focus: boolean, fromMain: boolean) => {
    if (open && !focus) return;
    const next = open ? 'compose' : 'orb';
    if (!fromMain && (focus || mode !== next)) send(next);
    mode = next;
  };
}
