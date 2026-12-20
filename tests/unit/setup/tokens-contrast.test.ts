// 土台の色トークン：3 番目より暗い字（--c-ink-4）は、プレースホルダーや字幕の未読の語として使う暗い面の上で
// WCAG AA（4.5:1）を満たす（以前の #6b6b70 は 2.4〜3.7:1 だった）
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

const css = readFileSync(resolve(__dirname, '../../../src/renderer/foundation/tokens.css'), 'utf8');
const hex = (name: string) => css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`))![1];
const lin = (c: number) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = (h: string) => { const n = parseInt(h.slice(1), 16); return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255); };
const ratio = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** 白を alpha で重ねた面の色 */
const over = (alpha: number, bg: string) => {
  const b = parseInt(bg.slice(1), 16);
  return '#' + [16, 8, 0].map((s) => Math.round(255 * alpha + ((b >> s) & 255) * (1 - alpha)).toString(16).padStart(2, '0')).join('');
};

it('--c-ink-4 は、使う暗い面の上で WCAG AA（4.5:1）以上', () => {
  const ink4 = hex('c-ink-4');
  const glassRead = '#18181a'; // --c-glass-read: rgb(24 24 26 / .96) を不透明とみなした面
  const surfaces: Record<string, string> = {
    '--c-bg': hex('c-bg'),
    '--c-panel': hex('c-panel'),
    '--c-raised': hex('c-raised'),
    '--c-raised-2': hex('c-raised-2'),
    '--c-glass-read': glassRead,
    '--c-field on --c-glass-read': over(0.075, glassRead),
  };
  for (const [name, bg] of Object.entries(surfaces)) {
    expect(ratio(ink4, bg), `${ink4} on ${name} (${bg})`).toBeGreaterThanOrEqual(4.5);
  }
});
