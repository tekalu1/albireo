import type { DownloadProgress } from '@shared/onboarding';

type Start = (onProgress: (p: DownloadProgress) => void) => Promise<void>;
type Notify = (key: string, percent?: number) => void;
type Unavailable = 'voice.stt.unavailable' | 'voice.tts.unavailable';

export const isModelMissing = (error: unknown, key: string) => error instanceof Error && error.message === key;

export function createVoiceRecovery(start: Start, notify: Notify) {
  let state: 'idle' | 'downloading' | 'failed' | 'done' = 'idle';
  let failure: string | undefined;
  let percent = -1;
  let loud = false;      // 画面に「取り直しています」を出しているか
  let waiting = false;   // 黙って取得中に不足が起きたとき、終わったら知らせる

  function begin(show: boolean) {
    state = 'downloading';
    failure = undefined;
    percent = 0;
    loud = show;
    waiting = false;
    if (show) notify('voice.models.downloading', 0);
    let error: string | undefined;
    const progress = (p: DownloadProgress) => {
      if (p.error) { error = p.error; return; }
      if (p.done || !p.total) return;
      const next = Math.min(100, Math.floor((p.received / p.total) * 100));
      if (next === percent) return;
      percent = next;
      if (loud) notify('voice.models.downloading', next);
    };
    void start(progress).then(() => {
      percent = -1;
      const announce = loud || waiting;
      loud = false;
      waiting = false;
      if (error) {
        state = 'failed';
        failure = error;
        if (announce) notify(error);
      } else {
        state = 'done';
        if (announce) notify('voice.models.ready');
      }
    }, () => {
      state = 'failed';
      percent = -1;
      failure = 'voice.download.network';
      const announce = loud || waiting;
      loud = false;
      waiting = false;
      if (announce) notify(failure);
    });
  }

  function missing(unavailable: Unavailable) {
    if (state === 'downloading') {
      if (loud) {
        notify('voice.models.downloading', percent >= 0 ? percent : undefined);
      } else {
        // 裏で取得中だった：終わったら知らせる
        waiting = true;
        notify('voice.models.downloading', percent >= 0 ? percent : undefined);
      }
      return;
    }
    if (state === 'failed') {
      notify(failure ?? 'voice.download.network');
      return;
    }
    if (state === 'done') {
      notify(unavailable);
      return;
    }
    begin(true);
  }

  return {
    missing,
    /**
     * 選んだモデル（2B など）がまだ無いとき、聞き取りを別のモデル（Nano）で続けながら裏で取得する。
     * 画面には出さない。取得が終われば onModelsReady が呼ばれてモデルが切り替わる
     */
    background() {
      if (state === 'idle') begin(false);
    },
    retry() { if (state === 'failed' || state === 'done') state = 'idle'; },
  };
}
