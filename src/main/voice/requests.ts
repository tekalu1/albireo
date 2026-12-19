import type { AgentStreamEvent } from '@shared/agent';
import type { sendTurn } from '../agents';
import type { replies } from './reply';
import { isBackchannelOnly } from './backchannel';


/** 声の停止の言葉。文そのものが停止の頼みのときだけ（作業の内容に「止めて」が入る言葉を取り違えない） */
export const isStopUtterance = (text: string) =>
  /^(?:止めて|止めてください|やめて|やめてください|ストップ|stop|stop it|cancel|cancel it)[。.!！\s]*$/i.test(text.trim());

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
      } else if (barge && reply.pending) {
        // 割り込みは、読み上げが鳴っている・これから鳴るときだけ（Pleiad の web/voice/engine.mjs も player.busy() のときだけ）。
        // 今の音だけ止めて、同じ回の読み取り手は残す。何も鳴っていない間の物音で捨てると、作業中の頼みの最後の返事が字幕だけになる
        reply.interrupt();
      }
    },
    discard: resume,
    submit(text: string) {
      // 相づちや笑い声だけには返事をしない（AI に送らず捨てる）。操作中も実行を止めない。
      if (isBackchannelOnly(text) || (operating && /^(?:お願い(?:します)?|please)[。.!！\s]*$/i.test(text.trim()))) {
        resume();
        return false;
      }
      // 作業中の回への言い足しなら、sendTurn が user を流して今の音を止め、読み取り手を作り直す（回は替わらないので、その回の返事は読む）。
      // 保留で止めていた音はそこで捨てられるので、その後に保留だけ解く
      const { turnId } = send({ text, via: 'voice' });
      resume();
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
