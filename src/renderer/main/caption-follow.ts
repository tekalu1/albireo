type Bounds = { top: number; bottom: number; height: number };

/** 読み上げ中の語を上下のフェードの内側に収めるための移動量。 */
export function captionScrollDelta(b: Bounds, r: Bounds, fade: number): number {
  // 狭い窓では語の上下に取れる余白を半分ずつにして、次の語で逆方向に戻らないようにする。
  const m = Math.min(fade, Math.max(0, (b.height - r.height) / 2));
  if (r.bottom > b.bottom - m) return r.bottom - (b.bottom - m);
  if (r.top < b.top + m) return r.top - (b.top + m);
  return 0;
}
