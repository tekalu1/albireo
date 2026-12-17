// Albireo: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の core/execution-budget.mjs の代わり。
// 写した部品が使う withElapsed（結果の末尾に経過の 1 行）だけを同じ形で持つ。Albireo は実行の予算の行を付けない（line は null）。
export function withElapsed(result, line) {
  if (!line || !Array.isArray(result?.content)) return result;
  return { ...result, content: [...result.content, { type: 'text', text: line }] };
}
