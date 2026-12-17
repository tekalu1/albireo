// LLM 後補正の制御（先読みつき）。listen() から呼ばれる。
// 話し終わりの無音待ちの間に、最後の途中結果を先に LLM に投げておく（先読み）。
//   - 無音が afterMs 続いたら、その時点の途中結果を直し始める
//   - 声が戻る・途中結果が変わったら中止する（無駄呼びとして数える）
//   - 確定した文が先読みした文と同じなら、先読みの結果をそのまま使う
//   - 違えば確定後に呼び直す。失敗・時間切れ・中止なら生の文のまま

export const SPECULATE_AFTER_MS = 350;   // 無音がこれだけ続いたら先読みを始める（短い詰まりでは呼ばない）

/**
 * @param {{ correct: (text: string, opts?: { signal?: AbortSignal }) => Promise<{ text: string }>, afterMs?: number }} config
 */
export function createCorrector({ correct, afterMs = SPECULATE_AFTER_MS }) {
  let partial = null;       // { utt, text } いまの発話の最後の途中結果
  let silenceMs = 0;        // 最後に声があってからの無音の長さ
  let spec = null;          // { utt, text, controller, promise, result }
  let closed = false;
  const stats = { fired: 0, wasted: 0, reused: 0, direct: 0 };

  function cancelSpec() {
    if (!spec) return;
    stats.wasted++;
    try { spec.controller.abort(); } catch { /* 既に終わっている */ }
    spec = null;
  }

  function fire() {
    if (closed || spec || !partial || !partial.text.trim()) return;
    const { utt, text } = partial;
    const controller = new AbortController();
    const s = { utt, text, controller, result: null };
    // 呼び出しはその場で始める（microtask を挟まず、先読みの時計を遅らせない）
    let pending;
    try { pending = Promise.resolve(correct(text, { signal: controller.signal })); }
    catch (error) { pending = Promise.reject(error); }
    s.promise = pending.then(r => { s.result = r; }, () => { s.result = { text, raw: text, changed: false, accepted: false, reason: 'error' }; });
    spec = s;
    stats.fired++;
  }

  return {
    get stats() { return { ...stats }; },
    /** 声があったフレーム */
    voice() {
      silenceMs = 0;
      cancelSpec();
    },
    /** 無音のフレーム（長さ ms） */
    silence(ms) {
      silenceMs += ms;
      if (silenceMs >= afterMs && !spec) fire();
    },
    /** 途中結果が届いた */
    partial(utt, text) {
      const t = String(text ?? '');
      if (partial && partial.utt === utt && partial.text === t) return;
      partial = { utt, text: t };
      if (spec && (spec.utt !== utt || spec.text.trim() !== t.trim())) cancelSpec();
      if (silenceMs >= afterMs && !spec) fire();
    },
    /** 確定した文を直す（先読みの結果が使えれば使う）。戻り値は最終テキスト */
    async final(utt, raw) {
      const text = String(raw ?? '');
      let result = null;
      const s = spec;
      if (s && s.utt === utt && s.text.trim() === text.trim()) {
        await s.promise;
        if (s.result) { result = s.result; stats.reused++; spec = null; }
      } else if (s) {
        cancelSpec();
      }
      partial = null;
      if (!result) {
        if (closed || !text.trim()) return text;
        stats.direct++;
        result = await correct(text, {});
      }
      return result?.text ?? text;
    },
    /** その発話を捨てた（雑音・失敗・中止） */
    cancel(utt) {
      if (partial && (utt === undefined || partial.utt === utt)) partial = null;
      if (spec && (utt === undefined || spec.utt === utt)) cancelSpec();
    },
    close() {
      closed = true;
      cancelSpec();
      partial = null;
    },
  };
}
