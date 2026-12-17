// Albireo: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の core/chrome/handoff.mjs（97308092b）の代わり。
// 人への依頼（hand_to_user）の台帳の核だけを写した: 開いている依頼は会話ごとに 1 つ（open）・決着した答えでまだ誰にも返していないもの（unclaimed）・
// 待っている呼び出し（waiters）・待つ 1 回の長さ（sliceMs を超えたら waiting で返し、呼び直すと同じ依頼に戻る）・中断（signal で aborted）。
// Albireo の変更:
// - 人に渡すのはロボットの確認（captcha）だけ（承認済み 2026-12-17 の 04-captcha）。HANDOFF_REASONS は captcha だけにする。
// - Pleiad の承認のカード（askPermission）・Chrome の接続の案内（connect）・PC で操作する（control）・タブの持ち手（holders）は無い。
//   依頼は onAsk で画面（星の吹き出し）に出し、人の［終わった］は answer で決着させる。
// - ターンが終わった後に決着しても「続けてください」は送らない（Albireo の止めるは作業ごと止める。■ で aborted になる）。
export const HANDOFF_REASONS = ['captcha'];

const cleanMessage = value => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text || null;
};

/**
 * @param {object} deps
 * @param deps.turnLive   (sessionId) => この会話のターンが走っているか
 * @param deps.onAsk      (sessionId, { reason, message }) => void。新しい依頼を出した（呼び直しでは呼ばない）
 * @param [deps.onSettle] (sessionId, result) => void。依頼が決着した（resumed・aborted）
 * @param [deps.now]
 */
export function createChromeHandoffs({ turnLive, onAsk, onSettle = () => {}, now = () => new Date() }) {
  const open = new Map();      // sessionId -> Handoff（決着するまで）
  const unclaimed = new Map(); // sessionId -> 決着した答え（ターンの中で、まだ誰にも返していないもの）
  let closed = false;

  /** 決着。待っている hand_to_user があればそこへ答え、無くてターンが走っていれば次の wait のために置く */
  function finish(h, result) {
    if (h.done) return;
    h.done = true;
    if (open.get(h.sessionId) === h) open.delete(h.sessionId);
    if (result.kind === 'resumed' && !h.waiters.size && turnLive(h.sessionId)) unclaimed.set(h.sessionId, result);
    const waiters = [...h.waiters];
    h.waiters.clear();
    for (const waiter of waiters) waiter(result);
    onSettle(h.sessionId, result);
  }

  return {
    /** 人への依頼を出す。開いている依頼があれば新しく出さずにそれを返す（呼び直し）。hand_to_user から */
    ask(sessionId, { reason, message } = {}) {
      if (closed || !sessionId) return null;
      const existing = open.get(sessionId);
      if (existing) return existing;
      // 決着した答えが、まだ誰にも返されていない（呼ぶ前に人が済ませた）。新しく頼まず、wait がその答えを返す
      if (unclaimed.has(sessionId)) return null;
      const kind = HANDOFF_REASONS.includes(reason) ? reason : HANDOFF_REASONS[0];
      const h = { sessionId, reason: kind, message: cleanMessage(message), waiters: new Set(), done: false, startedAt: now().getTime() };
      open.set(sessionId, h);
      onAsk(sessionId, { reason: h.reason, message: h.message });
      return h;
    },

    /**
     * 今の依頼を待つ。{ kind: 'resumed'|'aborted'|'waiting'|'none', at?, url?, title? }。
     * sliceMs で返すときは waiting（吹き出しは残る。呼び直すと同じ依頼に戻る）、signal（ターンの中断）で返すときは aborted
     */
    wait(sessionId, { sliceMs, signal } = {}) {
      const result = unclaimed.get(sessionId);
      if (result) { unclaimed.delete(sessionId); return Promise.resolve(result); }
      const h = open.get(sessionId);
      if (!h || h.done) return Promise.resolve({ kind: 'none' });
      return new Promise(resolve => {
        let timer = null;
        const done = value => {
          clearTimeout(timer);
          signal?.removeEventListener?.('abort', onAbort);
          h.waiters.delete(done);
          resolve(value);
        };
        const onAbort = () => done({ kind: 'aborted' });
        if (signal?.aborted) return resolve({ kind: 'aborted' });
        signal?.addEventListener?.('abort', onAbort, { once: true });
        // 待った長さ（分）は AI へ返す。AI が「まだ待つか」を決める手がかり
        if (sliceMs > 0) timer = setTimeout(() => done({ kind: 'waiting', minutes: Math.max(1, Math.round((now().getTime() - h.startedAt) / 60_000)) }), sliceMs);
        h.waiters.add(done);
      });
    },

    /** 人が［終わった］を押した（Pleiad の「AI に戻す」）。url・title は今のページ（AI への結果に添える） */
    answer(sessionId, { url = null, title = null } = {}) {
      const h = open.get(sessionId);
      if (!h) return false;
      finish(h, { kind: 'resumed', at: now().toISOString(), url, title });
      return true;
    },

    /** ターンの始まり・終わり。終わりでは置いた答えを捨てる */
    turnChanged(sessionId, live) {
      if (!live) unclaimed.delete(sessionId);
    },

    /** 止めた（■・止めるキー）。開いている依頼は中断として片付ける */
    forget(sessionId) {
      unclaimed.delete(sessionId);
      const h = open.get(sessionId);
      if (h) finish(h, { kind: 'aborted' });
    },

    /** 今、開いている依頼の中身（試験・診断用） */
    current(sessionId) { const h = open.get(sessionId); return h ? { reason: h.reason, message: h.message } : null; },

    close() {
      closed = true;
      for (const h of [...open.values()]) finish(h, { kind: 'aborted' });
      open.clear();
      unclaimed.clear();
    },
  };
}
