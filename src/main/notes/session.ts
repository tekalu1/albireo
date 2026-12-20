// 議事録の録音の 1 回。Pleiad（OzEngineJP/pleiad）の core/voice/notes-session.mjs（Apache-2.0、commit fa5c77882）から移植し、
// Albireo の窓の構成（録音は声の隠れ窓、文字起こしは声と同じ部品、ノートはこの PC のファイル）に合わせた。
// - マイクと PC の音を別々に文字起こしする（2 本の読み直しは共有のモデルで直列に処理される）
// - 確定した行はノートに足し（マイクが PC の音を拾い直した行は落とす）、話している途中の文は notes:partial で流す
// - 話者分けが使えれば、行の音から声の特徴を取り（子プロセス）、マイクの行を自分・現地 A・B …、PC の音の行を相手 A・B … に分け直す（録っている間も。
//   会議室に何人もいて、オンラインの相手もいる会議のため、マイクも分ける）
// - 声（話し始め・途中の文・確定した行）が最後に届いた時刻を覚え、無音の長さ（silentMs）を出す（無音の知らせと自動の停止は ./index.ts）
// - 録音中は声の会話を止める（マイクを文字起こしに使う。文字の会話はそのまま）
import type { Lang } from '@shared/settings';
import type { Note, NoteRow, NotesState, SplitState, SystemAudio } from '@shared/notes';
import { createTranscriber, DEFAULT_CUT } from '../voice/stt.mjs';
import type { Engines } from '../voice/engines';
import { addRow, newNote, nextRowId, SELF_KEY, THEM_KEY } from './record';
import { applyAssign, planSpeakers, type Voice } from './diarize';
import type { Voiceprint } from './voiceprint';

/** 会議の区切り: 息継ぎで行が割れないよう、無音を通話より長めに待つ（Pleiad の NOTES_CUT） */
export const NOTES_CUT = Object.freeze({ ...DEFAULT_CUT, endSilenceMs: 900 });
/** 特徴取りを待つ音の合計の上限（約 19 MB）。越えたら、この録音では分けるのをやめて待ちを捨てる（Pleiad の VOICE_QUEUE_MAX_MS） */
const VOICE_QUEUE_LIMIT_MS = 10 * 60_000;
/** 録り終えたあと、確定と特徴取りの終わりを待つ上限（Pleiad の VOICE_DRAIN_MS） */
const VOICE_DRAIN_MS = 10_000;
/** 話者を分け直すのを、特徴が届いてから少しまとめて待つ */
const REPLAN_MS = 1500;
/** 16 kHz・s16le の 1 ms のバイト数 */
const BYTES_PER_MS = 32;

type Channel = 'mic' | 'system';
interface FinalEvent { type: 'final'; text: string; startMs: number; endMs: number; voicedMs?: number; pcm?: Uint8Array }
type SttEvent = FinalEvent | { type: 'partial'; text: string } | { type: 'speaking'; on?: boolean } | { type: 'status'; status?: string; reason?: string; percent?: number } | { type: 'drop' | 'error' | 'busy' };

export interface SessionHooks {
  /** ノートが変わった（保存と画面への知らせは呼ぶ側） */
  changed(note: Note): void;
  partial(source: Channel, text: string | null): void;
  /** 文字起こしの状態（stt）が変わった（画面への知らせは呼ぶ側） */
  status?(): void;
  log?(event: string, detail?: Record<string, unknown>): void;
}

export interface SessionOptions {
  id: string;
  language: Lang;
  title?: string;
  engine: Pick<Engines, 'transcribe'>;
  /** 話者分けの部品（設定で切っている・使えない PC では無し） */
  voiceprint?: Voiceprint | null;
  /** PC の音を録るか（設定）。録らないなら system は 'off' */
  system: boolean;
  now?: () => number;
  hooks: SessionHooks;
}

const sleep = (ms: number) => new Promise<void>(resolve => { const t = setTimeout(resolve, ms); t.unref?.(); });

