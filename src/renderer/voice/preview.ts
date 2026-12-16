import type { VoicePreview } from '@shared/voice';
import { Albireo } from '../foundation';
import { createPlayer } from './player.mjs';
import { speakerSelector } from './sink';

interface Options extends Omit<VoicePreview, 'text'> {
  speakerId?: string;
  onLevel?: (value: number) => void;
  onWord?: (index: number) => void;
}

// 設定の保存を待たずに、画面で選んだ機器へ出す。窓を閉じたら再生も止まる。
export function previewVoice(text: string, { voice, speed, speakerId, onLevel, onWord }: Options) {
  const context = new AudioContext();
  const bridge = window.albireo;
  const words: string[] = Albireo().ui.words(text);
  let frame = 0, word = 0, offset = 0, stopped = false;
  let resolve!: () => void;
  const done = new Promise<void>(finish => { resolve = finish; });

  const player = createPlayer({
    context,
    onEvent({ type }) {
      if (type === 'segstart') frame = window.setInterval(tick, Math.round(1000 / 30));
      if (type === 'idle') stop();
    },
  });
  function tick() {
    const pos = player.position();
    if (pos?.total) {
      while (word < words.length && offset <= text.length * pos.elapsed / pos.total) {
        onWord?.(word);
        offset += words[word++].length;
      }
    }
    onLevel?.(Math.min(1, player.level() * 5));
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(frame);
    player.close();
    void context.close();
    void bridge.invoke('voice:previewEnd', undefined).catch(() => {});
    onLevel?.(0);
    resolve();
  }
  async function start() {
    const [bytes] = await Promise.all([
      bridge.invoke('voice:preview', { text, voice, speed }),
      speakerSelector(context)(speakerId),
      context.resume(),
    ]);
    if (stopped || !bytes?.length) return stop();
    player.seg(1);
    player.chunk(1, bytes);
    player.end(1);
  }
  void start().catch(stop);
  return { done, stop };
}

// 試しの音は通知音の ON/OFF にかかわらず、出力を切り替えてから鳴らす。
export async function testSpeaker(speakerId?: string) {
  const context = new AudioContext();
  try {
    await Promise.all([speakerSelector(context)(speakerId), context.resume()]);
    const tone = context.createOscillator();
    const volume = context.createGain();
    const now = context.currentTime;
    tone.frequency.value = 659;
    tone.frequency.setValueAtTime(880, now + 0.15);
    volume.gain.setValueAtTime(0, now);
    volume.gain.linearRampToValueAtTime(0.04, now + 0.01);
    volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
    tone.connect(volume).connect(context.destination);
    await new Promise<void>(end => {
      tone.onended = () => end();
      tone.start(now);
      tone.stop(now + 0.56);
    });
    return true;
  } catch {
    return false;
  } finally {
    await context.close();
  }
}
