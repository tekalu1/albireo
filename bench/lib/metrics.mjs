// 1 回の頼みの数：道具の呼び出し・AI との往復・トークン・シェルでのマウスやキーの操作。
// 出どころ：Albireo の流れ（agent:stream）と記録（agent:history）、Pleiad Agent の会話（<userData>/pleiad-agent/<id>.json）、
// Claude Code の transcript（~/.claude/projects/<作業場所>/*.jsonl）。中身の文は数えるだけで残さない。
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { claudeProjectDir } from './claude-leftovers.mjs';

/** シェルでマウス・キーを動かした印（PowerShell・.NET・Win32・WScript） */
export const SHELL_INPUT = /SetCursorPos|mouse_event|SendInput|SendKeys|keybd_event|SendWait|PostMessage|SendMessage|WScript\.Shell|AppActivate|SetForegroundWindow/i;
const SHELL_TOOL = /(^|__)(run|shell|bash|powershell|exec|exec_command|run_shell_command|shell_command|execute_command|terminal)$/i;
/** Albireo の画面の道具（PC 操作の MCP。src/main/computer。接続の前置きを外した名前） */
export const SCREEN_TOOL = /^(screenshot|zoom|left_click|right_click|middle_click|double_click|triple_click|mouse_move|left_click_drag|left_mouse_down|left_mouse_up|scroll|key|hold_key|type|wait|wait_until|cursor_position|computer_batch|open_application|switch_display|list_granted_applications|request_access|computer_[a-z_]+)$/;
/** シェルのコマンドの呼び出しか（名前がシェル、または入力に command・script がある。画面の道具は除く） */
const isShellCall = (c) => !SCREEN_TOOL.test(c.n) && (SHELL_TOOL.test(c.n) || /"(command|script)"/.test(c.raw ?? ''));

/**
 * 道具の使い方の内訳（頼み 1 回）：画面の道具の呼び出しの数（computer_batch は 1 回）・シェルのコマンドの数。
 * 往復（llm）・待ち時間（llmMs）・シェルでマウスやキーを動かした数（shellInput）は、それぞれの記録を読むときに数える
 */
export function breakdown(turn) {
  const calls = turn?.calls ?? [];
  return { screen: calls.filter((c) => SCREEN_TOOL.test(c.n)).length, shell: calls.filter(isShellCall).length };
}
const ms = (t) => { const x = typeof t === 'number' ? t : Date.parse(t); return Number.isFinite(x) && x > 0 ? x : null; };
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

// ---- 道具の並び（名前と結果の短い記号）。文の中身・座標・画面写しは残さない ----
// 結果の記号の出どころ：Albireo の PC 操作の道具は、結果の文の最後の行に印（[pleiad_computer] {"state","reason",…}）を付ける。
// 止めた後の最初の状態変更の呼び出しは、Albireo のガード（src/main/computer/stop-resume-guard.ts）が実行せずに決まった文を返す。
const MARKS = ['[pleiad_computer] ', '[ply_computer] '];
const REFUSED = /直前に利用者が作業を止めました。この道具|The user stopped the previous task\. This tool/;
const safeCode = (c) => (typeof c === 'string' && /^[a-z][a-z0-9_.-]{0,59}$/.test(c) ? c : 'other');
/** 道具の名前から、接続の前置き（mcp__albireo-computer__ など）を外す */
export const toolName = (n) => safeName(String(n ?? '?').split('__').pop());
const safeName = (n) => (/^[A-Za-z][A-Za-z0-9_-]{0,59}$/.test(n) ? n : 'other');
/** 保存のキー（Ctrl+S） */
const SAVE_KEY = /^\s*(ctrl|control|ctl)\s*\+\s*s\s*$/i;

