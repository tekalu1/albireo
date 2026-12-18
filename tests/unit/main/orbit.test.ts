// 星の周りを回る惑星の位置（src/renderer/main/orbit.ts）。承認済み 2026-12-19（星へドロップ）。
import { describe, expect, it } from 'vitest';
import { ORBIT, orbitAngle, orbitPoint } from '../../../src/renderer/main/orbit';

describe('軌道の位置', () => {
  const rx = 64 * ORBIT.rx, ry = 64 * ORBIT.ry;

  it('1 周しても半径 rx・ry の楕円の中に収まり、傾いている', () => {
    let maxX = 0, maxY = 0;
    for (let i = 0; i < 360; i++) {
      const p = orbitPoint((i * Math.PI) / 180, rx, ry);
      maxX = Math.max(maxX, Math.abs(p.x));
      maxY = Math.max(maxY, Math.abs(p.y));
    }
    // 傾き -24° の楕円の外接の半分: sqrt((rx cos)^2 + (ry sin)^2) など
    const t = (ORBIT.tiltDeg * Math.PI) / 180;
    expect(maxX).toBeCloseTo(Math.hypot(rx * Math.cos(t), ry * Math.sin(t)), 1);
    expect(maxY).toBeCloseTo(Math.hypot(rx * Math.sin(t), ry * Math.cos(t)), 1);
    // 窓の端（星の中心から右 64・下 56。星の大きさ 64 のとき）に惑星の半径 13 を足しても収まる
    expect(maxX + 13).toBeLessThan(64);
    expect(maxY + 13).toBeLessThan(56);
  });

  it('手前（下）ほど大きく明るく、奥（上）ほど小さく薄い', () => {
    // 傾きが無いときの真下（π/2）が一番手前、真上（-π/2）が一番奥
    const near = orbitPoint(Math.PI / 2, rx, ry, 0);
    const far = orbitPoint(-Math.PI / 2, rx, ry, 0);
    expect(near.depth).toBeCloseTo(1, 6);
    expect(far.depth).toBeCloseTo(0, 6);
    expect(near.scale).toBeCloseTo(ORBIT.nearScale, 6);
    expect(far.scale).toBeCloseTo(ORBIT.farScale, 6);
    expect(near.opacity).toBeGreaterThan(far.opacity);
  });

  it('複数の惑星は等間隔に並び、1 周すると位相の分だけ進む', () => {
    expect(orbitAngle(0, 3, 0.2)).toBeCloseTo(0.2, 9);
    expect(orbitAngle(1, 3, 0.2) - orbitAngle(0, 3, 0.2)).toBeCloseTo((Math.PI * 2) / 3, 9);
    expect(orbitAngle(2, 3, 0.2) - orbitAngle(1, 3, 0.2)).toBeCloseTo((Math.PI * 2) / 3, 9);
    const a = orbitPoint(0.5, rx, ry);
    const b = orbitPoint(0.5 + Math.PI * 2, rx, ry);
    expect(b.x).toBeCloseTo(a.x, 6);
    expect(b.y).toBeCloseTo(a.y, 6);
    expect(Number.isFinite(orbitAngle(0, 0, 1))).toBe(true);
  });
});
