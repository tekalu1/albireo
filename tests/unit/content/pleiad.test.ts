// Pleiad の node の単体の試験（src/pleiad/tests/unit/*.mjs。Pleiad の tests/run.mjs の形: export default async function (t) と t.ok）を vitest で流す。
// 写した試験は書き換えず、t の口だけをここで用意する。
import { expect, it } from 'vitest';

const FILES = ['preview-windows-logic', 'preview-windows', 'comment-text', 'page-watch'];
for (const name of FILES) {
  it(`Pleiad の ${name} の試験`, async () => {
    const mod = await import(`../../../src/pleiad/tests/unit/${name}.mjs`);
    const failed: string[] = [];
    let count = 0;
    await mod.default({ ok: (label: string, pass: unknown) => { count++; if (!pass) failed.push(label); } });
    expect(failed).toEqual([]);
    expect(count).toBeGreaterThan(0);
  });
}
