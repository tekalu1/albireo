// 結果のファイル（bench/results/<版>.jsonl）が、決まった項目と形だけかを見る（画面写し・文・パス・ユーザー名・鍵を入れない）。
import { existsSync, readFileSync } from 'node:fs';

/** 1 行ずつ、決まった項目と形だけかを見る。問題があればその説明を返す */
export function checkResults(file) {
  if (!existsSync(file)) return 'no results file';
  const NUM = new Set(['rep', 'ms', 'tools', 'llm', 'tokIn', 'tokOut', 'cacheRead', 'shellInput', 'newFiles', 'stopMs', 'afterTools', 'afterOps', 'afterRun', 'llmAfter', 'screen', 'shell', 'llmMs', 'headMs', 'tailMs']);
  // 道具の並び："<道具>:<結果の記号>"（computer_batch の中は computer_batch.<動作>）。記号は Albireo が返す理由の記号そのもの
  // （Albireo の手元の道具の理由は「errors.invalid」のように `.` を含むことがある。0.1.28 から other に丸めずに残す）
  const CALL = /^[A-Za-z][A-Za-z0-9_-]{0,59}(\.[A-Za-z][A-Za-z0-9_-]{0,59})?:[a-z][a-z0-9_.-]{0,59}$/;
  const RESULT = /^[a-z][a-z0-9_.-]{0,59}$/;
  const BOOL = new Set(['ok', 'side', 'timeout', 'replied']);
  const CODE = new Set(['model', 'task', 'mode', 'why', 'sideWhy', 'skipped']);
  for (const [i, line] of readFileSync(file, 'utf8').split('\n').filter(Boolean).entries()) {
    let r;
    try { r = JSON.parse(line); } catch { return `line ${i + 1}: not JSON`; }
    for (const [k, val] of Object.entries(r)) {
      if (k === 'v') { if (!/^\d+\.\d+\.\d+(-[a-z]+\.\d+)?$/.test(val)) return `line ${i + 1}: v`; continue; }
      if (NUM.has(k)) { if (val !== null && typeof val !== 'number') return `line ${i + 1}: ${k}`; continue; }
      if (BOOL.has(k)) { if (typeof val !== 'boolean') return `line ${i + 1}: ${k}`; continue; }
      if (CODE.has(k)) { if (typeof val !== 'string' || !/^[a-z0-9-]{1,40}$/.test(val)) return `line ${i + 1}: ${k}`; continue; }
      if (k === 'calls' || k === 'callsAfter') { if (!Array.isArray(val) || val.length > 300 || !val.every((c) => typeof c === 'string' && CALL.test(c))) return `line ${i + 1}: ${k}`; continue; }
      if (k === 'saveKey') { if (typeof val !== 'string' || !RESULT.test(val)) return `line ${i + 1}: ${k}`; continue; }
      if (k === 'error') { if (typeof val !== 'string' || /[A-Za-z]:\\|\/Users\/|@|sk-|fw_/.test(val) || val.length > 120) return `line ${i + 1}: error`; continue; }
      return `line ${i + 1}: unknown key ${k}`;
    }
  }
  return null;
}
