// 議事録の記録の形と、記録だけを扱う純粋な部品（エコーの重複除去・話者の操作・Markdown・検索）。
// Pleiad（OzEngineJP/pleiad）の core/notetaker/record.mjs（Apache-2.0、commit fa5c77882）から移植し、Albireo のノート（src/shared/notes.ts）の形に合わせた。
// Node・Electron の部品は読まない（単体の試験が直に読む）。
import type { Note, NoteBrief, NoteRow, NoteSpeaker, NoteSummaryItem, NotesSpeakerOp } from '@shared/notes';

export const NOTE_LIMITS = Object.freeze({
  title: 200,
  /** 1 行・1 項目の文字 */
  text: 4000,
  /** 3 時間でおよそ 2,000 行。録音の長さに上限は無いので、丸 1 日を超える会議でも行を落とさない大きさにする */
  rows: 20000,
  speakers: 32,
  speakerName: 60,
  /** 要約の 1 つの節の項目 */
  items: 100,
  cites: 20,
  /** 一覧の行の文 */
  preview: 120,
});
/** 自分の話者のキー（マイクの行の既定） */
export const SELF_KEY = 'me';
/** PC の音の行の既定の話者（相手 A） */
export const THEM_KEY = 'a';
/** マイクの 2 人目からの話者のキーの頭（la＝現地 A、lb＝現地 B …） */
const LOCAL_PREFIX = 'l';

/** 言葉（画面の辞書とは別に、Markdown と AI へ渡す文で使う） */
export const WORDS = {
  ja: { me: '自分', them: '相手', local: '現地', memo: 'メモ', summary: '要約', decisions: '決まったこと', todos: 'やること', topics: '話したこと', transcript: '文字起こし', untitled: '議事録' },
  en: { me: 'Me', them: 'Remote', local: 'Local', memo: 'Memo', summary: 'Summary', decisions: 'Decisions', todos: 'To-dos', topics: 'Topics', transcript: 'Transcript', untitled: 'Meeting notes' },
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

const ECHO_SIMILARITY = 0.6;
const ECHO_SLACK_MS = 1500;
/** マイクの行が PC の音の行の拾い直し（スピーカーから出た相手の声をマイクが拾ったもの）か。時刻が重なり、文字がよく似ている */
const echoOf = (mic: Pick<NoteRow, 'at' | 'end' | 'text'>, system: Pick<NoteRow, 'at' | 'end' | 'text'>): boolean =>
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
    ? { ...note.speakers, [row.speaker]: { label: keyLabel(row.speaker), source: row.source === 'mic' ? 'mic' as const : 'system' as const } }
    : note.speakers;
  return { ...note, speakers, rows: sorted(rows, clipped) };
}

/** 話者のキーの札（a → A、la → A、s27・l27 → 27。自分は ''） */
export function keyLabel(key: string): string {
  if (key === SELF_KEY) return '';
  const letter = /^l?([a-z])$/.exec(key);
  if (letter) return letter[1].toUpperCase();
  return /^[sl](\d+)$/.exec(key)?.[1] ?? key;
}

/**
 * 新しい話者のキー。使っていない最初のもの。
 * PC の音（system）は a, b, c …（z を超えたら s27 …）、マイク（mic）は la, lb …（l27 …）。キーで出どころが分かれ、札（A, B …）は出どころごとに振る
 */
export function freeKey(used: Iterable<string>, source: 'mic' | 'system' = 'system'): string {
  const taken = new Set(used);
  const [head, over] = source === 'mic' ? [LOCAL_PREFIX, LOCAL_PREFIX] : ['', 's'];
  for (let i = 0; i < 26; i++) { const key = head + String.fromCharCode(97 + i); if (!taken.has(key)) return key; }
  for (let i = 27; ; i++) if (!taken.has(over + i)) return over + i;
}

/** 話者の出し方（名前 → 自分 → 現地 A（マイク）・相手 A（PC の音））。言葉は words で替えられる */
export function speakerName(note: Pick<Note, 'speakers' | 'me'>, key: string, words: { me: string; them: string; local: string } = WORDS.ja): string {
  const s = note.speakers[key];
  if (s?.name) return s.name;
  if (key === note.me) return words.me;
  const kind = s?.source === 'mic' ? words.local : words.them;
  return s?.label ? `${kind} ${s.label}` : kind;
}

