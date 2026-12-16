import type { AgentStreamEvent } from '@shared/agent';
import type { sendTurn } from '../agents';
import type { replies } from './reply';
import { joinText } from './turn-hold.mjs';

/** 文字の応答が届いても、声が出るまでは人の言い足しを受け付ける。 */
export function voiceRequests(
  send: typeof sendTurn,
  reply: ReturnType<typeof replies>,
  hold: (on: boolean) => void,
) {
  let pending: { text: string; turnId: string } | undefined;
  let held = false;

  function resume() {
    if (held) hold(false);
    held = false;
  }
  function reset() {
    pending = undefined;
    resume();
  }
  function stop() {
    reply.stop();
    reset();
  }

  return {
    reset, stop,
    start(barge: boolean) {
      if (pending) {
        // 認識を待つ間に前の答えが鳴り始めないようにする。雑音なら元の答えを再開する。
        if (!held) hold(true);
        held = true;
      } else if (barge) reply.stop();
    },
    discard: resume,
    caption(text: string) { return joinText(pending?.text ?? '', text); },
    submit(text: string) {
      if (pending) stop();
      // sendTurn は前の処理を同期的に中断する。そこで届く終了通知は新しい依頼に持ち越さない。
      const { turnId } = send({ text, via: 'voice' });
      pending = { text, turnId };
    },
    stream(event: AgentStreamEvent) {
      reply.stream(event);
      if (!pending) return;
      if (event.turnId !== pending.turnId) {
        if (event.type === 'start') reset();
        return;
      }
      // 実行に移った操作は二重に頼まない。合成待ちの返事は再生開始まで残す。
      if (event.type === 'tool' || event.type === 'error' || (event.type === 'end' && !reply.queued)) reset();
    },
  };
}
