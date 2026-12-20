// 話している箇所の指差し（[[point:N]]）を、読み上げと同じ時計で動かす（reply-reader.mjs・reply.ts）
import { describe, expect, it, vi } from 'vitest';
import type { Settings } from '@shared/settings';
import { createReplyReader } from '../../../src/main/voice/reply-reader.mjs';
import { replies } from '../../../src/main/voice/reply';

function setup() {
  const pointing = vi.fn();
  const reply = replies({ synthesize: () => new Promise(() => {}) }, () => ({ lang: 'ja' }) as Settings, {
    activity: vi.fn(), play: vi.fn(), level: vi.fn(), speaking: vi.fn(), error: vi.fn(), pointing,
  });
  // 結論の文と、印ごとの 3 文。返事の流れは鳴り始めより先に全部届く（end まで）
  reply.stream({ type: 'start', agentId: 'test', turnId: '1' });
  reply.stream({ type: 'delta', turnId: '1', text: '全体は安全設計です。' });
  reply.stream({ type: 'delta', turnId: '1', text: '前半で照合します。', point: { index: 1 } });
  reply.stream({ type: 'delta', turnId: '1', text: '1人なら実行します。', point: { index: 2 } });
  reply.stream({ type: 'delta', turnId: '1', text: '迷えば止めます。', point: { index: 3 }, tone: 'highlight' });
  reply.stream({ type: 'end', turnId: '1', text: '' });
  return { reply, pointing };
}

describe('指差しの時計', () => {
  it('流れが先に届いても、鳴り始めるまで指さない。文が鳴り始めた時にその印を指す', () => {
    const { reply, pointing } = setup();
    expect(pointing).not.toHaveBeenCalled();
    // 結論の文（印なし）が鳴っても指さない
    reply.meter(1, 0.5);
    reply.meter(1, 0, true);
    expect(pointing).not.toHaveBeenCalled();
    reply.meter(2, 0.5);
    expect(pointing.mock.calls).toEqual([[{ index: 1 }]]);
    // 同じ文の続きのこまでは動かさない
    reply.meter(2, 0.4);
    reply.meter(2, 0, true);
    reply.meter(3, 0.5);
    reply.meter(3, 0, true);
    reply.meter(4, 0.5);
    expect(pointing.mock.calls).toEqual([[{ index: 1 }], [{ index: 2 }], [{ index: 3 }]]);
  });

  it('最後の文が鳴り終わったら外す', () => {
    const { reply, pointing } = setup();
    for (const id of [1, 2, 3, 4]) { reply.meter(id, 0.5); reply.meter(id, 0, true); }
    expect(pointing.mock.calls.at(-1)).toEqual([null]);
    expect(pointing.mock.calls.map((c) => c[0]?.index ?? null)).toEqual([1, 2, 3, null]);
  });

  it('割り込み・停止で外す', () => {
    const a = setup();
    a.reply.meter(1, 0.5); a.reply.meter(1, 0, true); a.reply.meter(2, 0.5);
    a.reply.interrupt();
    expect(a.pointing.mock.calls).toEqual([[{ index: 1 }], [null]]);
    const b = setup();
    b.reply.meter(1, 0.5); b.reply.meter(1, 0, true); b.reply.meter(2, 0.5);
    b.reply.stop();
    expect(b.pointing.mock.calls).toEqual([[{ index: 1 }], [null]]);
  });

  it('指していないときは外す知らせも出さない', () => {
    const { reply, pointing } = setup();
    reply.stop();
    expect(pointing).not.toHaveBeenCalled();
  });
});

describe('読み取り手の指差し', () => {
  type Said = { text: string; point?: unknown };
  function reader() {
    const said: Said[] = [];
    const r = createReplyReader({ say: (text, info) => said.push({ text, ...(info.point ? { point: info.point } : {}) }), phrases: { code: '', table: '', log: '' } });
    return { r, said };
  }

  it('生の印も剥がし、その文の 1 つ目の区切りにだけ付ける（割った後ろには付けない）', () => {
    const { r, said } = reader();
    // 読点で割るのはブロックの 1 文目だけ
    r.push('[[point:1]]前半の一覧を画面から読み取り、処方のデータと照合します。[[point:off]]以上です。');
    r.end();
    expect(said).toEqual([
      { text: '前半の一覧を画面から読み取り、', point: { index: 1 } },
      { text: '処方のデータと照合します。' },
      { text: '以上です。', point: { index: null } },
    ]);
    expect(said.map((s) => s.text).join('')).not.toMatch(/point|[\uE000-\uE8FF]/);
  });

  it('push の point と tone を両方受け、読みかけの文はそこで区切る', () => {
    const { r, said } = reader();
    r.push('読みかけ');
    r.push('止めます。', 'alert', { index: 3, target: 'screen' });
    r.end();
    expect(said).toEqual([{ text: '読みかけ' }, { text: '止めます。', point: { index: 3, target: 'screen' } }]);
  });
});
