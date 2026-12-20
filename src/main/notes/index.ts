// 議事録（ノートテイカー。Issue #12）の本体側の入口。録音の 1 回（./session.ts）・ノートの置き場所（./store.ts）・
// ノートの窓（./window.ts）・PC の音（./system-audio.ts）・要約（./summary.ts）・AI の道具をつなぐ。
// ノートはこの PC の中だけに置く（共有・同期はしない）。要約と、AI が notes_read で読むときだけ、文字起こしが接続先の AI に送られる。
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app, dialog, Notification, systemPreferences } from 'electron';
import { NOTES_SILENCE_STOP_MS, NOTES_SUMMARY_PER_NOTE } from '@shared/execution-limits';
import type { Note, NotesStartResult, NotesState, NoteSummaryError } from '@shared/notes';
import { broadcast, handle, sendTo } from '../ipc/handle';
import { loadSettings } from '../store/settings';
import { onVoiceReady, setNotesBusy, voiceEngine, voiceWindow } from '../voice';
import { registerNotesTools } from './tools';
import { applySpeakerOp, briefOf, speakerOpOf, nextRowId, addRow, NOTE_LIMITS, toMarkdown } from './record';
import { createSession, type NotesSession } from './session';
import { silenceStep } from './silence';
import { createNoteStore } from './store';
import { autoSummaryPlan, summarize, summaryBlocker, SummaryFail } from './summary';
import { armSystemAudio, registerSystemAudio, systemAudioSupported } from './system-audio';
import { sharedVoiceprint, type Voiceprint } from './voiceprint';
import { closeNotesWindow, layoutNotesWindow, notesWindow, openNotesWindow, pinNotesWindow } from './window';

export { enableSystemAudioFeatures } from './system-audio';

/** 録音中の状態（経過時間・音の大きさ）を流す間隔（表示の刻み。待ちではない） */
const STATE_TICK_MS = 250;
const MINUTE = 60_000;
/** 録音中のノートをファイルに書くのをまとめる間 */
const SAVE_MS = 1000;

let store: ReturnType<typeof createNoteStore>;
let session: NotesSession | null = null;
let starting = false;
let epoch = 0;
let summarizing: string | null = null;
let voiceprint: Voiceprint | null = null;
let ticker: NodeJS.Timeout | undefined;
let saveTimer: NodeJS.Timeout | undefined;
const summaryCount = new Map<string, number>();
/** 無音の知らせを出した段（0＝出していない。1＝15 分、2＝20 分 …）と、そのときの分 */
let silenceShown = 0, silenceMinutes = 0;

const idleState = (): NotesState => ({ recording: false, paused: false, noteId: null, title: '', elapsedMs: 0, at: Date.now(), level: 0, system: 'off', split: 'off', stt: 'on', summarizing, silence: 0 });
export const notesState = (): NotesState => (session ? { ...session.state(), summarizing, silence: silenceMinutes } : idleState());
const emitState = () => broadcast('notes:state', notesState());

/** OS の通知の言葉（ノートの窓の中の知らせは src/renderer/notes/i18n.notes.ts） */
const NOTICE = {
  ja: {
    warnTitle: '議事録：無音が続いています',
    warn: (m: number, left: number) => `${m} 分間、声が聞こえていません。録音を止めますか？（あと ${left} 分無音が続くと自動で止めます）`,
    stopTitle: '議事録の録音を止めました',
    stop: (m: number) => `${m} 分間、声が聞こえなかったため止めました。ノートは保存してあります。`,
    empty: (m: number) => `${m} 分間、声が聞こえなかったため止めました。発言が無かったので、ノートは残していません。`,
  },
  en: {
    warnTitle: 'Meeting notes: no one is speaking',
    warn: (m: number, left: number) => `No voice for ${m} minutes. Stop recording? (It stops automatically after ${left} more silent minutes.)`,
    stopTitle: 'Meeting notes stopped',
    stop: (m: number) => `Stopped after ${m} minutes without voice. The note has been saved.`,
    empty: (m: number) => `Stopped after ${m} minutes without voice. Nothing was said, so the note was not kept.`,
  },
} as const;

function notify(title: string, body: string) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false });
  n.on('click', () => openNotesWindow(session?.note.id ?? null));
  n.show();
}

/** ノート（録音中ならいまの中身） */
export function getNote(id: string): Note | null {
  if (session && session.note.id === id) return { ...session.note, durationMs: Math.round(session.recordedMs) };
  return store.get(id);
}
export const listNotes = (q = '') => {
  const live = session?.note.id;
  return store.list(q).map(n => briefOf(n.id === live ? getNote(n.id)! : n, n.id === live));
};

function changed(note: Note, now = false) {
  broadcast('notes:changed', { id: note.id, note });
  clearTimeout(saveTimer);
  if (now) { store.save(note); return; }
  saveTimer = setTimeout(() => store.save(session && session.note.id === note.id ? session.note : note), SAVE_MS);
}