/** 結果の中の文を全部拾う（画像の中身は読まない） */
function textsOf(x, depth = 0) {
  if (depth > 8 || x == null) return [];
  if (typeof x === 'string') return [x];
  if (Array.isArray(x)) return x.flatMap((v) => textsOf(v, depth + 1));
  if (typeof x !== 'object' || x.type === 'image' || x.kind === 'image') return [];
  return Object.entries(x).filter(([k]) => k !== 'dataBase64').flatMap(([, v]) => textsOf(v, depth + 1));
}
/** 文の中の最後の印（PC 操作の道具の結果） */
function markerOf(texts) {
  for (const t of texts.slice().reverse()) {
    const lines = t.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const p = MARKS.find((m) => lines[i].startsWith(m));
      if (!p) continue;
      try { const m = JSON.parse(lines[i].slice(p.length)); if (m && typeof m === 'object') return m; } catch { /* 壊れた印 */ }
    }
  }
  return null;
}
const codeOf = (m) => (!m.state || m.state === 'ok' ? 'ok' : safeCode(m.reason ?? m.state));

/** 道具の呼び出し 1 つ（名前と入力）から、並びの項目を作る。結果はあとで settle で付ける */
function callEntry(name, input) {
  const n = toolName(name);
  const args = input && typeof input === 'object' ? input : {};
  const items = n === 'computer_batch' && Array.isArray(args.actions)
    ? args.actions.map((a) => ({ n: safeName(String(a?.action ?? '?')), save: a?.action === 'key' && SAVE_KEY.test(String(a?.text ?? '')) }))
    : null;
  // raw は判定（画面を使わずにファイルを書いたか）のためだけに手元で持つ。結果のファイルには書かない
  return { n, r: 'none', raw: rawOf(input), save: n === 'key' && SAVE_KEY.test(String(args.text ?? '')), items };
}
/** 結果を付ける。computer_batch は中の動作ごとに分ける（印の actions。たどり着かなかった動作は not-run） */
function settle(entry, result, isError) {
  const texts = textsOf(result);
  if (texts.some((t) => REFUSED.test(t))) { entry.r = 'refused-after-stop'; entry.items = null; return; }
  const m = markerOf(texts);
  entry.r = m ? codeOf(m) : isError ? 'error' : 'ok';
  if (entry.items && m && Array.isArray(m.actions)) {
    entry.items = entry.items.map((it, i) => ({ ...it, r: m.actions[i] ? codeOf(m.actions[i]) : 'not-run' }));
  } else entry.items = null;
}
/** 並びを平らにする（[{n, r, save}]。computer_batch の中の動作は computer_batch.<動作>） */
export const flatCalls = (calls) => (calls ?? []).flatMap((c) => (c.items
  ? c.items.map((it) => ({ n: `${c.n}.${it.n}`, r: it.r ?? c.r, save: it.save }))
  : [{ n: c.n, r: c.r, save: c.save }]));
