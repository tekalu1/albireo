// 議事録の記録の形と、記録だけを扱う純粋な部品（エコーの重複除去・話者の操作・Markdown・検索）。
// Pleiad（OzEngineJP/pleiad）の core/notetaker/record.mjs（Apache-2.0）から移植し、Albireo のノート（src/shared/notes.ts）の形に合わせた。
// Node・Electron の部品は読まない（単体の試験が直に読む）。
import type { Note, NoteBrief, NoteRow, NoteSpeaker, NoteSummaryItem, NotesSpeakerOp } from '@shared/notes';

export const NOTE_LIMITS = Object.freeze({
  title: 200,
  /** 1 行・1 項目の文字 */
  text: 4000,
  /** 3 時間でおよそ 2,000 行 */
  rows: 8000,
  speakers: 32,
  speakerName: 60,
  /** 要約の 1 つの節の項目 */
  items: 100,
  cites: 20,
  /** 一覧の行の文 */
  preview: 120,
});
/** これより短い会議は要約しない（中身が足りず、作り話になりやすい） */
export const MIN_SUMMARY_MS = 60_000;
/** 自分の話者のキー（マイクの行の既定） */
export const SELF_KEY = 'me';
/** PC の音の行の既定の話者（相手 A） */
export const THEM_KEY = 'a';

/** 言葉（画面の辞書とは別に、Markdown と AI へ渡す文で使う） */
export const WORDS = {
  ja: { me: '自分', them: '相手', memo: 'メモ', summary: '要約', decisions: '決まったこと', todos: 'やること', topics: '話したこと', transcript: '文字起こし', untitled: '議事録' },
  en: { me: 'Me', them: 'Them', memo: 'Memo', summary: 'Summary', decisions: 'Decisions', todos: 'To-dos', topics: 'Topics', transcript: 'Transcript', untitled: 'Meeting notes' },
} as const;

export function newNote(id: string, language: 'ja' | 'en', startedAt: number, title = ''): Note {
  return {
    v: 1, id, title: title.trim().slice(0, NOTE_LIMITS.title) || defaultTitle(language, startedAt), startedAt, durationMs: 0, language,
    rows: [], speakers: { [SELF_KEY]: { label: '', source: 'mic' } }, me: SELF_KEY,
  };
}

