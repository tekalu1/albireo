// 星の周りを回る惑星（星へドロップした添付。承認済み 2026-12-19。mockups の ToBe-A）の位置。electron に触れない（tests/unit/main/orbit.test.ts）。
// 半径は星の大きさ（--sz-orb）に対する比。傾いた楕円を回り、手前（下）ほど大きく明るく、奥（上）ほど小さく薄く見せる。
// tokens.main.css の --sz-orbit-rx・--sz-orbit-ry・--sz-orbit-tilt と同じ値にする（CSS は軌道の輪を描くのに使う）。
export const ORBIT = {
  rx: 0.78,
  ry: 0.59,
  tiltDeg: -24,
  farScale: 0.86,
  nearScale: 1.1,
  farOpacity: 0.84,
} as const;

export interface OrbitPoint {
  x: number;
  y: number;
  /** 0＝奥（上）・1＝手前（下） */
  depth: number;
  scale: number;
  opacity: number;
}

/** angle の位置（0 が右、進むと下＝手前へ）。rx・ry は px、tiltDeg は度 */
export function orbitPoint(angle: number, rx: number, ry: number, tiltDeg: number = ORBIT.tiltDeg): OrbitPoint {
  const tilt = (tiltDeg * Math.PI) / 180;
  const ex = rx * Math.cos(angle), ey = ry * Math.sin(angle);
  const c = Math.cos(tilt), s = Math.sin(tilt);
  const x = ex * c - ey * s;
  const y = ex * s + ey * c;
  const depth = Math.max(0, Math.min(1, (y / ry + 1) / 2));
  return {
    x, y, depth,
    scale: ORBIT.farScale + (ORBIT.nearScale - ORBIT.farScale) * depth,
    opacity: ORBIT.farOpacity + (1 - ORBIT.farOpacity) * depth,
  };
}

/** 等間隔に並べる角度（index 番目・count 個・位相 phase） */
export function orbitAngle(index: number, count: number, phase: number): number {
  return phase + (count > 0 ? (index * Math.PI * 2) / count : 0);
}
