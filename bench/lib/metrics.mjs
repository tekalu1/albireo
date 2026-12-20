// 1 回の頼みの数：道具の呼び出し・AI との往復・トークン・シェルでのマウスやキーの操作。
// 出どころ：Albireo の流れ（agent:stream）と記録（agent:history）、Pleiad Agent の会話（<userData>/pleiad-agent/<id>.json）、
// Claude Code の transcript（~/.claude/projects/<作業場所>/*.jsonl）。中身の文は数えるだけで残さない。
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** シェルでマウス・キーを動かした印（PowerShell・.NET・Win32・WScript） */
export const SHELL_INPUT = /SetCursorPos|mouse_event|SendInput|SendKeys|keybd_event|SendWait|PostMessage|SendMessage|WScript\.Shell|AppActivate|SetForegroundWindow/i;
const SHELL_TOOL = /(^|__)(run|shell|bash|powershell|exec|run_shell_command|shell_command|execute_command|terminal)$/i;
/** 画面を読むだけの道具（止めた後に呼んでも画面は変わらない） */
export const READ_ONLY = /(^|__)(screenshot|zoom|wait|wait_until|cursor_position|computer_windows|computer_elements|list_[a-z_]+|read_[a-z_]+|get_[a-z_]+|Read|Glob|Grep|LS|ToolSearch|TodoWrite)$/i;

/** 流れから道具の始まりを数える（名前の並び） */
export const toolStarts = (events) => events.filter((e) => e.type === 'tool' && e.phase === 'start').map((e) => e.name);

/** 道具の呼び出し（{name, input}）を、どんな形の会話の記録からでも拾う */
function callsIn(msg) {
  const out = [];
  const add = (name, input) => { if (typeof name === 'string' && name) out.push({ name, input }); };
  for (const k of ['toolCalls', 'tool_calls']) for (const c of Array.isArray(msg?.[k]) ? msg[k] : []) add(c.name ?? c.function?.name ?? c.toolName, c.input ?? c.args ?? c.arguments ?? c.function?.arguments);
  const content = msg?.content ?? msg?.message?.content;
  for (const b of Array.isArray(content) ? content : []) if (b && /tool_use|toolCall|tool-call|function_call/.test(String(b.type))) add(b.name ?? b.toolName, b.input ?? b.args ?? b.arguments);
  return out;
}
const isShellInput = (c) => {
  const s = typeof c.input === 'string' ? c.input : JSON.stringify(c.input ?? '');
  return (SHELL_TOOL.test(c.name) || /"command"|"script"/.test(s)) && SHELL_INPUT.test(s);
};

/**
 * 人の発言ごとに区切った数（[{llm, tools, shellInput, tokIn, tokOut, cacheRead}]）。
 * Pleiad Agent：role が assistant の発言 1 つが AI との往復 1 回。
 */
export function pleiadTurns(userData) {
  let native;
  try { native = JSON.parse(readFileSync(join(userData, 'native-session.json'), 'utf8')); } catch { return null; }
  const f = join(userData, 'pleiad-agent', `${native.id}.json`);
  if (!existsSync(f)) return null;
  let data;
  try { data = JSON.parse(readFileSync(f, 'utf8')); } catch { return null; }
  const messages = Array.isArray(data) ? data : (data.messages ?? data.snapshot?.messages ?? []);
  const turns = [];
  let cur = null;
  for (const m of messages) {
    const role = m.role ?? m.type;
    if (role === 'user' && !isToolResult(m)) { cur = blank(); turns.push(cur); continue; }
    if (role !== 'assistant' || !cur) continue;
    cur.llm++;
    const calls = callsIn(m);
    cur.tools += calls.length;
    cur.shellInput += calls.filter(isShellInput).length;
    addUsage(cur, m.usage ?? m.metadata?.usage);
  }
  return turns;
}

/** Claude Code：transcript の assistant の発言（message.id ごと）が往復 1 回 */
export function claudeTurns(userData) {
  const dir = claudeProjectDir(userData);
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((n) => n.endsWith('.jsonl'));
  const turns = [];
  let cur = null;
  const rows = [];
  for (const n of files) for (const line of readFileSync(join(dir, n), 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* 途中の行 */ }
  }
  rows.sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
  const seen = new Map();
  for (const r of rows) {
    if (r.type === 'user' && !r.isMeta && !isToolResult(r.message)) { cur = blank(); turns.push(cur); continue; }
    if (r.type !== 'assistant' || !cur || !r.message) continue;
    const id = r.message.id ?? r.uuid;
    if (!seen.has(id)) { seen.set(id, cur); cur.llm++; addUsage(cur, r.message.usage); }
    const calls = callsIn(r.message);
    cur.tools += calls.length;
    cur.shellInput += calls.filter(isShellInput).length;
  }
  return turns;
}

/** Claude Code の会話の置き場（作業場所の文字を - に替えた名前） */
export const claudeProjectDir = (userData) => join(homedir(), '.claude', 'projects', join(userData, 'agent-work').replace(/[^a-zA-Z0-9]/g, '-'));
export const removeClaudeProject = (userData) => rmSync(claudeProjectDir(userData), { recursive: true, force: true });

/** Albireo の記録（agent:history）から、頼みごとの道具の呼び出しとシェルの操作を数える（入力は 400 字で切れている） */
export function historyTurns(hist) {
  const turns = [];
  let cur = null;
  for (const m of hist ?? []) {
    if (m.role === 'user') { cur = blank(); turns.push(cur); continue; }
    if (!cur) continue;
    for (const c of m.toolCalls ?? []) { cur.tools++; if (isShellInput(c)) cur.shellInput++; cur.names.push(c.name); }
  }
  return turns;
}

// トークンは記録に usage があったときだけ数える（Pleiad Agent の会話の記録には無いので null のまま）
const blank = () => ({ llm: 0, tools: 0, shellInput: 0, tokIn: null, tokOut: null, cacheRead: null, names: [] });
function isToolResult(m) {
  const c = m?.content;
  return Array.isArray(c) && c.length > 0 && c.every((b) => b?.type === 'tool_result' || b?.type === 'toolResult');
}
function addUsage(cur, u) {
  if (!u || typeof u !== 'object') return;
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  cur.tokIn ??= 0; cur.cacheRead ??= 0; cur.tokOut ??= 0;
  cur.tokIn += n(u.input_tokens ?? u.inputTokens ?? u.prompt_tokens ?? u.promptTokens) + n(u.cache_creation_input_tokens);
  cur.cacheRead += n(u.cache_read_input_tokens ?? u.cacheReadTokens ?? u.cachedInputTokens);
  cur.tokOut += n(u.output_tokens ?? u.outputTokens ?? u.completion_tokens ?? u.completionTokens);
}
