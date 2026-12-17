// 写した Pleiad の試験（src/pleiad/tests/unit/computer-*.mjs。Pleiad の tests/run.mjs の形: export default async function (t) { t.ok(名前, 真偽) }）を vitest で回す。
import { expect, test } from 'vitest';

const suites = import.meta.glob<{ name: string; title: string; default: (t: { ok(name: string, value: unknown): void }) => Promise<void> }>(
  '../../../src/pleiad/tests/unit/computer-*.mjs');

for (const [file, load] of Object.entries(suites)) {
  test(file.replace(/^.*\//, ''), async () => {
    const mod = await load();
    const failed: string[] = [];
    let passed = 0;
    await mod.default({ ok: (name, value) => { if (value) passed++; else failed.push(name); } });
    expect(failed).toEqual([]);
    expect(passed).toBeGreaterThan(0);
  }, 120_000);
}
