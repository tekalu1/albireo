// 非表示の通話窓と、エージェントの 1 本の会話をつなぐ。
import { app, BrowserWindow, systemPreferences } from 'electron';
import type { SleepKind } from '@shared/voice';
import type { IpcEventMap } from '@shared/ipc';
import { subscribeStream } from '../agents';
import { answerHandoffByVoice } from '../computer';
import { sendWithNotes } from '../content/pleiad-host';
import { setAppState } from '../app-ipc';
import { registerStopHandler } from '../stop-all';
import { broadcast, handle, sendTo } from '../ipc/handle';
import { decisionAvailable } from '../fast/decision';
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
import { sleepFarewell, sleepKind } from './sleep-command.mjs';
import { STT_IDLE_MS } from './stt-model.mjs';

/** 休む前のひとことを読み上げる待ちの上限（終わりの知らせが来なくても休む） */
const FAREWELL_WAIT_MS = 8000;

/** マイクの音量・読み上げの音量と語の位置・聞き取りの字幕は本体の画面だけが見る。ほかの窓（隠れた声の窓・設定など）へは流さない */
type MainEvent = 'voice:level' | 'voice:mic' | 'voice:transcript' | 'voice:speaking';
function toMain<C extends MainEvent>(channel: C, payload: IpcEventMap[C]): void {
  const w = getMainWindow();
  if (w) sendTo(w, channel, payload);
}

