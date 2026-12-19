import type { ToolResult } from '@shared/tools';

/** AI に失敗として返す道具の結果（MCP の isError に写る） */
export const toolFailure = (text: string): ToolResult => ({
  parts: [{ type: 'text', text }],
  isError: true,
});

/** 道具の結果の文字列（画像だけなら空） */
export const toolResultText = (result: ToolResult): string =>
  typeof result === 'string' ? result : result.parts.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n');
