// 版の比べ方（page の更新で「新しい版があるか」を決める）。X.Y.Z と、- の付いた先行版（0.2.0-beta.1）を読む。

export interface ParsedVersion {
  nums: [number, number, number];
  pre: string | null;
}

/** 「v0.5.0」などの先頭の v を外して読む。読めなければ null */
export function parseVersion(raw: string): ParsedVersion | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(raw ?? '').trim());
  if (!m) return null;
  return { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ?? null };
}

/** 表示用：先頭の v を外す */
export const displayVersion = (raw: string): string => String(raw ?? '').trim().replace(/^v/i, '');

/** 先行版の識別子（ドット区切り）を semver と同じ順で比べる。数字は数値、文字は辞書順、数字が文字より古い */
function comparePrerelease(a: string, b: string): number {
  const xs = a.split('.'), ys = b.split('.');
  for (let i = 0; i < Math.max(xs.length, ys.length); i++) {
    if (i >= xs.length) return -1;   // 同じ並びの短い方が古い（beta < beta.1）
    if (i >= ys.length) return 1;
    const x = xs[i], y = ys[i];
    if (x === y) continue;
    const xn = /^\d+$/.test(x), yn = /^\d+$/.test(y);
    if (xn && yn) {
      const d = Number(x) - Number(y);
      if (d) return d;
      continue;
    }
    if (xn !== yn) return xn ? -1 : 1;   // 数字の識別子は文字の識別子より古い
    return x < y ? -1 : 1;
  }
  return 0;
}

/** a が b より新しければ正、同じなら 0、古ければ負。読めない版は null */
export function compareVersions(a: string, b: string): number | null {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return x.nums[i] - y.nums[i];
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;   // 正式版は先行版より新しい
  if (y.pre === null) return -1;
  return comparePrerelease(x.pre, y.pre);
}

/**
 * latest が current より新しいか。正式版のときは先行版（- 付き）を新しい版とみなさない
 * （current が先行版のときだけ先行版も見る。electron-updater の allowPrerelease と同じ決め方）
 */
export function isNewerVersion(latest: string, current: string): boolean {
  const l = parseVersion(latest), c = parseVersion(current);
  if (!l || !c) return false;
  if (l.pre !== null && c.pre === null) return false;
  return (compareVersions(latest, current) ?? 0) > 0;
}
