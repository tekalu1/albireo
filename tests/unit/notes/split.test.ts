// ノートの窓の、文字起こしと要約の幅の割合（src/renderer/notes/split.ts）
import { describe, expect, it } from 'vitest';
import { clampSplit, readSplit, SPLIT_DEFAULT, SPLIT_MAX, SPLIT_MIN, SPLIT_STEP, splitColumn, splitFromKey, splitFromPointer, splitPercent } from '../../../src/renderer/notes/split';

describe('文字起こしと要約の幅', () => {
  it('初めは元の 1.35 : 1 で、30%〜75% に収める', () => {
    expect(splitColumn(SPLIT_DEFAULT)).toBe('1.3500fr');
    expect(clampSplit(0.1)).toBe(SPLIT_MIN);
    expect(clampSplit(0.9)).toBe(SPLIT_MAX);
    expect(clampSplit(NaN)).toBe(SPLIT_DEFAULT);
    expect(splitColumn(0.5)).toBe('1.0000fr');
    expect(splitPercent(0.3)).toBe(30);
  });

  it('残っていた割合を読み、無い・壊れている・範囲外は直す', () => {
    expect(readSplit(null)).toBe(SPLIT_DEFAULT);
    expect(readSplit('')).toBe(SPLIT_DEFAULT);
    expect(readSplit('abc')).toBe(SPLIT_DEFAULT);
    expect(readSplit('0.6')).toBe(0.6);
    expect(readSplit('2')).toBe(SPLIT_MAX);
  });

  it('ポインターの位置から、掴みの真ん中を基準に割合を出す', () => {
    // 文字起こしの列の左端 0・要約の列の右端 1008・掴み 8 → 2 つの列の合計 1000
    expect(splitFromPointer(504, 0, 1008, 8)).toBeCloseTo(0.5);
    expect(splitFromPointer(604, 0, 1008, 8)).toBeCloseTo(0.6);
    expect(splitFromPointer(-50, 0, 1008, 8)).toBe(SPLIT_MIN);
    expect(splitFromPointer(5000, 0, 1008, 8)).toBe(SPLIT_MAX);
    expect(splitFromPointer(10, 0, 8, 8)).toBe(SPLIT_DEFAULT);
  });

  it('矢印キーで少しずつ、Home・End で端まで動かし、ほかのキーは扱わない', () => {
    expect(splitFromKey(0.5, 'ArrowRight')).toBeCloseTo(0.5 + SPLIT_STEP);
    expect(splitFromKey(0.5, 'ArrowLeft')).toBeCloseTo(0.5 - SPLIT_STEP);
    expect(splitFromKey(0.5, 'ArrowRight', true)).toBeCloseTo(0.6);
    expect(splitFromKey(SPLIT_MIN, 'ArrowLeft')).toBe(SPLIT_MIN);
    expect(splitFromKey(0.5, 'Home')).toBe(SPLIT_MIN);
    expect(splitFromKey(0.5, 'End')).toBe(SPLIT_MAX);
    expect(splitFromKey(0.5, 'a')).toBeNull();
  });
});