/** ノートを直す（録音中なら録音の 1 回にも写す） */
function edit(id: string, fn: (note: Note) => Note): Note | null {
  const note = getNote(id);
  if (!note) return null;
  const next = fn(note);
  if (next === note) return note;
  if (session && session.note.id === id) session.replace(next);
  changed(next, !session || session.note.id !== id);
  return next;
}

function capture(on: boolean, paused = false) {
  const win = voiceWindow();
  if (!win) return;
  const settings = loadSettings();
  sendTo(win, 'notes:capture', { epoch, on, paused, micId: settings.call.micId, system: systemAudioSupported() });
}

async function micAllowed(): Promise<boolean> {
  if (process.platform !== 'darwin') return true;
  if (systemPreferences.getMediaAccessStatus('microphone') === 'granted') return true;
  return systemPreferences.askForMediaAccess('microphone').catch(() => false);
}

export async function startNotes(title?: string): Promise<NotesStartResult> {
  if (session || starting) return { ok: false, reason: 'busy' };
  const engine = voiceEngine();
  if (!engine || !voiceWindow()) return { ok: false, reason: 'stt' };
  starting = true;
  try {
    if (!(await micAllowed())) return { ok: false, reason: 'mic' };
    const settings = loadSettings();
    try { await engine.openStt(settings.lang); } catch { return { ok: false, reason: 'stt' }; }
    // 声の会話の「自分の声だけに反応する」と同じ部品を使う（録音中は声の会話が止まるので、同時には使わない）
    voiceprint ??= sharedVoiceprint();
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const made = createSession({
      id, language: settings.lang, title: title?.slice(0, NOTE_LIMITS.title), engine,
      voiceprint, system: true,
      hooks: {
        changed: note => { if (session === made) changed(note); },
        partial: (source, text) => broadcast('notes:partial', { id, source, text }),
        status: () => { if (session === made) emitState(); },
      },
    });
    session = made;
    silenceShown = 0; silenceMinutes = 0;
    if (!systemAudioSupported()) made.setSystem('unsupported');
    setNotesBusy(true);
    epoch++;
    capture(true);
    changed(made.note, true);
    clearInterval(ticker);
    ticker = setInterval(tick, STATE_TICK_MS);
    emitState();
    return { ok: true, id };
  } finally { starting = false; }
}

/** 録音の長さには上限を置かない。声が届かない時間だけを見て、知らせる・止める（./silence.ts） */
function tick() {
  if (!session) return;
  const silent = session.silentMs;
  const step = silenceStep(silent, silenceShown);
  if (step.kind === 'stop') {
    const id = session.note.id, words = NOTICE[session.note.language];
    void stopNotes().then(() => {
      // 発言が 1 つも無ければ stopNotes がノートを消す。「保存してあります」と言わない
      const kept = !!getNote(id);
      notify(words.stopTitle, kept ? words.stop(step.minutes) : words.empty(step.minutes));
      broadcast('notes:notice', { id, kind: 'silenceStop', minutes: step.minutes, kept });
    });
    return;
  }
  if (step.kind === 'warn') {
    silenceShown = step.step;
    silenceMinutes = step.minutes;
    const words = NOTICE[session.note.language];
    notify(words.warnTitle, words.warn(step.minutes, Math.max(0, Math.ceil((NOTES_SILENCE_STOP_MS - silent) / MINUTE))));
  } else if (silenceShown && silenceStep(silent, 0).kind === 'none') {
    // 声が戻った（または「続ける」と答えた）。知らせを下げて数え直す
    silenceShown = 0; silenceMinutes = 0;
  }
  emitState();
}

/** 無音の知らせに「続ける」と答えた */
export function keepNotes(): NotesState {
  if (session) { session.keepGoing(); silenceShown = 0; silenceMinutes = 0; emitState(); }
  return notesState();
}

export async function stopNotes(): Promise<NotesState> {
  const s = session;
  if (!s) return notesState();
  session = null;
  silenceShown = 0; silenceMinutes = 0;
  epoch++;
  capture(false);
  clearInterval(ticker);
  setNotesBusy(false);
  emitState();
  const note = await s.stop();
  clearTimeout(saveTimer);
  if (!note.rows.length) {
    // 何も録れなかったノートは残さない
    store.delete(note.id);
    broadcast('notes:changed', { id: note.id, note: null });
  } else changed(note, true);
  emitState();
  const plan = note.rows.length ? autoSummaryPlan(note) : 'none';
  if (plan === 'run') void runSummary(note.id);
  return notesState();
}

export function pauseNotes(): NotesState {
  if (session && !session.paused) { session.pause(); capture(true, true); emitState(); }
  return notesState();
}
export function resumeNotes(): NotesState {
  // 新しい epoch で入口を開き直す（止めている間に画面収録が許可されたら、PC の音もここから合流する）
  if (session?.paused) { session.resume(); epoch++; capture(true, false); emitState(); }
  return notesState();
}