/** 行にだけ残っている話者のキーから、話者を作り直す（行の出どころで現地か相手かを決める）。行が無ければ null */
function speakerFromRows(note: Pick<Note, 'rows'>, key: string): NoteSpeaker | null {
  const row = key ? note.rows.find(r => r.speaker === key && r.source !== 'memo') : undefined;
  return row ? { label: keyLabel(key), source: row.source === 'mic' ? 'mic' : 'system' } : null;
}

const SPEAKER_KEY = /^[a-z0-9]{1,16}$/;
/** 窓から届いた話者の操作を確かめる（形の違うもの・キーの形でないものは null） */
export function speakerOpOf(raw: unknown): NotesSpeakerOp | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const key = typeof r.key === 'string' && SPEAKER_KEY.test(r.key) ? r.key : null;
  if (!key) return null;
  if (r.op === 'rename') return { op: 'rename', key, name: typeof r.name === 'string' ? r.name : '' };
  if (r.op === 'merge') return typeof r.into === 'string' && SPEAKER_KEY.test(r.into) ? { op: 'merge', key, into: r.into } : null;
  if (r.op === 'me') return { op: 'me', key };
  return null;
}

/** その話者の今の行を、手で確かめた行にする（自動の話者分けで動かさず、その話者の声の土台にする。後から届く行は分け続ける） */
const pin = (rows: NoteRow[], keys: string[]) => rows.map(row => keys.includes(row.speaker) && row.source !== 'memo' && !row.fixed ? { ...row, fixed: true } : row);

/**
 * 話者の操作（そのノートの中だけ）。手で直した話者・行には印（manual・fixed）を付け、自動の話者分けで上書きしない。
 * 操作した時点のその話者の行は fixed にする（話者分けはその行の声をその話者の土台にし、後から届く行は分け続ける）。
 * rename：名前を付ける（空なら既定に戻す）。merge：key の行をすべて into へ移し、key を消す。me：その話者を「自分」にする
 */
export function applySpeakerOp(note: Note, op: NotesSpeakerOp): Note {
  const target = note.speakers[op.key];
  if (!target) return note;
  if (op.op === 'rename') {
    const name = String(op.name ?? '').trim().slice(0, NOTE_LIMITS.speakerName);
    const { name: _old, ...rest } = target;
    const next: NoteSpeaker = name ? { ...rest, name, manual: true } : { ...rest, manual: true };
    return { ...note, speakers: { ...note.speakers, [op.key]: next }, rows: pin(note.rows, [op.key]) };
  }
  if (op.op === 'merge') {
    // まとめる先は、自分・現地（マイク）・相手（PC の音）のどれでもよい。行だけに残っていて話者の表に無いキーも、表に戻してまとめる
    const into = note.speakers[op.into] ?? speakerFromRows(note, op.into);
    if (op.into === op.key || !into) return note;
    const speakers = { ...note.speakers, [op.into]: { ...into, manual: true } };
    delete speakers[op.key];
    const rows = pin(note.rows, [op.key, op.into]).map(row => row.speaker === op.key ? { ...row, speaker: op.into } : row);
    const me = note.me === op.key ? op.into : note.me;
    return { ...note, speakers, rows, me };
  }
  // me：前の自分は札の無い話者にならないよう、同じ出どころの中で空いた札を付ける（マイクなら「現地 B」など）
  if (op.key === note.me) return note;
  const speakers = { ...note.speakers, [op.key]: { ...target, manual: true } };
  const prev = speakers[note.me];
  if (prev && !prev.label) {
    const labels = new Set(Object.entries(speakers).filter(([k, s]) => k !== note.me && s.source === prev.source).map(([, s]) => s.label));
    let n = 0;
    while (labels.has(n < 26 ? String.fromCharCode(65 + n) : String(n + 1))) n++;
    speakers[note.me] = { ...prev, label: n < 26 ? String.fromCharCode(65 + n) : String(n + 1) };
  }
  return { ...note, speakers, me: op.key, rows: pin(note.rows, [op.key]) };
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
    ...note.rows.map(r => `${r.source === 'memo' ? words.memo : speakerName(note, r.speaker, words)}: ${r.text}`),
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
