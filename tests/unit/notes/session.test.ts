// 議事録の録音の 1 回（src/main/notes/session.ts）：文字起こしの状態（stt）を画面へ伝える
import { expect, it, vi } from 'vitest';
import { createSession } from '../../../src/main/notes/session';

it('文字起こしが使えない知らせ（unavailable）で状態が変わり、読めるようになったら元に戻る', () => {
  const engine = { begin: vi.fn(), transcribe: vi.fn(async () => ({ text: '', totalMs: 1 })) };
  const status = vi.fn();
  const session = createSession({
    id: 'n1', language: 'ja', engine: engine as never, system: false,
    hooks: { changed: vi.fn(), partial: vi.fn(), status },
  });
  const onStatus = engine.begin.mock.calls[0][0].onStatus as (s: { status: string; reason?: string }) => void;
  expect(session.state().stt).toBe('on');
  onStatus({ status: 'unavailable', reason: 'infer' });
  expect(session.state().stt).toBe('unavailable');
  expect(status).toHaveBeenCalledTimes(1);
  // 同じ状態の知らせでは呼び直さない
  onStatus({ status: 'unavailable', reason: 'infer' });
  expect(status).toHaveBeenCalledTimes(1);
  onStatus({ status: 'ready' });
  expect(session.state().stt).toBe('on');
  expect(status).toHaveBeenCalledTimes(2);
});
