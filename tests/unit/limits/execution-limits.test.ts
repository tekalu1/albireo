// Pleiad の tests/unit/execution-limits.mjs（8310b603c）の写し。Albireo の vitest と台帳の項目に合わせた。
// 実行の上限の台帳（src/shared/execution-limits.ts）。各項目に「何を守るか・本人に見せるか・最後の歯止めか」があり、
// 台帳の名前と値が export と一致し、使う側が台帳から読んでいること。
import { describe, expect, it } from 'vitest';
import * as ledger from '../../../src/shared/execution-limits';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('実行の上限の台帳', () => {
  it('台帳に項目がある', () => {
    expect(Object.keys(ledger.LEDGER).length).toBeGreaterThan(0);
  });

  it('各項目に値・何を守るか・見せるか・歯止めかがあり、名前と export が一致する', () => {
    const bad = Object.entries(ledger.LEDGER)
      .filter(([key, row]) => (ledger as unknown as Record<string, unknown>)[key] !== row.value
        || !Number.isFinite(row.value) || row.value <= 0
        || typeof row.protects !== 'string' || row.protects.trim().length < 5
        || typeof row.shown !== 'boolean' || typeof row.lastResort !== 'boolean')
      .map(([key]) => key);
    expect(bad).toEqual([]);
  });

  it('台帳に載らない上限を export していない', () => {
    const exported = Object.keys(ledger).filter((key) => key !== 'LEDGER' && !(key in ledger.LEDGER));
    expect(exported).toEqual([]);
  });

  it('値が Pleiad の同じ役目の上限と同じ', () => {
    expect(ledger.CHECK_TIMEOUT_MS).toBe(20_000);
    expect(ledger.SYNTHESIS_TIMEOUT_MS).toBe(30_000);
    expect(ledger.STALL_LIMIT_MS).toBe(60_000);
    expect(ledger.JOB_TIMEOUT_MS).toBe(24 * 60 * 60_000);
    expect(ledger.JUDGE_TIMEOUT_MS).toBe(3_000);
    // Pleiad の desktop/main.cjs の更新の確認（起動の 15 秒後と、起動中の 30 分おき）
    expect(ledger.STARTUP_CHECK_MS).toBe(15_000);
    expect(ledger.UPDATE_CHECK_INTERVAL_MS).toBe(30 * 60_000);
    expect(ledger.REQUEST_IMAGES).toBe(1);
    // Pleiad の core/execution-limits.mjs（離れた後の自動の圧縮）
    expect(ledger.COMPACTION_MIN_TOKENS).toBe(150_000);
    // Pleiad の core/backends/agents.mjs の idleCompaction（claude 50 分・pleiad-agent 25 分）
    expect(ledger.IDLE_COMPACTION_CLAUDE_MS).toBe(50 * 60_000);
    expect(ledger.IDLE_COMPACTION_AGENT_MS).toBe(25 * 60_000);
  });

  it('使う側が台帳の名前を自分で定義していない（import して使う）', () => {
    const users: Record<string, string> = {
      CHECK_TIMEOUT_MS: 'src/main/settings/keytest.ts',
      SYNTHESIS_TIMEOUT_MS: 'src/main/voice/engines.ts',
      STALL_LIMIT_MS: 'src/main/voice/model-download.ts',
      JUDGE_TIMEOUT_MS: 'src/main/fast/decision.ts',
      SCREEN_DECISION_TIMEOUT_MS: 'src/main/computer/screen-decision.ts',
      DECISION_RESPONSE_CHARS: 'src/main/fast/decision.ts',
      FAST_MIN_RAM: 'src/main/fast/downloads.ts',
      DOWNLOAD_PROGRESS_MS: 'src/main/fast/downloads.ts',
      REQUEST_IMAGES: 'src/main/agents/pleiad.ts',
      COMPACTION_MIN_TOKENS: 'src/main/agents/compaction.ts',
      IDLE_COMPACTION_CLAUDE_MS: 'src/main/agents/compaction.ts',
      IDLE_COMPACTION_AGENT_MS: 'src/main/agents/compaction.ts',
      STARTUP_CHECK_MS: 'src/main/update/index.ts',
      UPDATE_CHECK_INTERVAL_MS: 'src/main/update/index.ts',
    };
    for (const [key, file] of Object.entries(users)) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8');
      expect(source, file).toContain(key);
      expect(source, file).toMatch(new RegExp(`import\\s*\\{[^}]*\\b${key}\\b[^}]*\\}\\s*from\\s*'@shared/execution-limits'`));
    }
  });
});
