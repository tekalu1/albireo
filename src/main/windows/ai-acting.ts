// AI 自身が PC を操作している間の印。持ち主：単位 A。
// メインの窓の焦点が、AI の操作（アプリを前へ出す・クリック・マウスを借りる）で外れたのか、人がほかのアプリを押したのかを分ける
// （main-blur.ts の aiActive）。操作の終わりの後も少しの間（GRACE_MS）は AI の操作とみなす（焦点の知らせが遅れて届くため）。

/** 操作が終わった後も AI の操作とみなす間（ms）。焦点が外れた知らせは操作の後に遅れて届く */
const GRACE_MS = 1500;

let depth = 0;
let lastEnd = 0;
const listeners = new Set<() => void>();
const notify = () => { for (const fn of listeners) { try { fn(); } catch { /* 受け手の失敗で操作を止めない */ } } };

/** 操作の始め。返り値を操作の終わりに呼ぶ（2 回呼んでも 1 回分） */
export function beginAiAct(): () => void {
  depth++;
  if (depth === 1) notify();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    depth = Math.max(0, depth - 1);
    lastEnd = Date.now();
    if (depth === 0) notify();
  };
}

/** いま AI の操作の呼び出しが走っている間か（終わった直後の余韻は含まない。isAiActing との違い） */
export function isAiCalling(): boolean {
  return depth > 0;
}

/** 操作の呼び出しの始まり・終わりを知る（メインの窓が、その間だけクリックを通す形に切り替える） */
export function onAiCalling(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** いま AI が操作している（または終えた直後）か */
export function isAiActing(now = Date.now()): boolean {
  return depth > 0 || now - lastEnd < GRACE_MS;
}

/** 試験用 */
export function resetAiActing(): void {
  depth = 0;
  lastEnd = 0;
}
