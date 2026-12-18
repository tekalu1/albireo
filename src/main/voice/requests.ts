import type { AgentStreamEvent } from '@shared/agent';
import type { sendTurn } from '../agents';
import type { replies } from './reply';
import { isBackchannelOnly } from './backchannel';

/**
 * 確定した声は 1 件ずつ独立した頼みとして送る（Pleiad の web/voice と同じ）。
 * 前の返事を待っている間の発話を「言い直し」にまとめて前の回を止めると、
 * 返事が遅いときに利用者が言い足すたび実行中の回だけが消え、何を言っても返事が返らない状態に落ちる。
 */
export function voiceRequests(
  send: typeof sendTurn,
  reply: ReturnType<typeof replies>,
  hold: (on: boolean) => void,
) {
  let voiceTurn: string | undefined;
  let held = false;
  let operating: string | undefined;

  function resume() {
    if (held) hold(false);
    held = false;
  }
  function reset() {
    voiceTurn = undefined;
    operating = undefined;
    resume();
  }
  function stop() {
    reply.stop();
    reset();
  }

  return {
    reset, stop,
    start(barge: boolean) {
      if (held) return;
      if (operating) {
        // 操作の確認中に聞こえた雑音なら、止めた読み上げを再開できるよう保留にする。
        held = true;
        hold(true);
      } else if (barge) reply.stop();
    },
    discard: resume,
    submit(text: string) {
      // 相づちや笑い声だけには返事をしない（AI に送らず捨てる）。操作中も実行を止めない。
      if (isBackchannelOnly(text) || (operating && /^(?:お願い(?:します)?|please)[。.!！\s]*$/i.test(text.trim()))) {
        resume();
        return false;
      }
      if (operating) stop();
      const { turnId } = send({ text, via: 'voice' });
      voiceTurn = turnId;
      return true;
    },
    stream(event: AgentStreamEvent) {
      reply.stream(event);
      if (operating && (event.type === 'start' || event.turnId === operating && (event.type === 'end' || event.type === 'error'))) reset();
      if (!voiceTurn) return;
      if (event.turnId !== voiceTurn) {
        if (event.type === 'start') voiceTurn = undefined;
        return;
      }
      if (event.type === 'tool' && /^(computer|browser)_/.test(event.name)) operating = event.turnId;
      if (event.type === 'error' || event.type === 'end') voiceTurn = undefined;
    },
  };
}
