// 作業中に声を送り直すと実行中の道具も止まる。短い英語でも命令・質問は通す。
const SHORT_WORDS = 2;
const EN_COMMAND_STARTS = new Set([
  'add', 'accept', 'approve', 'ask', 'attach', 'call', 'cancel', 'capture', 'change', 'check', 'click', 'close', 'complete', 'continue',
  'copy', 'create', 'decline', 'delete', 'do', 'download', 'draft', 'email', 'edit', 'end', 'explain', 'find', 'finish', 'fix', 'give', 'go',
  'install', 'keep', 'leave', 'look', 'make', 'message', 'move', 'mute', 'navigate', 'open', 'paste', 'pause', 'press', 'print', 'put', 'read',
  'record', 'redo', 'reject', 'remove', 'rename', 'reply', 'resume', 'retry', 'review', 'run', 'save', 'schedule', 'scroll', 'search', 'select',
  'send', 'set', 'show', 'start', 'submit', 'summarize', 'switch', 'take', 'tell', 'translate', 'try', 'turn', 'type', 'undo', 'unmute', 'update',
  'back', 'again', 'more', 'faster', 'slower', 'no', 'next', 'repeat', 'skip', 'stop', 'answer', 'refresh', 'restart', 'zoom', 'expand', 'cut', 'upload', 'use', 'write',
]);
const NOISE = /^(?:(?:sounds? of |background )?(?:keyboard |mouse |keys? )?(?:typing|clicks|clicking|clacking|tapping|sounds?|noise)|blank audio|カタカタ|キーボードの音|タイピング音)$/i;

export function isVoiceFragment(text: string): boolean {
  const value = text.trim().replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu, '');
  if (!value || NOISE.test(value)) return true;
  if (/^\s*[\[(].*[\])]\s*[.!]?$/.test(text) && /click|typing|keyboard|noise/i.test(value)) return true;
  if (/[?？]\s*$/.test(text)) return false;
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(value)) {
    return /^(?:.{0,3}[をはがにの]|あの|その|この|えっ?)$/u.test(value);
  }
  const words = value.toLowerCase().replaceAll('\u2019', "'").split(/\s+/);
  if (words.length > SHORT_WORDS) return false;
  if (/^(draft|email|leave|give|make|put|take|tell|use)$/.test(words[0]) && (!words[1] || /^(a|an|the|to)$/.test(words[1]))) return true;
  const verb = words[0] === 'please' ? words[1] : words[0];
  return verb !== "don't" && !EN_COMMAND_STARTS.has(verb);
}
