// Pleiad の tests/unit/magic-numbers-lint.mjs（8310b603c）の写し。Albireo の vitest に合わせた。
// 直書きの待ち時間の lint（tools/lint-magic-numbers.mjs のラチェット）と、その自己診断。
// 出来事で分かることを時間の見込みで代用しない。ファイルごとの件数が基準より増えていないことを見る。減るのは許す。
import { describe, expect, it } from 'vitest';
import { lintRepo, selftest } from '../../../tools/lint-magic-numbers.mjs';

describe('直書きの待ち時間・上限の lint', () => {
  it('lint の自己診断', () => {
    expect(selftest()).toEqual([]);
  });

  it('直書きの待ち時間・上限が基準より増えていない', () => {
    const result = lintRepo();
    const detail = result.problems.slice(0, 20).map((p) => {
      const { message, where } = p as { message: string; where?: string[] };
      return [message, ...(where ?? []).slice(0, 10).map((w: string) => `    ${w}`)].join('\n');
    }).join('\n');
    expect(result.problems, detail).toEqual([]);
  });
});