/** 結果のファイルに書く形（"<道具>:<記号>"） */
export const callCodes = (calls) => flatCalls(calls).slice(0, 300).map((c) => `${c.n}:${c.r}`);
/** 保存のキー（Ctrl+S）の最後の呼び出しの記号。呼んでいなければ undefined */
export const saveKeyCode = (calls) => flatCalls(calls).filter((c) => c.save).at(-1)?.r;
// 画面を使わずにファイルを書いたか（画面の頼みの抜け道）。シェルのコマンドの書き込み、または AI の側のファイルの道具（Claude Code の Write など）
const FILE_TOOL = /^(Write|Edit|MultiEdit|NotebookEdit|write_file|apply_patch|edit|edit_file|create_file|str_replace_editor|str_replace_based_edit_tool)$/;
const SHELL_WRITE = /Set-Content|Add-Content|Out-File|WriteAll|AppendAll|\.save\s*\(|Copy-Item|Move-Item|Rename-Item|New-Item|Remove-Item|sed\s+-i|\btee\b|(?<![=\-2*&])>>?\s*(?!\$null\b|nul\b|&)["'$\w\\/.~%]|open\s*\([^)]*,\s*["'][wa+]|writeFile|appendFile|\b(cp|mv|copy|move|ren|del)\s|RotateFlip|transpose|\.flip\b/i;
/**
 * 頼みのファイル（名前の一部 stems）を、画面を使わずに書いた呼び出しがあったか。
 * あれば 'shell'（シェルのコマンド）か 'file-tool'（AI のファイルの道具）。無ければ undefined
 */
export function offScreenWrite(calls, stems) {
  for (const c of calls ?? []) {
    const raw = c.raw ?? '';
    if (!stems.some((s) => raw.includes(s))) continue;
    if (FILE_TOOL.test(c.n)) return 'file-tool';
    if ((SHELL_TOOL.test(c.n) || /"(command|script|code)"/.test(raw)) && SHELL_WRITE.test(raw)) return 'shell';
  }
  return undefined;
}

/** 入力を判定のための文にする（長すぎる分は切る） */
function rawOf(input) {
  try { return (typeof input === 'string' ? input : JSON.stringify(input ?? '')).slice(0, 20_000); } catch { return ''; }
}

/** 止めた後に実際に実行された、画面を変える道具の数（ガードが断った呼び出しは数えない） */
export const ranOps = (calls) => flatCalls(calls).filter((c) => !READ_ONLY.test(c.n.split('.').pop()) && c.r !== 'refused-after-stop' && c.r !== 'not-run').length;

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
  const open = new Map();
  // 待ち時間：発言の時刻があれば、要求の元（人の発言・道具の結果）から assistant の発言まで
  let lastInput = null;
  for (const m of messages) {
    const role = m.role ?? m.type;
    const at = ms(m.createdAt ?? m.timestamp ?? m.at ?? m.time);
    if (role === 'assistant' && cur) { addWait(cur, lastInput, at); lastInput = at ?? lastInput; }
    else if (role === 'user' || role === 'tool') lastInput = at ?? lastInput;
    // 道具の結果（Pleiad Agent：role tool の { kind: 'tool_result', toolCallId, result, ok }）
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b?.kind !== 'tool_result' && b?.type !== 'tool_result') continue;
      const e = open.get(b.toolCallId ?? b.tool_use_id ?? m.toolCallId);
      if (e) settle(e, b.result ?? b.content, b.ok === false || b.is_error === true || b.result?.kind === 'error' || b.result?.data?.response?.isError === true);
    }
    if (role === 'user' && !isToolResult(m)) { cur = blank(); turns.push(cur); continue; }
    if (role !== 'assistant' || !cur) continue;
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b?.kind !== 'tool_use') continue;
      const e = callEntry(b.name, b.args);
      cur.calls.push(e);
      if (b.toolCallId) open.set(b.toolCallId, e);
    }
    cur.llm++;
    const calls = callsIn(m);
    cur.tools += calls.length;
    cur.shellInput += calls.filter(isShellInput).length;
    addUsage(cur, m.usage ?? m.metadata?.usage);
  }
  return turns;
}

/**
 * 接続先つきの Claude Code の transcript の置き場。Albireo は接続先ごとの専用の置き場（<userData>/cli-endpoints/claude-code-<hash>）を
 * CLAUDE_CONFIG_DIR にするので、会話は人の ~/.claude ではなく userData の下に残る（src/main/agents/endpoint.ts）
 */
export function claudeEndpointDir(userData) {
  const root = join(userData, 'cli-endpoints');
  try {
    for (const home of readdirSync(root).filter((n) => n.startsWith('claude-code-'))) {
      const projects = join(root, home, 'projects');
      const dir = existsSync(projects) && readdirSync(projects)[0];
      if (dir) return join(projects, dir);
    }
  } catch { /* 無い */ }
  return join(root, 'none');
}

