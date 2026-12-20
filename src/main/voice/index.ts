// 非表示の通話窓と、エージェントの 1 本の会話をつなぐ。
import { app, BrowserWindow, systemPreferences } from 'electron';
import type { SleepKind, VoiceEnrollResult } from '@shared/voice';
import type { IpcEventMap } from '@shared/ipc';
import { subscribeStream } from '../agents';
import { logCrash } from '../crash-log';
import { answerHandoffByVoice } from '../computer';
import { sendWithNotes } from '../content/pleiad-host';
import { getAppState, setAppState } from '../app-ipc';
import { registerStopHandler } from '../stop-all';
import { broadcast, handle, sendTo } from '../ipc/handle';
import { decisionAvailable } from '../fast/decision';
import { loadSettings } from '../store/settings';
import { getMainWindow, onMainClosed, onMainOpened } from '../windows/main-window';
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
import { applyPoint, setVoiceDriver } from '../pointer-sync';
import { sleepFarewell, sleepKind } from './sleep-command.mjs';
import { STT_IDLE_MS } from './stt-model.mjs';

/** 休む前のひとことを読み上げる待ちの上限（終わりの知らせが来なくても休む） */
const FAREWELL_WAIT_MS = 8000;
/** 声を覚えるときに受け取る 1 文の音の大きさの上限（16 kHz・16 bit で約 20 秒） */
const ENROLL_SAMPLE_BYTES = 20 * 16000 * 2;
/** 聞き取りの開始が一時的に失敗したときに開き直す間隔。壊れたモデルを読み続けないよう回数を絞る */
const STT_RESTART_DELAYS_MS = [2000, 5000, 15000, 30000];

/** マイクの音量・読み上げの音量と語の位置・聞き取りの字幕は本体の画面だけが見る。ほかの窓（隠れた声の窓・設定など）へは流さない */
type MainEvent = 'voice:level' | 'voice:mic' | 'voice:transcript' | 'voice:speaking' | 'voice:turn';
function toMain<C extends MainEvent>(channel: C, payload: IpcEventMap[C]): void {
  const w = getMainWindow();
  if (w) sendTo(w, channel, payload);
}

/** 議事録の録音中（src/main/notes）。マイクを文字起こしに使うので、声の会話は止める（文字の会話はそのまま） */
let notesBusy = false;
/** 設定・初回設定で自分の声を覚えている間。マイクを手本の読み上げに使うので、声の会話は止める */
let enrolling: Electron.WebContents | undefined;
let shared: { engine: Engines; win?: BrowserWindow; sync(force?: boolean): void } | undefined;
/** 議事録が使う、声と同じ文字起こしの部品（モデルを 2 つ読まない） */
export const voiceEngine = (): Engines | undefined => shared?.engine;
/** 議事録の録音の入口を持つ、声の隠れ窓 */
export const voiceWindow = (): BrowserWindow | undefined => {
  const win = shared?.win;
  return win && !win.isDestroyed() ? win : undefined;
};
const voiceReady = new Set<() => void>();
/** 声の隠れ窓が読み込みを終えるたびに呼ぶ（議事録が、開き直した窓へ録音の入口を送り直す） */
export function onVoiceReady(fn: () => void): () => void {
  voiceReady.add(fn);
  return () => voiceReady.delete(fn);
}
export function setNotesBusy(on: boolean): void {
  if (notesBusy === on) return;
  notesBusy = on;
  shared?.sync(true);
}