async function runSummary(id: string): Promise<{ ok: true } | { ok: false; reason: NoteSummaryError }> {
  if (session?.note.id === id || summarizing) return { ok: false, reason: 'failed' };
  const note = store.get(id);
  if (!note) return { ok: false, reason: 'empty' };
  const count = summaryCount.get(id) ?? 0;
  if (count >= NOTES_SUMMARY_PER_NOTE) return { ok: false, reason: 'limit' };
  const blocker = summaryBlocker(note);
  if (blocker) return { ok: false, reason: blocker };
  summaryCount.set(id, count + 1);
  summarizing = id;
  emitState();
  try {
    const summary = await summarize(note);
    edit(id, n => { const { summaryError: _e, ...rest } = n; return { ...rest, summary }; });
    return { ok: true };
  } catch (error) {
    const reason = error instanceof SummaryFail ? error.reason : 'failed';
    edit(id, n => ({ ...n, summaryError: reason }));
    return { ok: false, reason };
  } finally {
    summarizing = null;
    emitState();
  }
}

function addMemo(id: string, text: string): Note | null {
  const body = text.trim().slice(0, NOTE_LIMITS.text);
  if (!body) return getNote(id);
  return edit(id, note => {
    const at = session && session.note.id === id ? Math.round(session.recordedMs)
      : Math.max(note.durationMs, ...note.rows.map(r => r.end));
    return addRow(note, { id: nextRowId(note), at, end: at, source: 'memo', speaker: '', text: body });
  });
}

const fileName = (title: string) => (title.replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').trim().slice(0, 80) || 'notes') + '.md';

export function registerNotes(): void {
  store = createNoteStore(join(app.getPath('userData'), 'notes'));
  registerSystemAudio(frame => {
    const main = voiceWindow()?.webContents.mainFrame;
    return !!main && !!frame && frame.processId === main.processId && frame.routingId === main.routingId;
  });
  registerNotesTools();
  // 声の隠れ窓が落ちて開き直された・読み込み直されたときは、録音の入口（notes:capture）をもう一度送る。
  // 送らないと、本体の録音は生きたまま時計だけ進み、以降の発言が届かない
  onVoiceReady(() => { if (session) capture(true, session.paused); });
  const fromVoice = (e: Electron.IpcMainInvokeEvent) => { const win = voiceWindow(); return !!win && e.sender === win.webContents; };

  handle('notes:list', req => listNotes(req?.q ?? ''));
  handle('notes:get', ({ id }) => getNote(id));
  handle('notes:state', () => notesState());
  handle('notes:start', req => startNotes(req?.title));
  handle('notes:pause', () => pauseNotes());
  handle('notes:resume', () => resumeNotes());
  handle('notes:stop', () => stopNotes());
  handle('notes:keep', () => keepNotes());
  handle('notes:open', req => { openNotesWindow(req?.id ?? session?.note.id ?? null); });
  handle('notes:rename', ({ id, title }) => {
    const next = title.trim().slice(0, NOTE_LIMITS.title);
    if (!next) return getNote(id);
    const note = edit(id, n => ({ ...n, title: next }));
    if (session?.note.id === id) emitState();
    return note;
  });
  handle('notes:speaker', ({ id, ...raw }) => {
    const op = speakerOpOf(raw);
    return op ? edit(id, note => applySpeakerOp(note, op)) : getNote(id);
  });
  handle('notes:memo', ({ id, text }) => addMemo(id, text));
  handle('notes:summarize', ({ id }) => runSummary(id));
  handle('notes:markdown', ({ id }) => { const note = getNote(id); return note ? toMarkdown(note) : ''; });
  handle('notes:saveMarkdown', async ({ id }) => {
    const note = getNote(id);
    if (!note) return { ok: false };
    const win = notesWindow();
    const options = { defaultPath: fileName(note.title), filters: [{ name: 'Markdown', extensions: ['md'] }] };
    const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (picked.canceled || !picked.filePath) return { ok: false };
    await writeFile(picked.filePath, toMarkdown(note), 'utf8');
    return { ok: true };
  });
  handle('notes:delete', ({ id }) => {
    if (session?.note.id === id) return;
    store.delete(id);
    summaryCount.delete(id);
    broadcast('notes:changed', { id, note: null });
  });
  handle('notes:pin', ({ on }) => pinNotesWindow(on));
  handle('notes:layout', ({ wide }) => layoutNotesWindow(wide));
  handle('notes:close', () => closeNotesWindow());

  handle('notes:frames', (req, e) => {
    if (!fromVoice(e) || req.epoch !== epoch || !session) return;
    session.push(req.mic, req.system, req.level);
  });
  handle('notes:captureState', (req, e) => {
    if (!fromVoice(e) || req.epoch !== epoch || !session) return;
    session.setSystem(req.system);
    emitState();
    // マイクが開けなければ録れない（PC の音だけでは続けない）
    if (req.mic === 'failed') void stopNotes();
  });
  handle('notes:armSystem', (_req, e) => fromVoice(e) && armSystemAudio());

  app.on('before-quit', () => {
    const s = session;
    if (!s) return;
    session = null;
    clearInterval(ticker);
    clearTimeout(saveTimer);
    s.close();
    const note = { ...s.note, endedAt: Date.now(), durationMs: Math.round(s.recordedMs) };
    if (note.rows.length) store.save(note); else store.delete(note.id);
  });
  app.on('will-quit', () => voiceprint?.close());
}
