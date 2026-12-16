import { handle } from '../ipc/handle';
import { loadSettings } from '../store/settings';
import { waitForVoice } from './downloads';
import type { Engines } from './engines';

// 保存前の名前・話者を使う。通話の字幕や会話履歴には送らない。
export function registerPreviews(engine: Pick<Engines, 'synthesize'>, issue: (key: string) => void) {
  const jobs = new Map<Electron.WebContents, { stop: () => void; playing: boolean }>();
  handle('voice:previewEnd', (_, { sender }) => jobs.get(sender)?.stop());
  handle('voice:preview', async ({ text, voice, speed }, { sender }) => {
    jobs.get(sender)?.stop();
    if (typeof text !== 'string' || !text.trim() || text.length > 160) return null;
    const controller = new AbortController();
    const { signal } = controller;
    function stop() {
      controller.abort();
      sender.removeListener('destroyed', stop);
      jobs.delete(sender);
    }
    const job = { stop, playing: false };
    jobs.set(sender, job);
    sender.once('destroyed', stop);
    try {
      await waitForVoice();
      signal.throwIfAborted();
      const settings = loadSettings();
      const chunks: Uint8Array[] = [];
      await engine.synthesize(text, {
        ...settings, character: { ...settings.character, voice },
        call: { ...settings.call, speed: speed ?? settings.call.speed },
      }, signal, bytes => chunks.push(bytes));
      signal.throwIfAborted();
      job.playing = true;
      return Buffer.concat(chunks);
    } catch {
      if (!signal.aborted) { stop(); issue('voice.tts.unavailable'); }
      return null;
    }
  });
  // スピーカーから聞こえる見本を人の発言として送らない。
  return () => { for (const job of jobs.values()) if (job.playing) return true; return false; };
}
