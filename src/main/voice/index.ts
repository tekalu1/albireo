// 非表示の通話窓と、エージェントの 1 本の会話をつなぐ。
import { app, BrowserWindow, systemPreferences } from 'electron';
import type { SleepKind, VoiceEnrollResult } from '@shared/voice';
import { subscribeStream } from '../agents';
import { answerHandoffByVoice } from '../computer';
import { sendWithNotes } from '../content/pleiad-host';
import { setAppState } from '../app-ipc';
import { registerStopHandler } from '../stop-all';
import { broadcast, handle, sendTo } from '../ipc/handle';
import { getSecret } from '../store/secrets';
import { loadSettings } from '../store/settings';
import { getMainWindow } from '../windows/main-window';
import { loadPage, secureWebPreferences } from '../windows/pages';
import { onModelsReady, startVoiceDownload } from './downloads';
import { Engines } from './engines';
import { listen } from './listening';
import { registerPreviews } from './preview';
import { createVoiceRecovery, isModelMissing } from './recovery';
import { replies } from './reply';
import { voiceRequests } from './requests';
import { CONTEXT_MS, isStopWord, judgeSpeaker, shouldUpdate } from './self-voice';
import { closeVad, createSpeechDetector } from './vad';
import { closeProfileParts, enrollProfile, forgetProfile, onProfileChange, prepareEnroll, profileStatus, speakerGate, updateProfile } from './voice-profile';
import { sleepFarewell, sleepKind } from './sleep-command.mjs';
import { STT_IDLE_MS } from './stt-model.mjs';

/** 休む前のひとことを読み上げる待ちの上限（終わりの知らせが来なくても休む） */
const FAREWELL_WAIT_MS = 8000;
/** 声を覚えるときに受け取る 1 文の音の大きさの上限（16 kHz・16 bit で約 20 秒） */
const ENROLL_SAMPLE_BYTES = 20 * 16000 * 2;

/** 議事録の録音中（src/main/notes）。マイクを文字起こしに使うので、声の会話は止める（文字の会話はそのまま） */
let notesBusy = false;
/** 設定・初回設定で自分の声を覚えている間。マイクを手本の読み上げに使うので、声の会話は止める */
let enrolling: Electron.WebContents | undefined;
let shared: { engine: Engines; win: BrowserWindow; sync(force?: boolean): void } | undefined;
/** 議事録が使う、声と同じ文字起こしの部品（モデルを 2 つ読まない） */
export const voiceEngine = (): Engines | undefined => shared?.engine;
/** 議事録の録音の入口を持つ、声の隠れ窓 */
export const voiceWindow = (): BrowserWindow | undefined => (shared && !shared.win.isDestroyed() ? shared.win : undefined);
export function setNotesBusy(on: boolean): void {
  if (notesBusy === on) return;
  notesBusy = on;
  shared?.sync(true);
}

