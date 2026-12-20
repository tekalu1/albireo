// 画面のホワイトボードに人が描いた絵（画面の写しに線を焼き込んだもの）を、次の送信に添える口。
// computer（overlay）と content（pleiad-host）は互いを読まない（content は agents を読み、agents は computer を読むので輪になる）。
// ここは何も読まず、両方がここを通して受け渡す。
export interface DesktopDraftPicture { name: string; png: Uint8Array; thumb?: Uint8Array; comments?: string[] }

let setter: ((pic: DesktopDraftPicture | null) => void) | undefined;
let pending: DesktopDraftPicture | null = null;
const sentHandlers = new Set<() => void>();

/** content が送信に添える口を置く。置く前に届いていた絵があれば渡す */
export function linkDesktopDraft(fn: (pic: DesktopDraftPicture | null) => void): void {
  setter = fn;
  if (pending) { fn(pending); pending = null; }
}
/** overlay が絵（または取り消しの null）を渡す */
export function pushDesktopDraft(pic: DesktopDraftPicture | null): void {
  if (setter) setter(pic); else pending = pic;
}
/** 絵を添えて送ったときに呼ばれる（overlay が人の線を消す） */
export function onDesktopDraftSent(fn: () => void): () => void {
  sentHandlers.add(fn);
  return () => sentHandlers.delete(fn);
}
/** content が絵を添えて送り終えたときに呼ぶ */
export function desktopDraftSent(): void {
  for (const fn of sentHandlers) fn();
}