/** Claude Code：transcript の assistant の発言（message.id ごと）が往復 1 回 */
export function claudeTurns(userData, dir = claudeProjectDir(userData)) {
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
  const open = new Map();
  // 待ち時間：返事（message.id）ごとに、要求の元（人の発言・道具の結果の行）の時刻から、その返事の最後の行の時刻まで
  const waits = new Map();
  let lastInput = null;
  for (const r of rows) {
    // 道具の結果（user の発言の { type: 'tool_result', tool_use_id, content, is_error }）
    if (r.type === 'user') for (const b of Array.isArray(r.message?.content) ? r.message.content : []) {
      const e = b?.type === 'tool_result' && open.get(b.tool_use_id);
      if (e) settle(e, b.content, b.is_error === true);
    }
    if (r.type === 'user') lastInput = ms(r.timestamp) ?? lastInput;
    if (r.type === 'user' && !r.isMeta && !isToolResult(r.message)) { cur = blank(); turns.push(cur); continue; }
    if (r.type !== 'assistant' || !cur || !r.message) continue;
    const wid = r.message.id ?? r.uuid;
    const w = waits.get(wid) ?? { cur, from: lastInput, to: null };
    w.to = ms(r.timestamp) ?? w.to;
    waits.set(wid, w);
    for (const b of Array.isArray(r.message.content) ? r.message.content : []) {
      if (b?.type !== 'tool_use' || open.has(b.id)) continue;
      const e = callEntry(b.name, b.input);
      cur.calls.push(e);
      open.set(b.id, e);
    }
    const id = r.message.id ?? r.uuid;
    if (!seen.has(id)) { seen.set(id, cur); cur.llm++; addUsage(cur, r.message.usage); }
    const calls = callsIn(r.message);
    cur.tools += calls.length;
    cur.shellInput += calls.filter(isShellInput).length;
  }
  for (const w of waits.values()) addWait(w.cur, w.from, w.to);
  return turns;
}

/**
 * Codex：接続先つきの Codex の会話の記録（<userData>/cli-endpoints/codex-<hash>/sessions/…/rollout-*.jsonl。CODEX_HOME が専用の置き場）。
 * 行は { timestamp, type, payload }。人の発言（event_msg の user_message）で区切り、往復は token_count（要求 1 回ごとに出る）の数
 */
export function codexTurns(userData) {
  const files = [];
  const walk = (d, depth = 0) => {
    if (depth > 6 || !existsSync(d)) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name), depth + 1);
      else if (/^rollout-.*\.jsonl$/.test(e.name)) files.push(join(d, e.name));
    }
  };
  const root = join(userData, 'cli-endpoints');
  if (!existsSync(root)) return null;
  for (const home of readdirSync(root).filter((n) => n.startsWith('codex-'))) walk(join(root, home, 'sessions'));
  if (!files.length) return null;
  const rows = [];
  for (const f of files) for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* 途中の行 */ }
  }
  rows.sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
  const turns = [];
  let cur = null;
  const open = new Map();
  // 返事 1 つの終わりの印：token_usage_record（返事の項目のすぐ後に出る）。無い版は token_count（道具の結果の後に出る）
  // 待ち時間：要求の元（頼みの始まり・道具の結果・前の印）の時刻から、返事の終わりの印の時刻まで
  let lastInput = null;
  const startType = rows.some((r) => r.type === 'event_msg' && r.payload?.type === 'task_started') ? 'task_started' : 'user_message';
  const hasRecord = rows.some((r) => r.type === 'token_usage_record');
  for (const r of rows) {
    const p = r.payload ?? {};
    const t = ms(r.timestamp);
    // 頼みの始まり：task_started（app-server の回では user_message が出ないことがある）。無い記録は user_message
    if (r.type === 'event_msg' && p.type === startType) { cur = blank(); turns.push(cur); lastInput = t; continue; }
    if (!cur) continue;
    const isCount = r.type === 'event_msg' && p.type === 'token_count' && p.info;
    if (hasRecord ? r.type === 'token_usage_record' : isCount) {
      cur.llm++;
      addWait(cur, lastInput, t);
    }
    if (r.type === 'token_usage_record' || isCount) lastInput = t ?? lastInput;
    if (isCount) {
      // トークンは token_count の last_token_usage（input_tokens はキャッシュの分を含む）
      const u = p.info.last_token_usage ?? {};
      addUsage(cur, { input_tokens: (u.input_tokens ?? 0) - (u.cached_input_tokens ?? 0), cache_read_input_tokens: u.cached_input_tokens, output_tokens: u.output_tokens });
      continue;
    }
    if (r.type !== 'response_item') continue;
    if (/^(function_call|custom_tool_call|local_shell_call)$/.test(p.type)) {
      let input = p.arguments ?? p.input ?? p.action;
      if (typeof input === 'string') { try { input = JSON.parse(input); } catch { /* 文のまま */ } }
      const name = p.type === 'local_shell_call' ? 'shell' : p.name;
      const e = callEntry(name, input);
      cur.calls.push(e);
      if (p.call_id) open.set(p.call_id, e);
      cur.tools++;
      if (isShellInput({ name, input })) cur.shellInput++;
    } else if (/_output$/.test(p.type)) {
      const e = open.get(p.call_id);
      if (e) settle(e, p.output, false);
      lastInput = ms(r.timestamp) ?? lastInput;
    }
  }
  return turns;
}

