import type { Turn } from './turn';

// 最後の操作より後に残った、今すぐ続行するという宣言だけを対象にする。
// 質問・引用・条件付きの提案・将来の予定は続行の根拠にしない。
function promisesAction(text: string) {
  const last = text.trim().replace(/[。！!.]+$/, '').split(/[。！？!?\n]|\.\s+/).at(-1)?.trim() ?? '';
  return /^(?:では、?|引き続き|このまま|作業を|もう一度|次に、?)?(?:続けます|進めます|試してみます|再開します)$/u.test(last)
    || /^(?:続けて|もう一度|次に、?)?[\p{Script=Han}\p{Script=Katakana}ー]+してみます$/u.test(last)
    || /^I(?:['’]ll| will) (?:continue|keep going|try again|proceed)(?: now)?$/i.test(last);
}

// 元の依頼の再送や道具の再実行はしない。続行の判断は同じ会話に戻し、
// その判断自体にはこの処理をかけない（宣言だけを繰り返しても循環しない）。
export async function runWithContinuation(run: (turn: Turn) => Promise<unknown>, turn: Turn) {
  if (turn.compact || turn.history) {
    await run(turn);
    return;
  }
  let session: string | null = null;
  let tail = '';
  await run({
    ...turn,
    onSession(id) { session = id; turn.onSession?.(id); },
    delta(text) { tail += text; turn.delta(text); },
    onTool(id, name, phase, detail) {
      if (phase === 'start') tail = '';
      turn.onTool?.(id, name, phase, detail);
    },
    runTool(name, input) { tail = ''; return turn.runTool(name, input); },
  });
  turn.signal.throwIfAborted();
  if (!session || turn.steers?.waiting || !promisesAction(tail)) return;
  const prompt = 'Automatic check, no new user permission. Use the original user’s language. You announced a next step. ' +
    'Only if the original request still requires it and authorizes it, use the next tool now. ' +
    'Never repeat completed actions. If blocked, explain why or ask for the necessary decision. ' +
    'If already done, finish without another promise.';
  await run({
    ...turn, images: [], note: undefined, initialScreen: undefined, steers: undefined,
    // 再開を断られて新しい会話に切り替わった場合は、作業を引き継がせない。
    prompt: 'Do not use tools. Report that the previous session could not be resumed.',
    resume: { id: session, prompt, images: [] },
  });
}
