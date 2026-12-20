import { createHash } from 'node:crypto';
import { LOCKING } from '../../pleiad/core/computer-use/tools.mjs';
import { captureScreen } from '../computer';
import { toolParts, type Part, type ToolExecution } from './turn';

const captureFailure = 'Screen capture failed. Any image shown is from before this action.';
export const screenAction = (name: string) => LOCKING.has(name) || name === 'computer_click' || name === 'computer_type' || name === 'computer_paste';

// 続きの回との比較には画像そのものを残さない。操作の説明は毎回違うので比較から外す。
let previous: { sessionId: string; digest: string } | undefined;

export function describeScreen(parts: Part[], sessionId: string): Part[] {
  const image = parts.findLast(p => p.type === 'image');
  if (!image) return [{ type: 'text', text: captureFailure }];
  const digest = createHash('sha256').update(image.base64).digest('hex');
  const unchanged = previous?.sessionId === sessionId && previous.digest === digest;
  previous = { sessionId, digest };
  return unchanged ? [...parts, { type: 'text', text: 'Screen unchanged since the last action.' }] : parts;
}

export async function afterAction(name: string, input: unknown, result: ToolExecution, signal: AbortSignal, sessionId: string) {
  const actions = (input as { actions?: unknown } | null)?.actions;
  const batch = name === 'computer_batch';
  const last = batch && Array.isArray(actions) ? actions.at(-1)?.action : name;
  // 一括操作の途中の画像は、その後の操作を反映していない。
  const finalShot = (last === 'screenshot' || last === 'zoom') && (!batch || !result.isError);
  if ((!batch || finalShot) && result.parts.some(p => p.type === 'image')) {
    return { ...result, parts: describeScreen(result.parts, sessionId) };
  }
  if (!batch && finalShot) return result;
  const text = result.parts.filter(p => p.type === 'text');
  const shot = finalShot ? undefined : await captureScreen(signal).catch(() => undefined);
  signal.throwIfAborted();
  return { ...result, parts: [...text, ...describeScreen(shot ? toolParts(shot) : [], sessionId)] };
}