/** 議事録の録音中（src/main/notes）。マイクを文字起こしに使うので、声の会話は止める（文字の会話はそのまま） */
let notesBusy = false;
let shared: { engine: Engines; win?: BrowserWindow; sync(force?: boolean): void } | undefined;
/** 議事録が使う、声と同じ文字起こしの部品（モデルを 2 つ読まない） */
export const voiceEngine = (): Engines | undefined => shared?.engine;
/** 議事録の録音の入口を持つ、声の隠れ窓 */
export const voiceWindow = (): BrowserWindow | undefined => {
  const win = shared?.win;
  return win && !win.isDestroyed() ? win : undefined;
};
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
  let sleeping = false;
  let epoch = 0;
  let input: ReturnType<typeof listen> | undefined;
  let idle: NodeJS.Timeout | undefined;
  let lastConfig = '';
  // 裏で取得したモデルが届いた（Nano で続けていた聞き取りを、次に開くときに選んだモデルへ替える）
  let modelsReady = false;
  const active = () => connected && !off && !notesBusy && loadSettings().onboarded && !process.env.ALBIREO_SMOKE_DIR;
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
    speaking(text, done, wordIndex) {
      toMain('voice:speaking', { text, done, wordIndex });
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
  const requests = voiceRequests(sendWithNotes, reply, on => toVoice({ type: 'hold', on }));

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
    toMain('voice:mic', { level: 0 });
    if (listening) { listening = false; idleState(); }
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
    const begin = () => {
      void engine.openStt(lang).then(() => {
        if (epoch !== start || !active() || !micOn) return;
        // 選んだモデル（2B）がまだ無く Nano で開いたときは、裏で取得を進める（聞き取りは Nano のまま続ける）
        if (engine.wantsModelDownload) recovery.background();
        input = listen(engine, lang, {
          start() {
            listening = true;
            requests.start(loadSettings().call.barge !== false);
            setAppState({ state: 'listening', where: null });
          },
          discard() {
            requests.discard();
            if (listening) {
              if (reply.playing) setAppState({ state: 'speaking', where: null });
              else idleState();
            }
            listening = false;
          },
          error: () => issue('voice.stt.unavailable'),
          transcript(suffix, final) {
            const text = suffix;
            toMain('voice:transcript', { text, final });
            if (!final || !active()) return;
            listening = false;
            // ロボットの確認を頼んでいる間の「終わった」「できた」は、［終わった］と同じ（AI に送らずその場で受ける。承認済み 2026-12-17 の 04-4）
            if (answerHandoffByVoice(text)) return;
            // 待機中の「休んで」などは AI に送らず、ひとこと言ってから休ませる（作業中・読み上げ中はこれまで通り指示として送る）
            const kind = sleepKind(suffix);
            if (kind && !working && !operating && !reply.pending) {
              void sleepAfterFarewell(kind);
              return;
            }
            if (!requests.submit(text) && !reply.playing && !operating) idleState();
          },
        }, { available: decisionAvailable });
        epoch++;
        send();
      }).catch(error => {
        if (epoch !== start) return;
        if (isModelMissing(error, 'voice.nano.missing') || isModelMissing(error, 'voice.stt.missing')) recovery.missing('voice.stt.unavailable');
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
  registerStopHandler('voice', requests.stop);
  handle('voice:stopSpeaking', requests.stop);
  handle('voice:say', ({ text }) => { if (active() && text.trim()) reply.say(text.trim()); });
  handle('voice:status', () => ({ micOn: micOn && !off, capturing, sttReady: engine.sttReady, ttsReady: engine.ttsReady }));
  const fromVoice = (event: Electron.IpcMainInvokeEvent) => !!win && !win.isDestroyed() && event.sender === win.webContents;
  handle('voice:sync', (req, event) => {
    if (!fromVoice(event)) return;
    const first = !connected;
    connected = true;
    off = req.off;
    sync(first);
  });
  handle('voice:device', (req, event) => {
    if (!fromVoice(event) || req.epoch !== epoch) return;
    capturing = req.active;
    if (!capturing) issue('voice.mic.unavailable');
  });
  handle('voice:input', (req, event) => {
    if (!fromVoice(event) || req.epoch !== epoch || !active() || !input) return;
    toMain('voice:mic', { level: Math.min(1, req.rms * 5) });
    if (previewing() || (reply.playing && loadSettings().call.barge === false)) return;
    for (const frame of req.frames) input.push(frame);
  });
  handle('voice:output', (req, event) => {
    if (fromVoice(event)) reply.meter(req.id, req.level, req.done, req.wordIndex);
  });
  const unsubscribe = subscribeStream(event => {
    if (!active()) return;
    if (event.type === 'start') working = true;
    if (event.type === 'end' || event.type === 'error') working = false;
    if (event.type === 'tool') operating = event.phase === 'start';
    else if (event.type !== 'delta' && event.type !== 'user') operating = false;
    requests.stream(event);
    // エージェントが応答を出し終わっても、読み上げが残っている・これから鳴る間は話しているのまま保つ
    // （合成を待つ間に待機を挟まない）。全部鳴り終わったら reply の activity(false) で待機へ戻る。
    if (event.type === 'end' && reply.pending && !listening) setAppState({ state: 'speaking', where: null });
  });
  const unwatch = onModelsReady(() => {
    modelsReady = true;
    if (notesBusy) return;   // 議事録の録音が終わったときの sync で替える
    engine.stopStt();
    modelsReady = false;
    sync(true);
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
    // 描画のプロセスが落ちたら窓を作り直す（放っておくと、声の窓が死んだまま戻らない）
    w.webContents.on('render-process-gone', () => { if (!w.isDestroyed()) w.destroy(); });
    w.on('closed', () => {
      if (win !== w) return;
      win = undefined;
      if (shared) shared.win = undefined;
      connected = false;
      resetInput();
      clearTimeout(idle);
      engine.reset();
      // 本体の窓がまだあるなら、声の窓だけが失われた。開き直す
      if (getMainWindow()) reopen(300);
    });
    void loadPage(w, 'voice').catch(() => { if (!w.isDestroyed()) w.destroy(); });
  }

  shared = { engine, win, sync };
  openWindow();
  // 終了の知らせ（before-quit）では窓を壊さない。終了が取り消されたときに、声だけが死んだままになるため。
  // 本体の窓を閉じた後は、見えない声の窓だけで録音を続けないよう一緒に閉じる
  setImmediate(() => getMainWindow()?.once('closed', () => { if (win && !win.isDestroyed()) win.destroy(); }));
  // 本体の窓が activate で開き直されたとき、声の窓も無ければ開く（index.ts の activate の後）
  app.on('activate', () => setImmediate(() => { if (!win && getMainWindow()) openWindow(); }));
  // 終了が本当に進むときだけ、声の窓を閉じる（before-quit は computer が止めることがある）
  app.once('will-quit', () => {
    unsubscribe();
    unwatch();
    if (win && !win.isDestroyed()) win.destroy();
    engine.close();
    shared = undefined;
  });
}
