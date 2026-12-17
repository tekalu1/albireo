// Mac の PC 操作のヘルパー（Swift）は PR の CI では組み立てない（Mac の runner は Release のときだけ）。
// Swift は 1 行目の swift-tools-version しか読まないので、出どころの注記などを前に足すと Release の Mac 版だけが落ちる。
// それを PR の時点で止める
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

it('Package.swift の 1 行目は swift-tools-version', () => {
  const source = readFileSync(resolve(process.cwd(), 'desktop/computer/mac/Package.swift'), 'utf8');
  expect(source.split(/\r?\n/, 1)[0]).toMatch(/^\/\/ swift-tools-version:\d/);
});
