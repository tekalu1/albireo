// Albireo の win32.cjs（要素の道具と停止キー）と Pleiad の win32.cjs（computer use）は、同じ main で koffi の型を定義する。
// koffi の型の名前は 1 つの表に入るので、名前が重なると後から読んだ方が「Duplicate type name」で落ちる（実機の起動で見つかった）。
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

describe.runIf(process.platform === 'win32')('win32 の koffi の型', () => {
  it('Albireo と Pleiad の表を両方作れる', () => {
    const koffi = require('koffi');
    const albireo = require('../../../src/main/computer/platform/win32/win32.cjs');
    const pleiad = require('../../../src/main/pleiad/desktop/computer/win32.cjs');
    expect(() => pleiad.createWin32(koffi)).not.toThrow();
    expect(() => albireo.createWin32(koffi)).not.toThrow();
  });
});