export function createSession(o: SessionOptions) {
  const now = o.now ?? Date.now;
  let note = newNote(o.id, o.language, now(), o.title);
  let paused = false, stopped = false;
  let recordedMs = 0;
  /** 最後に声が届いたときの recordedMs（無音の長さを測る起点。一時停止の間は増えない） */
  let heardAt = 0;
  const heard = () => { heardAt = recordedMs; };
  let level = 0;
  let system: SystemAudio = o.system ? 'on' : 'off';
  let split: SplitState = o.voiceprint ? 'loading' : 'off';
  let stt: 'on' | 'unavailable' = 'on';
  /** 話者をまとめたとき、新しい行の既定の話者も付いていく（me → 統合先） */
  const redirect = new Map<string, string>();
  const follow = (key: string) => { let k = key, n = 0; while (redirect.has(k) && n++ < 64) k = redirect.get(k)!; return k; };

  // ---- 声の特徴（メモリーだけ。音はファイルに書かない） ----
  const voices = new Map<string, Voice>();
  const queue: { vid: string; pcm: Uint8Array; d: number }[] = [];
  let queuedMs = 0, vseq = 0, pumping: Promise<void> | null = null, replanTimer: NodeJS.Timeout | undefined;
  const ready = o.voiceprint ? o.voiceprint.ready().then(ok => { split = ok ? 'on' : 'failed'; if (!ok) queue.length = 0; return ok; }, () => { split = 'failed'; return false; })
    : Promise.resolve(false);
  function pump() {
    pumping ??= (async () => {
      try {
        if (!(await ready)) return;
        while (queue.length && split === 'on') {
          const item = queue.shift()!;
          queuedMs = Math.max(0, queuedMs - item.pcm.length / BYTES_PER_MS);
          try {
            const e = await o.voiceprint!.embed(item.pcm);
            if (e) { voices.set(item.vid, { e, d: item.d }); scheduleReplan(); }
          } catch (error) {
            o.hooks.log?.('notes.voice_failed', { code: (error as { code?: string })?.code ?? 'failed' });
            split = 'failed'; queue.length = 0; queuedMs = 0;
          }
        }
      } finally { pumping = null; }
    })();
  }
  /** 声の特徴を取れる行なら、声紋の番号を振る（特徴取りに回すのは、行がノートに入ってから。マイクの拾い直しで落ちた行は回さない） */
  const vidFor = (ev: FinalEvent) => o.voiceprint && split !== 'failed' && ev.pcm?.length ? 'v' + (++vseq).toString(36) : undefined;
  function take(ev: FinalEvent, vid: string) {
    if (!ev.pcm?.length) return;
    queue.push({ vid, pcm: ev.pcm, d: Number.isFinite(ev.voicedMs) ? ev.voicedMs! : Math.max(0, ev.endMs - ev.startMs) });
    queuedMs += ev.pcm.length / BYTES_PER_MS;
    if (queuedMs > VOICE_QUEUE_LIMIT_MS) {
      o.hooks.log?.('notes.voice_failed', { code: 'backlog', pending: queue.length });
      split = 'failed'; queue.length = 0; queuedMs = 0; return;
    }
    pump();
  }
  function replan() {
    const assign = { ...planSpeakers(note, voices, 'mic'), ...planSpeakers(note, voices, 'system') };
    if (!Object.keys(assign).length) return;
    note = applyAssign(note, assign);
    o.hooks.changed(note);
  }
  function scheduleReplan() {
    clearTimeout(replanTimer);
    replanTimer = setTimeout(replan, REPLAN_MS);
    replanTimer.unref?.();
  }

  // ---- 文字起こし（マイクと PC の音を別々に） ----
  function emitter(source: Channel) {
    return (event: SttEvent) => {
      // 音声モデルを読めず文字にならない（声は聞こえているので無音の計測は戻る）。画面に知らせて、止めるかの判断を人に任せる
      if (event.type === 'status') {
        const next = event.status === 'unavailable' ? 'unavailable' : 'on';
        if (next !== stt) { stt = next; o.hooks.status?.(); }
        return;
      }
      if (event.type === 'speaking' || event.type === 'partial' || event.type === 'final') heard();
      if (event.type === 'partial') { o.hooks.partial(source, event.text); return; }
      if (event.type === 'drop' || event.type === 'error') { o.hooks.partial(source, null); return; }
      if (event.type !== 'final') return;
      o.hooks.partial(source, null);
      const vid = vidFor(event);
      const row: NoteRow = {
        id: nextRowId(note), at: event.startMs, end: Math.max(event.startMs, event.endMs), source,
        speaker: follow(source === 'mic' ? SELF_KEY : THEM_KEY), text: event.text, ...(vid ? { vid } : {}),
      };
      const next = addRow(note, row);
      if (next === note) return;
      note = next;
      if (vid) take(event, vid);
      o.hooks.changed(note);
    };
  }
  const transcriber = (source: Channel) => createTranscriber({
    client: o.engine, language: o.language, cut: NOTES_CUT, keepPcm: !!o.voiceprint, emit: emitter(source),
  });
  const mic = transcriber('mic');
  let sys: ReturnType<typeof transcriber> | null = null;

  return {
    get note() { return note; },
    get recordedMs() { return recordedMs; },
    /** 声が届かないまま録っている長さ（一時停止の間は数えない） */
    get silentMs() { return Math.max(0, recordedMs - heardAt); },
    /** 無音の知らせに「続ける」と答えた（無音の長さを 0 から数え直す） */
    keepGoing() { heard(); },
    get paused() { return paused; },
    get stopped() { return stopped; },
    state(): Omit<NotesState, 'summarizing' | 'silence'> {
      return { recording: !stopped, paused, noteId: note.id, title: note.title, elapsedMs: recordedMs, at: now(), level, system, split, stt };
    },
    /** 声の隠れ窓から届いた音（mic と system は同じ長さ） */
    push(micPcm: Uint8Array, systemPcm: Uint8Array | undefined, lv: number) {
      if (stopped || paused) return;
      // PC の音の流れは、マイクの流れと同じ時刻にそろえる（途中から合流したときはそれまでを、途切れている間はその分を無音で埋める）
      if (systemPcm?.length && system === 'on' && !sys) {
        sys = transcriber('system');
        const silence = new Uint8Array(Math.floor(recordedMs) * BYTES_PER_MS);
        if (silence.length) sys.push(silence);
      }
      recordedMs += micPcm.length / BYTES_PER_MS;
      level = Math.max(0, Math.min(1, lv));
      mic.push(micPcm);
      sys?.push(systemPcm?.length && system === 'on' ? systemPcm : new Uint8Array(micPcm.length));
    },
    /** 入口の状態（PC の音が取れた・途切れた・許可が無い） */
    setSystem(next: SystemAudio) {
      system = !o.system && next !== 'unsupported' ? 'off' : next;
    },
    pause() {
      if (stopped || paused) return;
      paused = true;
      level = 0;
      mic.finish(); sys?.finish();
    },
    resume() { if (!stopped) paused = false; },
    rename(title: string) { note = { ...note, title }; },
    /** 外で直したノート（話者の操作・メモ・題）を写す */
    replace(next: Note) {
      for (const key of Object.keys(note.speakers)) {
        if (!next.speakers[key]) {
          const into = next.rows.find(r => note.rows.some(old => old.id === r.id && old.speaker === key))?.speaker;
          if (into) redirect.set(key, into);
        }
      }
      note = next;
    },
    /** 止める。話している途中の分も確定させ、特徴取りと分け直しを待ってから、最後のノートを返す */
    async stop(): Promise<Note> {
      if (stopped) return note;
      stopped = true;
      level = 0;
      mic.finish(); sys?.finish();
      await Promise.race([Promise.all([mic.drain(), sys?.drain()]), sleep(VOICE_DRAIN_MS)]);
      mic.close(); sys?.close();
      await Promise.race([(async () => { if (await ready) while (pumping) await pumping; })(), sleep(VOICE_DRAIN_MS)]);
      clearTimeout(replanTimer);
      queue.length = 0;
      replan();
      note = { ...note, endedAt: now(), durationMs: Math.round(recordedMs) };
      o.hooks.partial('mic', null);
      return note;
    },
    /** すぐ閉じる（アプリの終わり） */
    close() { stopped = true; mic.close(); sys?.close(); clearTimeout(replanTimer); queue.length = 0; },
  };
}

export type NotesSession = ReturnType<typeof createSession>;
