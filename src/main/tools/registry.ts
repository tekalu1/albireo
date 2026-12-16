// エージェントの道具の登録所。C・E が registerTool、B が listTools / getTool を使う。
import type { ToolDef } from '@shared/tools';

const tools = new Map<string, ToolDef<any, any>>();

export function registerTool(def: ToolDef<any, any>): void {
  if (!/^[a-z][a-z0-9_]*$/.test(def.name)) throw new Error(`tool name must be snake_case: ${def.name}`);
  if (tools.has(def.name)) throw new Error(`tool already registered: ${def.name}`);
  tools.set(def.name, def);
}

export const listTools = (): ToolDef<any, any>[] => [...tools.values()];
export const getTool = (name: string): ToolDef<any, any> | undefined => tools.get(name);
/** 試験用 */
export const clearTools = (): void => tools.clear();
