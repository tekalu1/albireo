// Albireo: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の core/context-session.mjs の
// nativeInstructionEntries を写したもの。エージェントの読み込み元で指示だけを取り出す。
import { scanContext } from './context-scan.mjs';

/**
 * cwd に効く指示の一覧。source は 'claude' か 'codex'。
 * conditional（paths 付き rule）と shadowed は最初の指示に入れない（Pleiad と同じ）。
 */
export async function nativeInstructionEntries(cwd, source, scanOptions = {}) {
  const scan = await scanContext({ cwd, contextSource: source }, scanOptions);
  const entries = scan.entries.filter(e =>
    e.kind === 'instruction' && e.status !== 'excluded' && e.status !== 'shadowed' && e.status !== 'conditional');
  return { entries, scan };
}
