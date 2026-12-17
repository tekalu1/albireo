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

/** a が b より新しければ正、同じなら 0、古ければ負。読めない版は null */
export function compareVersions(a: string, b: string): number | null {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return x.nums[i] - y.nums[i];
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;   // 正式版は先行版より新しい
  if (y.pre === null) return -1;
  return x.pre < y.pre ? -1 : 1;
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
