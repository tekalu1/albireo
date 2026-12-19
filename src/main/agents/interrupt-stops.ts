// 中断で止めたもの（stops）の形と、次の回の始めに AI へ添える文。
//
// 写し元（Pleiad 8310b603c）: core/interrupt-stops.mjs の toolStop・approvalTarget・interruptionNote と、
// 文は web/locales/{ja,en}/agent.json の stops.heading・stops.reason.user / quit・stops.tools・stops.toolItem・stops.footer。
// ［続ける］の文は web/locales/{ja,en}/server.json の resume.prompt.user。
// 添えた文は <albireo-interruption> で囲み、人の発言とは別のブロックにして前に置く（本文は書き換えない。Pleiad と同じ）。
//
// Pleiad と違う所:
//   - Albireo が止めるのは、その回の道具（PC 操作・ブラウザー・シェルなど）だけ。委譲タスク・裏の作業・承認待ちの欄は無いので写していない。
//   - Pleiad は止めたものが無ければ文を添えない（途中までの返事と中断の印は、エージェント自身の記録に残るため）。
//     Albireo の会話の記録は Albireo が持つので、止めたものが無くても「止まった」ことだけは伝える（headingNone）。
//   - 文の末尾（footer）の pleiad_task_status は Albireo に無いので、画面とツールで確かめる、とした。
//   - 秘密を伏せる redactForPeer は無い。対象は 1 行に縮めて切るだけにした。
import type { ChatMessage } from '@shared/agent';

export const INTERRUPTION_TAG = 'albireo-interruption';
const OPEN = `<${INTERRUPTION_TAG}>`, CLOSE = `</${INTERRUPTION_TAG}>`;
/** 対象の要約の長さ（Pleiad の TEXT_MAX と同じ） */
const TEXT_MAX = 200;
/** 道具の名前の長さ（Pleiad の toolStop と同じ） */
const NAME_MAX = 80;

const oneLine = (s: unknown, max = TEXT_MAX) => {
  const line = String(s ?? '').replace(/\s+/g, ' ').trim();
  return line.length > max ? line.slice(0, max) + '…' : line;
};

type Stopped = NonNullable<ChatMessage['stopped']>;

/** 止めた時点で結果が返っていなかった道具（Pleiad の toolStop） */
export function toolStop(name: string, input: unknown): Stopped['tools'][number] {
  return { tool: oneLine(name, NAME_MAX), target: toolTarget(input) };
}

/** 対象の要約。コマンド・パス・URL を優先し、無ければ入力を JSON で（Pleiad の approvalTarget の input の部分） */
function toolTarget(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const record = input as Record<string, unknown>;
  for (const k of ['command', 'file_path', 'path', 'notebook_path', 'url', 'pattern', 'query', 'description', 'target', 'text']) {
    const value = record[k];
    if (typeof value === 'string' && value.trim()) return oneLine(value);
  }
  const json = JSON.stringify(input);
  return json && json !== '{}' ? oneLine(json) : '';
}

const TEXT = {
  ja: {
    heading: '[Albireo 中断の記録]\n前のターンが止まったとき（{reason}）、Albireo は次のものを止めました。これは利用者の発言ではなく、Albireo からのお知らせです。',
    headingNone: '[Albireo 中断の記録]\n前のターンは途中で止まりました（{reason}）。返事は途中までです。これは利用者の発言ではなく、Albireo からのお知らせです。',
    redirect: '[Albireo 中断の記録]\n作業中に利用者が言葉を足したため、Albireo が応答を区切りました。前の頼みが取り消されたかどうかは、追加された言葉から判断してください。',
    background: '裏へ移したコマンド（再実行せず output で確認）',
    reason: { user: '利用者が中断した', quit: 'Albireo を終了するために中断した' },
    tools: '実行中だったので止めたツール（結果は戻りません）:\n',
    footer: '中断前の操作は一部が完了している可能性があります。現在の状態は画面とツールで確かめられます。',
    resume: '続けてください',
  },
  en: {
    heading: '[Albireo interruption record]\nWhen the previous turn stopped ({reason}), Albireo stopped the following. This is a notice from Albireo, not a message from the user.',
    headingNone: '[Albireo interruption record]\nThe previous turn stopped partway ({reason}). The reply is incomplete. This is a notice from Albireo, not a message from the user.',
    redirect: '[Albireo interruption record]\nAlbireo paused the response because the user added a message during the task. Use the added message to decide whether the user cancelled the earlier request.',
    background: 'Background commands (check output before retrying)',
    reason: { user: 'the user stopped it', quit: 'stopped to quit Albireo' },
    tools: 'Tools that were running and were stopped (their results will not come back):\n',
    footer: 'Some operations before the interruption may already be complete. The current state is available from the screen and the tools.',
    resume: 'Please continue.',
  },
} as const;

const toolItem = (x: Stopped['tools'][number], lang: 'ja' | 'en') => {
  const base = `- ${x.tool || '-'}: ${x.target || '-'}`;
  if (!x.jobId) return base;
  return base + (lang === 'en' ? ` (jobId: ${x.jobId}; still running as a background job)` : `（jobId: ${x.jobId}。裏のジョブで実行中）`);
};

/** AI へ添える文（印で囲む）。stopped が無ければ null（Pleiad の interruptionNote） */
export function interruptionNote(lang: 'ja' | 'en', stopped: ChatMessage['stopped']): string | null {
  if (!stopped) return null;
  const t = TEXT[lang] ?? TEXT.ja;
  const tools = stopped.tools ?? [];
  const halted = tools.filter(x => !x.jobId);
  const running = tools.filter(x => x.jobId);
  const sections = halted.length ? [t.tools + halted.map(x => toolItem(x, lang)).join('\n')] : [];
  if (running.length) sections.push(t.background + '\n' + running.map(x => toolItem(x, lang)).join('\n'));
  const source = stopped.source && {
    button: ['停止ボタン', 'stop button'], star: ['星', 'star'], bubble: ['吹き出しの停止ボタン', 'bubble stop button'],
    notice: ['通知の停止ボタン', 'notice stop button'], shortcut: ['停止キー', 'stop shortcut'], escape: ['Esc', 'Escape'],
    voice: ['音声の停止指示', 'spoken stop request'], off: ['オフへの切り替え', 'switched off'],
    agent: ['応答停止の要求', 'agent stop request'], quit: [TEXT.ja.reason.quit, TEXT.en.reason.quit],
  }[stopped.source]?.[lang === 'en' ? 1 : 0];
  if (stopped.shellActive) sections.unshift(lang === 'en'
    ? 'A shell command was in progress. The origin of any click is unknown.'
    : 'シェルの実行中でした。クリックが人の操作か合成入力かは不明です。');
  if (running.length && stopped.reason !== 'redirect') sections.push(t.redirect);
  const heading = stopped.reason === 'redirect' ? t.redirect
    : (halted.length ? t.heading : t.headingNone).replace('{reason}', source ?? t.reason[stopped.reason] ?? t.reason.user);
  const body = [heading, ...sections, t.footer].join('\n\n');
  return `${OPEN}\n${body}\n${CLOSE}\n\n`;
}

/** ［続ける］で送る文（Pleiad の resume.prompt.user） */
export const resumePrompt = (lang: 'ja' | 'en') => (TEXT[lang] ?? TEXT.ja).resume;