export function registerVoice(): void {
  const engine = new Engines();
  let win: BrowserWindow | undefined;
  const toVoice = (event: IpcEventMap['voice:play']) => { if (win) sendTo(win, 'voice:play', event); };
  let micOn = loadSettings().call.micOnAtStart;
  // working：本体の頼みが走っている（agent:stream の start から end・error まで）。operating：その中で道具が走っている
  let off = false, operating = false, working = false;
  let connected = false, capturing = false, listening = false;
  // 声を聞き始めてから確定・取り消しまで（本人の声と確かめる前も含む）
  let hearing = false;
  let sleeping = false;
  let epoch = 0;
  let input: ReturnType<typeof listen> | undefined;
  let idle: NodeJS.Timeout | undefined;
  let sttRestart: NodeJS.Timeout | undefined;
  let lastConfig = '';
  // 裏で取得したモデルが届いた（Nano で続けていた聞き取りを、次に開くときに選んだモデルへ替える）
  let modelsReady = false;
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
    play: toVoice,
    error() {
      if (!reply.queued) requests.reset();
      issue('voice.tts.unavailable');
    },
    level: level => toMain('voice:level', { level }),
    speaking(text, done, wordIndex, tone) {
      toMain('voice:speaking', { text, done, wordIndex, tone });
    },
    // 話している箇所の指差し（[[point:N]]）。その文が鳴り始めた時に動かす
    pointing: point => applyPoint(point),
    activity(playing) {
      if (listening || operating) return;
      if (playing) setAppState({ state: 'speaking', where: null });
      // 前の返事の読み上げが、次の頼みの途中で鳴り終わったときは待機に戻さない（戻すと作業中なのに ■ が消える）
      else if (working) setAppState({ state: 'thinking', where: null });
      else idleState();
      if (!playing) applyModels();
    },
  });

  // 読み上げが鳴る回は、指差しを読み上げの時計で動かす（鳴らない回は pointer-sync が返事の流れで動かす）
  setVoiceDriver(() => active() && engine.ttsReady);

  // 声の頼みにも、プレビューのコメントと書き込みの下書きを足す（content/pleiad-host.ts。Pleiad の送り方と同じ）
  const requests = voiceRequests(sendWithNotes, reply, on => toVoice({ type: 'hold', on }));
  const stopRequests = () => { learn = undefined; requests.stop(); };

  /** 聞き取りが終わったときに戻る状態。作業中・読み上げ中ならそれを保つ（待機に戻して表示を消さない） */
  function restoreState() {
    if (operating) setAppState({ state: 'operating' });
    else if (reply.pending) setAppState({ state: 'speaking', where: null });
    else if (working) setAppState({ state: 'thinking', where: null });
    else idleState();
  }
  /** 裏で取得したモデルへ切り替える。聞き取り中・読み上げ中・作業中は止めず、落ち着いてから呼び直す */
  function applyModels() {
    if (!modelsReady || notesBusy || !active()) return;
    if (hearing || listening || reply.pending || working || operating) return;
    modelsReady = false;
    engine.stopStt();
    sync(true);
  }

  /** ひとこと言ってから休む。言い終われば休み、割り込まれて止められたときは休まない */
  async function sleepAfterFarewell(kind: SleepKind) {
    if (sleeping) return;
    sleeping = true;
    try {
      const text = sleepFarewell(kind, loadSettings().lang);
      let timer: NodeJS.Timeout | undefined;
      let timedOut = false;
      const timeout = new Promise<boolean>(resolve => { timer = setTimeout(() => { timedOut = true; resolve(true); }, FAREWELL_WAIT_MS); timer.unref?.(); });
      const done = await Promise.race([reply.say(text), timeout]);
      clearTimeout(timer);
      // 8 秒を過ぎたら、挨拶がまだ鳴っていても休む（reply.pending は自分の挨拶で true のままなので見ない）
      if (done && !working && !operating && (timedOut || !reply.pending)) broadcast('app:sleep', { from: 'voice' });
    } finally {
      sleeping = false;
    }
  }

  function resetInput() {
    requests.reset();
    epoch++;
    clearTimeout(sttRestart);
    input?.close();
    input = undefined;
    capturing = false;
    toMain('voice:mic', { level: 0 });
    hearing = false;
    if (listening) { listening = false; restoreState(); }
    clearTimeout(idle);
    // 議事録が同じ部品で文字起こしをしている間は解放しない
    idle = setTimeout(() => { if (!notesBusy) engine.stopStt(); }, STT_IDLE_MS);
    idle.unref();
  }

  function sync(force = false) {
    const { lang, call } = loadSettings();
    const key = JSON.stringify([active(), micOn, lang, call.stt, call.micId]);
    const send = () => {
      if (win) sendTo(win, 'voice:capture', {
        epoch, enabled: !!input, micId: call.micId, speakerId: call.speakerId,
      });
    };
    if (!force && key === lastConfig) { send(); return; }
    lastConfig = key;
    resetInput();
    if (modelsReady && !notesBusy) { engine.stopStt(); modelsReady = false; }
    send();
    if (!active()) { reply.stop(); return; }
    void engine.openTts().catch(error => {
      if (isModelMissing(error, 'voice.tts.missing')) recovery.missing('voice.tts.unavailable');
      else issue('voice.tts.unavailable');
    });
    if (!micOn) return;
    clearTimeout(idle);
    const start = epoch;
    let restartCount = 0;
    const begin = () => {
      void engine.openStt(lang).then(() => {
        if (epoch !== start || !active() || !micOn) return;
        // 選んだモデル（2B）がまだ無く Nano で開いたときは、裏で取得を進める（聞き取りは Nano のまま続ける）
        if (engine.wantsModelDownload) recovery.background();
        const dropTurn = () => {
          requests.discard();
          const wasListening = listening;
          listening = false;
          hearing = false;
          if (wasListening) restoreState();
          applyModels();
        };
        input = listen(engine, lang, {
          // 人の声が入った（咳・物音ではない）。読み上げは一時停止にとどめる
          hold: () => {
            if (working || operating) logCrash('voice.input', 'detected');
            hearing = true;
            requests.hold(loadSettings().call.barge !== false);
          },
          // 本人の声と確かめた（声を覚えていなければ、人の声が入った時点）
          start() {
            listening = true;
            // 作業中の場所（where）は残す（聞き取りが終わったとき operating に戻せるように）
            setAppState({ state: 'listening' });
          },
          discard() {
            if (working || operating) logCrash('voice.input', 'discarded');
            dropTurn();
          },
          error: () => issue('voice.stt.unavailable'),
          // 人が話し終えてから送るまでの区切り待ち（星の外周の弧）
          countdown: progress => toMain('voice:turn', { progress }),
          transcript(suffix, final, voice) {
            const text = suffix;
            if (!final) { toMain('voice:transcript', { text, final }); return; }
            if (working || operating) logCrash('voice.input', 'final');
            if (!active()) return;
            // 自分の声を覚えているなら、ほかの人の声（周りの話し声・動画の声）は静かに聞き流す（字幕も星も反応させない）
            const verdict = judgeSpeaker({
              registered: speaker.registered(),
              similarity: voice?.similarity ?? null,
              voicedMs: voice?.voicedMs ?? 0,
              context: voice?.early || working || operating || reply.pending || Date.now() - lastTalk < CONTEXT_MS,
              stopWhileSpeaking: reply.pending && isStopWord(text),
            });
            if (verdict === 'reject') {
              if (working || operating) logCrash('voice.input', 'speaker-rejected');
              dropTurn();
              return;
            }
            toMain('voice:transcript', { text, final });
            listening = false;
            hearing = false;
            lastTalk = Date.now();
            // ロボットの確認を頼んでいる間の「終わった」「できた」は、［終わった］と同じ（AI に送らずその場で受ける。承認済み 2026-12-17 の 04-4）
            // 聞き取りの音で止めていた読み上げは、ここで解く（残すと次の返事が鳴らない）
            if (answerHandoffByVoice(text)) { requests.discard(); restoreState(); applyModels(); return; }
            // 待機中の「休んで」などは AI に送らず、ひとこと言ってから休ませる（作業中・読み上げ中はこれまで通り指示として送る）
            const kind = sleepKind(suffix);
            if (kind && !working && !operating && !reply.pending) {
              void sleepAfterFarewell(kind);
              restoreState();
              return;
            }
            if (!requests.submit(text)) {
              if (working || operating) logCrash('voice.input', 'filtered');
              restoreState();
              applyModels();
              return;
            }
            const turnId = requests.turn;
            learn = turnId && voice?.embedding ? { turnId, embedding: voice.embedding, voicedMs: voice.voicedMs, similarity: voice.similarity } : undefined;
          },
        }, { available: decisionAvailable, working: () => working || operating }, {
          detector: onDetect => createSpeechDetector(onDetect),
          speaker,
        });
        epoch++;
        send();
      }).catch(error => {
        if (epoch !== start) return;
        if (isModelMissing(error, 'voice.nano.missing') || isModelMissing(error, 'voice.stt.missing')) recovery.missing('voice.stt.unavailable');
        else issue('voice.stt.unavailable');
        // 同じ入力設定の間だけ、読み上げや進行中の頼みに触れずに聞き取りを開き直す。
        const delay = STT_RESTART_DELAYS_MS[restartCount++];
        if (delay === undefined) return;
        sttRestart = setTimeout(() => {
          if (epoch !== start || input || !active() || !micOn) return;
          if (process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('microphone') !== 'granted') return;
          begin();
        }, delay);
        sttRestart.unref();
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
  const fromVoice = (event: Electron.IpcMainInvokeEvent) => !!win && !win.isDestroyed() && event.sender === win.webContents;
  handle('voice:sync', (_req, event) => {
    if (!fromVoice(event)) return;
    const first = !connected;
    connected = true;
    // OFF（休止）は本体の状態を正とする。声の窓が読み直されると、新しい画面は休止を知らずに off:false を送る
    off = getAppState().off;
    sync(first);
  });
  handle('voice:device', (req, event) => {
    if (!fromVoice(event) || req.epoch !== epoch) return;
    capturing = req.active;
    if (!capturing) issue(req.reason === 'denied' ? 'voice.mic.denied' : req.reason === 'no-device' ? 'voice.mic.missing' : 'voice.mic.unavailable');
  });
  handle('voice:input', (req, event) => {
    if (!fromVoice(event) || req.epoch !== epoch || !active() || !input) return;
    toMain('voice:mic', { level: Math.min(1, req.rms * 5) });
    if (previewing() || (reply.pending && loadSettings().call.barge === false)) return;
    for (const frame of req.frames) input.push(frame);
  });
  handle('voice:output', (req, event) => {
    if (fromVoice(event)) reply.meter(req.id, req.level, req.done, req.wordIndex);
  });
  const unsubscribe = subscribeStream(event => {
    // 声を止めている間（議事録の録音・休止など）にも頼みの始まりと終わりは届く。状態は常に追う
    // （取りこぼすと working / operating が残り、作業中でないのに作業中として振る舞う）
    if (event.type === 'start') working = true;
    if (event.type === 'end' || event.type === 'error') { working = false; lastTalk = Date.now(); }
    if (event.type === 'tool') operating = event.phase === 'start';
    else if (event.type !== 'delta' && event.type !== 'user') operating = false;
    // 送った頼みが取り消されずに最後まで動いたら、その声で覚えた声を少しだけ合わせ直す（止めた・失敗した回は使わない）
    if (learn && event.turnId === learn.turnId && (event.type === 'end' || event.type === 'error')) {
      if (event.type === 'end' && shouldUpdate(learn.similarity, learn.voicedMs)) updateProfile(learn.embedding);
      learn = undefined;
    }
    if (!active()) { requests.track(event); return; }
    requests.stream(event);
    // エージェントが応答を出し終わっても、読み上げが残っている・これから鳴る間は話しているのまま保つ
    // （合成を待つ間に待機を挟まない）。全部鳴り終わったら reply の activity(false) で待機へ戻る。
    if (event.type === 'end' && reply.pending && !listening) setAppState({ state: 'speaking', where: null });
    if (event.type === 'end' || event.type === 'error') applyModels();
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

  const unwatch = onModelsReady(() => {
    modelsReady = true;
    applyModels();
  });

  let reopenTimer: NodeJS.Timeout | undefined;
  /** 声の隠れ窓を開き直す（終了が途中で取り消された・本体の窓が開き直されたときに、声だけが死んだままにならないように） */
  function reopen(delay = 0) {
    if (reopenTimer || win) return;
    reopenTimer = setTimeout(() => {
      reopenTimer = undefined;
      if (!win && getMainWindow()) openWindow();
    }, delay);
    reopenTimer.unref?.();
  }

  function openWindow() {
    const w = new BrowserWindow({
      show: false, focusable: false, skipTaskbar: true, width: 1, height: 1,
      webPreferences: { ...secureWebPreferences(), backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
    });
    win = w;
    if (shared) shared.win = w;
    w.webContents.on('did-start-loading', () => { if (win === w) { connected = false; sync(true); } });
    // 読み込みを終えるたびに知らせる（落ちて開き直した窓にも、議事録の録音の入口を行き渡らせる）
    w.webContents.on('did-finish-load', () => {
      if (win !== w) return;
      for (const fn of [...voiceReady]) { try { fn(); } catch { /* 受け手の失敗で他を止めない */ } }
    });
    // 描画のプロセスが落ちたら窓を作り直す（放っておくと、声の窓が死んだまま戻らない）
    w.webContents.on('render-process-gone', () => { if (!w.isDestroyed()) w.destroy(); });
    w.on('closed', () => {
      if (win !== w) return;
      win = undefined;
      if (shared) shared.win = undefined;
      connected = false;
      resetInput();
      clearTimeout(idle);
      // 窓が失われると、鳴り終わりの知らせ（voice:output）が届かず「話しています」のまま残る
      reply.stop();
      engine.reset();
      // 本体の窓がまだあるなら、声の窓だけが失われた。開き直す
      if (getMainWindow()) reopen(300);
    });
    void loadPage(w, 'voice').catch(() => { if (!w.isDestroyed()) w.destroy(); });
  }

  shared = { engine, win, sync };
  openWindow();
  // 終了の知らせ（before-quit）では窓を壊さない。終了が取り消されたときに、声だけが死んだままになるため。
  // 本体の窓を閉じた後は、見えない声の窓だけで録音を続けないよう一緒に閉じる。
  // 本体の窓は閉じられたり開き直されたりする（activate・トレイ・二重起動）ので、作られるたびに結び直す
  onMainClosed(() => { if (win && !win.isDestroyed()) win.destroy(); });
  onMainOpened(() => { if (!win && getMainWindow()) openWindow(); });
  // 終了が本当に進むときだけ、声の窓を閉じる（before-quit は computer が止めることがある）
  app.once('will-quit', () => {
    unsubscribe();
    unwatch();
    unprofile();
    closeProfileParts();
    closeVad();
    if (win && !win.isDestroyed()) win.destroy();
    engine.close();
    shared = undefined;
  });
}