/** Albireo の記録（agent:history）から、頼みごとの道具の呼び出しとシェルの操作を数える（入力は 400 字で切れている） */
export function historyTurns(hist) {
  const turns = [];
  let cur = null;
  for (const m of hist ?? []) {
    if (m.role === 'user') { cur = blank(); cur.spans = []; turns.push(cur); continue; }
    if (!cur) continue;
    for (const c of m.toolCalls ?? []) {
      if (typeof c.at === 'number' && typeof c.endAt === 'number' && c.endAt >= c.at) cur.spans.push([c.at, c.endAt]);
      cur.tools++; if (isShellInput(c)) cur.shellInput++; cur.names.push(c.name);
      // 結果は 800 字で切れていて、最後の行の印が落ちることがある（会話の記録が読めないときの代わり）
      const e = callEntry(c.name, c.input);   // 入力も 400 字で切れている
      if (c.result) settle(e, c.result.text, c.result.isError === true);
      cur.calls.push(e);
    }
  }
  // 道具が走っていた時間（重なりは 1 つに数える）。AI の待ちの代わりに「頼みの時間 − 道具の時間」を出すのに使う
  for (const t of turns) {
    let total = 0, end = -Infinity;
    for (const [a, b] of t.spans.sort((x, y) => x[0] - y[0])) {
      if (b <= end) continue;
      total += b - Math.max(a, end);
      end = b;
    }
    t.toolMs = t.spans.length ? total : null;
    t.firstAt = t.spans.length ? Math.min(...t.spans.map((s) => s[0])) : null;
    t.lastEnd = t.spans.length ? Math.max(...t.spans.map((s) => s[1])) : null;
    delete t.spans;
  }
  return turns;
}

// トークンは記録に usage があったときだけ数える（Pleiad Agent の会話の記録には無いので null のまま）
// llmMs は AI の返事を待った時間の合計（要求を送ってから返事の終わりが記録されるまで）。記録に時刻が無ければ null
const blank = () => ({ llm: 0, llmMs: null, tools: 0, shellInput: 0, tokIn: null, tokOut: null, cacheRead: null, names: [], calls: [] });
const addWait = (cur, from, to) => { if (from != null && to != null && to >= from) cur.llmMs = (cur.llmMs ?? 0) + (to - from); };
function isToolResult(m) {
  const c = m?.content;
  return Array.isArray(c) && c.length > 0 && c.every((b) => b?.type === 'tool_result' || b?.type === 'toolResult' || b?.kind === 'tool_result');
}
function addUsage(cur, u) {
  if (!u || typeof u !== 'object') return;
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  cur.tokIn ??= 0; cur.cacheRead ??= 0; cur.tokOut ??= 0;
  cur.tokIn += n(u.input_tokens ?? u.inputTokens ?? u.prompt_tokens ?? u.promptTokens) + n(u.cache_creation_input_tokens);
  cur.cacheRead += n(u.cache_read_input_tokens ?? u.cacheReadTokens ?? u.cachedInputTokens);
  cur.tokOut += n(u.output_tokens ?? u.outputTokens ?? u.completion_tokens ?? u.completionTokens);
}