export function registerVoice(): void {
  const win = new BrowserWindow({
    show: false, focusable: false, skipTaskbar: true, width: 1, height: 1,
    webPreferences: { ...secureWebPreferences(), backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
  });
  const engine = new Engines();
  let micOn = loadSettings().call.micOnAtStart;
  // working：本体の頼みが走っている（agent:stream の start から end・error まで）。operating：その中で道具が走っている
  let off = false, operating = false, working = false;
  let connected = false, capturing = false, listening = false;
  let sleeping = false;
  let epoch = 0;
  let input: ReturnType<typeof listen> | undefined;
  let idle: NodeJS.Timeout | undefined;
  let lastConfig = '';
  const active = () => connected && !off && !notesBusy && !enrolling && loadSettings().onboarded && !process.env.ALBIREO_SMOKE_DIR;
  // 最後に声でやりとりした時刻（短い発話を「会話の続き」として聞くため）
  let lastTalk = 0;
  // 覚えた声の合わせ直しの候補。送った頼みが取り消されずに最後まで動いたら使う
  let learn: { turnId: string; embedding: Float32Array; voicedMs: number; similarity: number | null } | undefined;
  const speaker = speakerGate();
  const issue = (key: string, percent?: number) => broadcast('voice:issue', { key, ...(percent === undefined ? {} : { percent }) });
  const recovery = createVoiceRecovery(progress => startVoiceDownload('stt', progress), issue);
  const previewing = registerPreviews(engine, issue);
  const idleState = () => setAppState({ state: micOn ? 'on' : 'muted', where: null });
  const reply = replies(engine, loadSettings, {
    play: event => sendTo(win, 'voice:play', event),
    error() {
      if (!reply.queued) requests.reset();
      issue('voice.tts.unavailable');
    },
    level: level => broadcast('voice:level', { level }),
    speaking(text, done, wordIndex) {
      broadcast('voice:speaking', { text, done, wordIndex });
    },
    activity(playing) {
      if (listening || operating) return;
      if (playing) setAppState({ state: 'speaking', where: null });
      // 前の返事の読み上げが、次の頼みの途中で鳴り終わったときは待機に戻さない（戻すと作業中なのに ■ が消える）
      else if (working) setAppState({ state: 'thinking', where: null });
      else idleState();
    },
  });

  // 声の頼みにも、プレビューのコメントと書き込みの下書きを足す（content/pleiad-host.ts。Pleiad の送り方と同じ）
  const requests = voiceRequests(sendWithNotes, reply, on => sendTo(win, 'voice:play', { type: 'hold', on }));
  const stopRequests = () => { learn = undefined; requests.stop(); };

  /** ひとこと言ってから休む。言い終われば休み、割り込まれて止められたときは休まない */
  async function sleepAfterFarewell(kind: SleepKind) {
    if (sleeping) return;
    sleeping = true;
    try {
      const text = sleepFarewell(kind, loadSettings().lang);
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(true), FAREWELL_WAIT_MS); timer.unref?.(); });
      const done = await Promise.race([reply.say(text), timeout]);
      clearTimeout(timer);
      if (done && !working && !operating && !reply.pending) broadcast('app:sleep', { from: 'voice' });
    } finally {
      sleeping = false;
    }
  }

  function resetInput() {
    requests.reset();
    epoch++;
    input?.close();
    input = undefined;
    capturing = false;
    broadcast('voice:mic', { level: 0 });
    if (listening) { listening = false; idleState(); }
    clearTimeout(idle);
    // 議事録が同じ部品で文字起こしをしている間は解放しない
    idle = setTimeout(() => { if (!notesBusy) engine.stopStt(); }, STT_IDLE_MS);
    idle.unref();
  }

  function sync(force = false) {
    const { lang, call } = loadSettings();
    const key = JSON.stringify([active(), micOn, lang, call.stt, call.micId]);
    const send = () => sendTo(win, 'voice:capture', {
      epoch, enabled: !!input, micId: call.micId, speakerId: call.speakerId,
    });
    if (!force && key === lastConfig) { send(); return; }
    lastConfig = key;
    resetInput();
    send();
    if (!active()) { reply.stop(); return; }
    void engine.openTts().catch(error => {
      if (isModelMissing(error, 'voice.tts.missing')) recovery.missing('voice.tts.unavailable');
      else issue('voice.tts.unavailable');
    });
    if (!micOn) return;
    clearTimeout(idle);
    const start = epoch;
    const begin = () => {
      void engine.openStt(lang).then(() => {
        if (epoch !== start || !active() || !micOn) return;
        const dropTurn = () => {
          requests.discard();
          if (listening) {
            if (reply.playing) setAppState({ state: 'speaking', where: null });
            else idleState();
          }
          listening = false;
        };
        input = listen(engine, lang, {
          // 人の声が入った（咳・物音ではない）。読み上げは一時停止にとどめる
          hold: () => requests.hold(loadSettings().call.barge !== false),
          // 本人の声と確かめた（声を覚えていなければ、人の声が入った時点）
          start() {
            listening = true;
            setAppState({ state: 'listening', where: null });
          },
          discard: dropTurn,
          error: () => issue('voice.stt.unavailable'),
          transcript(suffix, final, voice) {
            const text = suffix;
            if (!final) { broadcast('voice:transcript', { text, final }); return; }
            if (!active()) return;
            // 自分の声を覚えているなら、ほかの人の声（周りの話し声・動画の声）は静かに聞き流す（字幕も星も反応させない）
            const verdict = judgeSpeaker({
              registered: speaker.registered(),
              similarity: voice?.similarity ?? null,
              voicedMs: voice?.voicedMs ?? 0,
              context: voice?.early || working || operating || reply.pending || Date.now() - lastTalk < CONTEXT_MS,
              stopWhileSpeaking: reply.pending && isStopWord(text),
            });
            if (verdict === 'reject') { dropTurn(); return; }
            broadcast('voice:transcript', { text, final });
            listening = false;
            lastTalk = Date.now();
            // ロボットの確認を頼んでいる間の「終わった」「できた」は、［終わった］と同じ（AI に送らずその場で受ける。承認済み 2026-12-17 の 04-4）
            if (answerHandoffByVoice(text)) return;
            // 待機中の「休んで」などは AI に送らず、ひとこと言ってから休ませる（作業中・読み上げ中はこれまで通り指示として送る）
            const kind = sleepKind(suffix);
            if (kind && !working && !operating && !reply.pending) {
              void sleepAfterFarewell(kind);
              return;
            }
            if (!requests.submit(text)) {
              if (!reply.playing && !operating) idleState();
              return;
            }
            const turnId = requests.turn;
            learn = turnId && voice?.embedding ? { turnId, embedding: voice.embedding, voicedMs: voice.voicedMs, similarity: voice.similarity } : undefined;
          },
        }, { key: () => getSecret('OPENROUTER_API_KEY') }, {
          detector: onDetect => createSpeechDetector(onDetect),
          speaker,
        });
        epoch++;
        send();
      }).catch(error => {
        if (epoch !== start) return;
        if (isModelMissing(error, 'voice.nano.missing')) recovery.missing('voice.stt.unavailable');
        else issue('voice.stt.unavailable');
      });
    };
    // Mac はマイクの許可を先に取る（断られたら案内は設定の macOS の許可に出す。ここでは取り込みを始めない）
    if (process.platform !== 'darwin') { begin(); return; }
    const ask = systemPreferences.getMediaAccessStatus('microphone') === 'granted'
      ? Promise.resolve(true)
      : systemPreferences.askForMediaAccess('microphone');
    void ask.catch(() => false).then(ok => {
      if (epoch !== start || !active() || !micOn) return;
      if (ok) begin();
      else issue('voice.mic.denied');
    });
  }

  handle('voice:setMic', ({ on }) => {
    const retry = on && !capturing && !!input;
    if (on) recovery.retry();
    micOn = on;
    sync(retry || (on && !engine.sttReady));
  });
  registerStopHandler('voice', stopRequests);
  handle('voice:stopSpeaking', stopRequests);
  handle('voice:say', ({ text }) => { if (active() && text.trim()) reply.say(text.trim()); });
  handle('voice:status', () => ({ micOn: micOn && !off, capturing, sttReady: engine.sttReady, ttsReady: engine.ttsReady }));
  handle('voice:sync', (req, event) => {
    if (win.isDestroyed() || event.sender !== win.webContents) return;
    const first = !connected;
    connected = true;
    off = req.off;
    sync(first);
  });
  handle('voice:device', (req, event) => {
    if (win.isDestroyed() || event.sender !== win.webContents || req.epoch !== epoch) return;
    capturing = req.active;
    if (!capturing) issue('voice.mic.unavailable');
  });
  handle('voice:input', (req, event) => {
    if (win.isDestroyed() || event.sender !== win.webContents || req.epoch !== epoch || !active() || !input) return;
    broadcast('voice:mic', { level: Math.min(1, req.rms * 5) });
    if (previewing() || (reply.playing && loadSettings().call.barge === false)) return;
    for (const frame of req.frames) input.push(frame);
  });
  handle('voice:output', (req, event) => {
    if (!win.isDestroyed() && event.sender === win.webContents) reply.meter(req.id, req.level, req.done, req.wordIndex);
  });
  const unsubscribe = subscribeStream(event => {
    if (!active()) return;
    if (event.type === 'start') working = true;
    if (event.type === 'end' || event.type === 'error') { working = false; lastTalk = Date.now(); }
    // 送った頼みが取り消されずに最後まで動いたら、その声で覚えた声を少しだけ合わせ直す（止めた・失敗した回は使わない）
    if (learn && event.turnId === learn.turnId && (event.type === 'end' || event.type === 'error')) {
      if (event.type === 'end' && shouldUpdate(learn.similarity, learn.voicedMs)) updateProfile(learn.embedding);
      learn = undefined;
    }
    if (event.type === 'tool') operating = event.phase === 'start';
    else if (event.type !== 'delta' && event.type !== 'user') operating = false;
    requests.stream(event);
    // エージェントが応答を出し終わっても、読み上げが残っている・これから鳴る間は話しているのまま保つ
    // （合成を待つ間に待機を挟まない）。全部鳴り終わったら reply の activity(false) で待機へ戻る。
    if (event.type === 'end' && reply.pending && !listening) setAppState({ state: 'speaking', where: null });
  });
  // 自分の声を覚える（設定の「声を覚え直す」・初回設定）。覚えている間は声の会話を止め、終わったら戻す
  const endEnroll = (sender?: Electron.WebContents) => {
    if (!enrolling || (sender && enrolling !== sender)) return;
    enrolling = undefined;
    sync(true);
  };
  handle('voice:profile', () => profileStatus());
  handle('voice:enrollBegin', async (_req, event) => {
    if (enrolling && enrolling !== event.sender && !enrolling.isDestroyed()) return { ok: false, reason: 'busy' as const };
    if (enrolling !== event.sender) {
      enrolling = event.sender;
      event.sender.once('destroyed', () => endEnroll(event.sender));
    }
    sync(true);
    const ok = await prepareEnroll();
    return ok ? { ok } : { ok, reason: 'model' as const };
  });
  handle('voice:enrollEnd', async ({ samples }, event): Promise<VoiceEnrollResult> => {
    if (enrolling !== event.sender) return { ok: false, reason: 'busy' };
    try {
      const list = Array.isArray(samples) ? samples.filter(x => x instanceof Uint8Array && x.byteLength <= ENROLL_SAMPLE_BYTES) : [];
      return await enrollProfile(list);
    } finally { endEnroll(event.sender); }
  });
  handle('voice:enrollCancel', (_req, event) => endEnroll(event.sender));
  handle('voice:forget', () => forgetProfile());
  const unprofile = onProfileChange(status => broadcast('voice:profile', status));
  app.once('will-quit', () => { closeProfileParts(); closeVad(); });

  shared = { engine, win, sync };
  const unwatch = onModelsReady(() => sync(!input));
  win.webContents.on('did-start-loading', () => { connected = false; sync(true); });
  win.on('closed', () => {
    connected = false;
    unwatch();
    unsubscribe();
    unprofile();
    resetInput();
    clearTimeout(idle);
    engine.close();
    shared = undefined;
  });
  // 本体の窓を閉じた後、見えない窓だけが録音を続けないようにする。
  const close = () => { if (!win.isDestroyed()) win.destroy(); };
  app.once('before-quit', close);
  setImmediate(() => getMainWindow()?.once('closed', close));
  void loadPage(win, 'voice').catch(close);
}
