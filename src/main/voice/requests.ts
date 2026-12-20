import type { AgentStreamEvent } from '@shared/agent';
import type { sendTurn } from '../agents';
import type { replies } from './reply';
import { isBackchannelOnly } from './backchannel';
import { isVoiceFragment } from './interruption';
import { isStopWord } from './self-voice';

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
  // 返事の読み上げを一時停止している（声が入った。本人の頼みと決まるまでは取り消さない）
  let heldReply = false;
  let operating: string | undefined;
  // 本体の頼みが走っている（agent:stream の start から end・error まで）
  let working = false;

  function resume() {
    if (held) hold(false);
    held = false;
    heldReply = false;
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
  /** 声を止めている間も、頼みが走っているかだけは追う（端の end・error を取りこぼして working が残らないように） */
  function track(event: AgentStreamEvent) {
    if (event.type === 'start') working = true;
    if (event.type === 'end' || event.type === 'error') working = false;
  }

  return {
    reset, stop, track,
    /** 送った頼みの回（覚えた声の合わせ直しで、その回が最後まで動いたかを見る） */
    get turn() { return voiceTurn; },
    /**
     * 人の声が入った。読み上げ・操作の確認の音は一時停止にとどめる（取り消さない）。
     * 雑音・相づち・ほかの人の声なら discard で止めた所から再開し、本人の頼みと決まったら submit で正式に割り込む
     */
    hold(barge: boolean) {
      if (held) return;
      if (operating) {
        // 操作の確認中に聞こえた雑音なら、止めた読み上げを再開できるよう保留にする。
        held = true;
        hold(true);
      } else if (barge && reply.pending) {
        // 割り込みは、読み上げが鳴っている・これから鳴るときだけ（Pleiad の web/voice/engine.mjs も player.busy() のときだけ）
        held = true;
        heldReply = true;
        hold(true);
      }
    },
    discard: resume,
    submit(text: string) {
      // 読み上げ中の「止めて」「待って」は、その場で読み上げを止める。作業中でなければ AI には送らない（作業中は、これまでどおり指示として送る）
      const stopWord = isStopWord(text);
      if (stopWord && (heldReply || reply.pending)) {
        reply.interrupt();
        resume();
        if (!working) return false;
      }
      // 相づちや笑い声、作業中の切れ端は送らず、保留していた読み上げを再開する。
      if (isBackchannelOnly(text) || ((working || operating) && !stopWord && isVoiceFragment(text))
        || (operating && /^(?:お願い(?:します)?|please)[。.!！\s]*$/i.test(text.trim()))) {
        resume();
        return false;
      }
      // 本人の頼みと決まった。一時停止していた読み上げは、ここで正式に止める。
      // 今の音だけ止めて、同じ回の読み取り手は残す（何も鳴っていない間の物音で捨てると、作業中の頼みの最後の返事が字幕だけになる）
      if (heldReply) reply.interrupt();
      // 作業中の回への言い足しなら、sendTurn が user を流して今の音を止め、読み取り手を作り直す（回は替わらないので、その回の返事は読む）。
      // 保留で止めていた音はそこで捨てられるので、その後に保留だけ解く
      const { turnId } = send({ text, via: 'voice' });
      resume();
      voiceTurn = turnId;
      return true;
    },
    stream(event: AgentStreamEvent) {
      track(event);
      reply.stream(event);
      if (operating && (event.type === 'start' || event.turnId === operating && (event.type === 'end' || event.type === 'error'))) reset();
      // 道具の名前は computer_batch・left_click・run・hand_to_user などさまざま（computer_* だけではない）。道具が走る回を操作中とする
      // （文字で頼んだ回の読み上げ・操作も同じ。声で送った回に限らない）
      if (event.type === 'tool' && event.phase === 'start') operating = event.turnId;
      if (!voiceTurn) return;
      if (event.turnId !== voiceTurn) {
        if (event.type === 'start') voiceTurn = undefined;
        return;
      }
      if (event.type === 'error' || event.type === 'end') voiceTurn = undefined;
    },
  };
}