/** 題の既定（「議事録 12/18 10:30」） */
export function defaultTitle(language: 'ja' | 'en', at: number): string {
  const d = new Date(at);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${WORDS[language].untitled} ${d.getMonth() + 1}/${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** 2 文字ずつの重なり（Dice）。0〜1。空白・記号は見ない */
export function similarity(a: string, b: string): number {
  const grams = (text: string) => {
    const plain = String(text).toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const out = new Map<string, number>();
    for (let i = 0; i < plain.length - 1; i++) out.set(plain.slice(i, i + 2), (out.get(plain.slice(i, i + 2)) ?? 0) + 1);
    return out;
  };
  const x = grams(a), y = grams(b);
  let shared = 0, total = 0;
  for (const count of x.values()) total += count;
  for (const count of y.values()) total += count;
  for (const [gram, count] of x) shared += Math.min(count, y.get(gram) ?? 0);
  return total ? (2 * shared) / total : 0;
}

export const ECHO_SIMILARITY = 0.6;
export const ECHO_SLACK_MS = 1500;
/** マイクの行が PC の音の行の拾い直し（スピーカーから出た相手の声をマイクが拾ったもの）か。時刻が重なり、文字がよく似ている */
export const echoOf = (mic: Pick<NoteRow, 'at' | 'end' | 'text'>, system: Pick<NoteRow, 'at' | 'end' | 'text'>): boolean =>
  mic.at <= system.end + ECHO_SLACK_MS && system.at <= mic.end + ECHO_SLACK_MS && similarity(mic.text, system.text) >= ECHO_SIMILARITY;

function sorted(rows: NoteRow[], row: NoteRow): NoteRow[] {
  const at = rows.findIndex(other => other.at > row.at);
  return at < 0 ? [...rows, row] : [...rows.slice(0, at), row, ...rows.slice(at)];
}

/** 次の行の id（r1, r2 …） */
export function nextRowId(note: Pick<Note, 'rows'>): string {
  let n = 0;
  for (const row of note.rows) { const m = /^r(\d+)$/.exec(row.id); if (m) n = Math.max(n, Number(m[1])); }
  return 'r' + (n + 1);
}

/**
 * 行を足す（時刻の順に並べる）。マイクが PC の音を拾い直した行は残さない（後から届いたほうを見て、マイクの側を落とす）。
 * 上限の行数を超えたら足さない。新しいノートを返す（元は変えない）。足さなかったときは同じノートを返す
 */
export function addRow(note: Note, row: NoteRow): Note {
  if (note.rows.length >= NOTE_LIMITS.rows) return note;
  const clipped = { ...row, text: row.text.slice(0, NOTE_LIMITS.text) };
  let rows = note.rows;
  if (row.source === 'mic' && rows.some(other => other.source === 'system' && echoOf(clipped, other))) return note;
  if (row.source === 'system') rows = rows.filter(other => !(other.source === 'mic' && echoOf(other, clipped)));
  const speakers = row.speaker && !note.speakers[row.speaker]
    ? { ...note.speakers, [row.speaker]: { label: labelFor(note, row.speaker), source: row.source === 'mic' ? 'mic' as const : 'system' as const } }
    : note.speakers;
  return { ...note, speakers, rows: sorted(rows, clipped) };
}

/** 話者のキーに付ける札（a → A。キーが英字 1 字でなければ、相手の数 + 1） */
function labelFor(note: Note, key: string): string {
  if (key === SELF_KEY) return '';
  if (/^[a-z]$/.test(key)) return key.toUpperCase();
  return String(Object.values(note.speakers).filter(s => s.label).length + 1);
}

/** 新しい話者のキー（a, b, c …。z を超えたら s27 …）。使っていない最初のもの */
export function freeKey(used: Iterable<string>): string {
  const taken = new Set(used);
  for (let i = 0; i < 26; i++) { const key = String.fromCharCode(97 + i); if (!taken.has(key)) return key; }
  for (let i = 27; ; i++) if (!taken.has('s' + i)) return 's' + i;
}

/** 話者の出し方（名前 → 自分 → 相手 A）。言葉は words で替えられる */
export function speakerName(note: Pick<Note, 'speakers' | 'me'>, key: string, words: { me: string; them: string } = WORDS.ja): string {
  const s = note.speakers[key];
  if (s?.name) return s.name;
  if (key === note.me) return words.me;
  return s?.label ? `${words.them} ${s.label}` : words.them;
}

/**
 * 話者の操作（そのノートの中だけ）。手で直した話者・行には印（manual・fixed）を付け、自動の話者分けで上書きしない。
 * rename：名前を付ける（空なら既定に戻す）。merge：key の行をすべて into へ移し、key を消す。me：その話者を「自分」にする
 */
export function applySpeakerOp(note: Note, op: NotesSpeakerOp): Note {
  const target = note.speakers[op.key];
  if (!target) return note;
  if (op.op === 'rename') {
    const name = String(op.name ?? '').trim().slice(0, NOTE_LIMITS.speakerName);
    const { name: _old, ...rest } = target;
    const next: NoteSpeaker = name ? { ...rest, name, manual: true } : { ...rest, manual: true };
    return { ...note, speakers: { ...note.speakers, [op.key]: next } };
  }
  if (op.op === 'merge') {
    if (op.into === op.key || !note.speakers[op.into]) return note;
    const speakers = { ...note.speakers, [op.into]: { ...note.speakers[op.into], manual: true } };
    delete speakers[op.key];
    const rows = note.rows.map(row => row.speaker === op.key ? { ...row, speaker: op.into, fixed: true } : row);
    const me = note.me === op.key ? op.into : note.me;
    return { ...note, speakers, rows, me };
  }
  // me：前の自分は札の無い相手にならないよう、空いた札を付ける
  if (op.key === note.me) return note;
  const speakers = { ...note.speakers, [op.key]: { ...target, manual: true } };
  const prev = speakers[note.me];
  if (prev && !prev.label) {
    const labels = new Set(Object.values(speakers).map(s => s.label));
    let n = 0;
    while (labels.has(n < 26 ? String.fromCharCode(65 + n) : String(n + 1))) n++;
    speakers[note.me] = { ...prev, label: n < 26 ? String.fromCharCode(65 + n) : String(n + 1) };
  }
  return { ...note, speakers, me: op.key };
}

/** mm:ss（1 時間を超えたら h:mm:ss） */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
}

/** 一覧の 1 行 */
export function briefOf(note: Note, recording: boolean): NoteBrief {
  const preview = note.rows.filter(r => r.text.trim()).slice(0, 3).map(r => r.text.trim()).join(' ').slice(0, NOTE_LIMITS.preview);
  return { id: note.id, title: note.title, startedAt: note.startedAt, durationMs: note.durationMs, recording, hasSummary: !!note.summary, preview };
}

/** 検索に当たるか（題・文字起こし・メモ・要約・話者の名前。大文字小文字を見ない） */
export function matches(note: Note, q: string): boolean {
  const needle = q.trim().toLocaleLowerCase();
  if (!needle) return true;
  const words = WORDS[note.language];
  const parts = [note.title,
    ...note.rows.map(r => `${r.source === 'memo' ? words.memo : speakerName(note, r.speaker, words)} ${r.text}`),
    ...(note.summary ? [...note.summary.decisions, ...note.summary.todos, ...note.summary.topics].map(i => i.text) : [])];
  return parts.some(p => p.toLocaleLowerCase().includes(needle));
}

/** Markdown に書き出す（題・日時・要約・文字起こし。根拠の行は [r12] の印で残す） */
export function toMarkdown(note: Note): string {
  const words = WORDS[note.language];
  const d = new Date(note.startedAt);
  const two = (n: number) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
  const out = [`# ${note.title}`, '', `${date} · ${clock(note.durationMs)}`, ''];
  const at = new Map(note.rows.map(r => [r.id, r.at]));
  const item = (i: NoteSummaryItem) => {
    const refs = i.cites.filter(id => at.has(id)).map(id => clock(at.get(id)!));
    return `- ${i.text}${refs.length ? ` (${refs.join(', ')})` : ''}`;
  };
  if (note.summary) {
    out.push(`## ${words.summary}`, '');
    for (const kind of ['decisions', 'todos', 'topics'] as const) {
      const items = note.summary[kind];
      if (!items.length) continue;
      out.push(`### ${words[kind]}`, '', ...items.map(item), '');
    }
  }
  out.push(`## ${words.transcript}`, '');
  for (const row of note.rows) {
    const who = row.source === 'memo' ? words.memo : speakerName(note, row.speaker, words);
    out.push(`**[${clock(row.at)}] ${who}**: ${row.text.replace(/\n+/g, ' ')}`, '');
  }
  return out.join('\n').replace(/\n+$/, '\n');
}
