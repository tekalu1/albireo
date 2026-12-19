// 停止の後の回で、状態を変える道具の最初の呼び出しだけを一度保留にする。
// 一覧は「読むだけ」の道具。ここに無い道具は、画面・PC・ブラウザー・シェル・Albireo の状態を変える側として扱う。
export const READ_ONLY_TOOL_NAMES = Object.freeze([
  // 画面と PC の要素を見る
  'screenshot',
  'zoom',
  'list_displays',
  'cursor_position',
  'wait_until',
  'list_granted_applications',
  'computer_windows',
  'computer_elements',
  // シェルとブラウザーの状態を見る
  'output',
  'list',
  'list_downloads',
  // Albireo の中身と作業場所の指示を読む
  'content_list',
  'notes_list',
  'notes_read',
  'load_skill',
  'instructions_for_path',
]);

const READ_ONLY = new Set<string>(READ_ONLY_TOOL_NAMES);
const UTTERANCE_CHARS = 200;

const quote = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > UTTERANCE_CHARS ? line.slice(0, UTTERANCE_CHARS) + '…' : line;
};

/** 最初の状態変更の呼び出しを実行せず、AI へ返す文 */
export function stopResumeRefusal(lang: 'ja' | 'en', tool: string, utterance: string): string {
  const said = quote(utterance);
  return lang === 'en'
    ? `The user stopped the previous task. This tool (${tool}) was not executed. Only call the same tool again if the user's latest message ("${said}") clearly asks for that operation. Otherwise, do not operate; briefly report the current state and wait for instructions.`
    : `直前に利用者が作業を止めました。この道具（${tool}）はまだ実行していません。今の利用者の発言（『${said}』）が操作をはっきり頼んでいるときだけ、同じ道具をもう一度呼んでください。そうでなければ操作せず、今の状態を短く伝えて指示を待ってください。`;
}

export interface StopResumeGuard {
  /** 保留にするときは AI へ返す文。読むだけの道具・2 回目以降は undefined */
  check(tool: string): string | undefined;
}

/** 1 回のターンに付ける見張り。最初の状態変更の呼び出し 1 回だけを止める */
export function createStopResumeGuard(lang: 'ja' | 'en', utterance: string): StopResumeGuard {
  let intercepted = false;
  return {
    check(tool: string) {
      if (intercepted || READ_ONLY.has(tool)) return undefined;
      intercepted = true;
      return stopResumeRefusal(lang, tool, utterance);
    },
  };
}
