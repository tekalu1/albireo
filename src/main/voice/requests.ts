import type { AgentStreamEvent } from '@shared/agent';
import type { sendTurn } from '../agents';
import type { replies } from './reply';
import { joinText } from './turn-hold.mjs';
import { isBackchannelOnly } from './backchannel';

const CONTINUE_MS = 1500;

/** 最初の音から 1.5 秒以内に話し始めたら、確定が後になっても言い足しとして扱う。 */
export function voiceRequests(
  send: typeof sendTurn,
  reply: ReturnType<typeof replies>,
  hold: (on: boolean) => void,
) {
  let pending: { text: string; turnId: string; playedAt?: number } | undefined;
  let held = false;
  let operating: string | undefined;

  function resume() {
    if (held) hold(false);
    held = false;
  }
  function reset() {
    pending = undefined;
    operating = undefined;
    resume();
  }
  function stop() {
    reply.stop();
    reset();
  }

  return {
    reset, stop,
    playback(at = Date.now()) {
      // 二文目以降の読み上げでは期限を延ばさない。
      if (pending) pending.playedAt ??= at;
    },
    start(barge: boolean, startedAt = Date.now()) {
      if (held) return;
      if (pending?.playedAt !== undefined && startedAt - pending.playedAt > CONTINUE_MS) reset();
      if (pending || operating) {
        // 言い足しの認識中は再生・予約済みの音を止める。雑音なら元の答えを再開する。
        held = true;
        hold(true);
      } else if (barge) reply.stop();
    },
    discard: resume,
    caption(text: string) { return joinText(pending?.text ?? '', text); },
    submit(text: string) {
      // 相づちや笑い声だけには返事をしない（AI に送らず捨てる）。操作中も実行を止めない。
      if (isBackchannelOnly(text) || (operating && /^(?:お願い(?:します)?|please)[。.!！\s]*$/i.test(text.trim()))) {
        resume();
        return false;
      }
      if (operating) stop();
      const replaceLast = pending !== undefined;
      if (replaceLast) stop();
      // sendTurn は前の処理を同期的に中断する。そこで届く終了通知は新しい依頼に持ち越さない。
      const { turnId } = send({ text, via: 'voice', replaceLast });
      pending = { text, turnId };
      return true;
    },
    stream(event: AgentStreamEvent) {
      reply.stream(event);
      if (operating && (event.type === 'start' || event.turnId === operating && (event.type === 'end' || event.type === 'error'))) reset();
      if (!pending) return;
      if (event.turnId !== pending.turnId) {
        if (event.type === 'start') reset();
        return;
      }
      // 実行に移った操作は二重に頼まない。短い返事が鳴り終わっても期限は変えない。
      const silent = event.type === 'end' && !reply.queued && pending.playedAt === undefined;
      if (event.type === 'tool' || event.type === 'error' || silent) reset();
      if (event.type === 'tool' && /^(computer|browser)_/.test(event.name)) operating = event.turnId;
    },
  };
}
