// エージェントに渡す道具（tool）の決まり。単位 C（PC 操作）・E（コンテンツの窓）が道具を登録し、単位 B（エージェント）が使う。
// 登録の場所は本体の src/main/tools/registry.ts（親が作った。中身は変えずに registerTool を呼ぶだけ）。

export interface ToolDef<I = unknown, O = unknown> {
  /** 小文字と _ だけ。頭に単位の場所を付ける（computer_click・content_open など） */
  name: string;
  description: string;
  /** JSON Schema（OpenAI の function calling と MCP の両方でそのまま使える形） */
  inputSchema: Record<string, unknown>;
  /** 本体で走る。返す値は文字列か、画像を含む場合は parts */
  run(input: I, ctx: ToolContext): Promise<O>;
}

export interface ToolContext {
  turnId: string;
  signal: AbortSignal;
  /** 全体の状態を変える（キャラ・場所の札） */
  setWhere(where: 'browser' | 'app' | 'mouse' | null): void;
}

export type ToolResult = string | {
  parts: ({ type: 'text'; text: string } | { type: 'image'; mime: string; base64: string })[];
  /** MCP の isError。道具が動かなかった・確かめられなかったとき true */
  isError?: boolean;
};
