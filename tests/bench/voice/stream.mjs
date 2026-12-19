// アプリの stt.mjs（createTranscriber）を実時間で動かし、話し終わりから確定・（後補正つきなら）送信可能までの時間と途中表示の回数を測る。
// 音声は 20ms ごとのフレームに切って実時間で流す（アプリの voice の窓と同じ）。音の後ろには区切りを超える無音を流す。
// 後補正つきのエンジンで speculate を渡すと、無音が afterMs 続いた時点で最後の途中結果を先読みで直し始め、
// 声が戻ったら中止する（中止は無駄呼びとして数える）。確定した文が先読みした文と同じなら、先読みの結果をそのまま使う。
import { createTranscriber, DEFAULT_CUT } from '../../../src/main/voice/stt.mjs';
import { rmsOfS16 } from '../../../src/main/voice/pcm.mjs';

const FRAME_MS = 20;
const FRAME_BYTES = 16_000 * 2 * FRAME_MS / 1000;   // 640 バイト（20ms）
const TAIL_MS = 1500;                                // 音の後に流す無音（区切り 600ms を確実に超える）
const TIMEOUT_MS = 20_000;                           // 1 発話の上限
const VOICED_THRESHOLD = 0.012;                      // src/main/voice/stt.mjs の VOICED_THRESHOLD と同じ
const DEFAULT_SPECULATE_AFTER_MS = 350;              // 無音がこれだけ続いたら先読みを始める（短い詰まりでは呼ばない）

export function runStream({ engine, pcm, language, cut = DEFAULT_CUT, speculate }) {
  return new Promise((resolve) => {
    let t0 = performance.now();
    let finished = false;
    let timer, tick;
    const corrected = typeof engine.correctText === 'function';
    const afterMs = corrected && speculate ? (speculate.afterMs ?? DEFAULT_SPECULATE_AFTER_MS) : 0;
    const events = [];
    let lastPartial = '';
    let lastVoiceAt = null;
    let spec = null;
    const specStats = { fired: 0, wasted: 0, reused: 0, direct: 0 };
    let finalEvent = null, finalAt = 0;
    let gotError = null;

    const client = {
      model: engine.name,
      transcribe: (buffer, kind, { language: lang }) => engine.transcribe(buffer, { language: lang }),
    };

    function cancelSpec() {
      if (!spec) return;
      specStats.wasted++;
      try { spec.controller.abort(); } catch { /* 既に終わっている */ }
      spec = null;
    }

    function fireSpec() {
      if (!corrected || !afterMs || spec || !lastPartial) return;
      const text = lastPartial;
      const controller = new AbortController();
      const s = { text, startedAt: performance.now(), controller, result: null };
      s.promise = Promise.resolve()
        .then(() => engine.correctText(text, { language, signal: controller.signal }))
        .then((r) => { s.result = r; }, (e) => { s.result = { text, raw: text, changed: false, accepted: false, reason: 'error', ms: 0, error: String(e?.message ?? e) }; });
      spec = s;
      specStats.fired++;
    }

    const t = createTranscriber({
      client, language, cut,
      emit: (event) => {
        events.push({ ...event, at: performance.now() });
        if (event.type === 'partial') {
          lastPartial = event.text;
          if (spec && spec.text.trim() !== String(lastPartial).trim()) cancelSpec();
        } else if (event.type === 'final') {
          if (finished) return;
          finalEvent = event;
          finalAt = performance.now();
          void finishWithCorrection();
        } else if (event.type === 'error') {
          gotError = event;
          void finishWithCorrection();
        }
      },
    });

    async function finishWithCorrection() {
      if (finished) return;
      if (gotError) { finish({ type: 'error', code: gotError.code ?? 'error' }); return; }
      const event = finalEvent;
      const raw = event.text ?? '';
      let finalText = raw, info = null, finalToReadyMs = 0;
      if (corrected) {
        let result = null;
        const s = spec;
        if (s && s.text.trim() === String(raw).trim()) {
          await s.promise;
          if (s.result) { result = s.result; specStats.reused++; }
        } else if (s) {
          cancelSpec();
        }
        if (!result) {
          specStats.direct++;
          result = await engine.correctText(raw, { language });
        }
        info = { changed: result.changed, accepted: result.accepted, reason: result.reason, llmMs: Math.round(result.ms), usage: result.usage ?? null };
        finalText = result.text;
        finalToReadyMs = Math.round(performance.now() - finalAt);
      }
      const speechEndToReadyMs = lastVoiceAt != null ? Math.round(performance.now() - lastVoiceAt) : null;
      finish({ type: 'final', text: finalText, raw, info, finalToReadyMs, speechEndToReadyMs, speechEndToFinalMs: event.speechEndToFinalMs });
    }

    function finish(r) {
      if (finished) return;
      finished = true;
      clearInterval(tick);
      clearTimeout(timer);
      const parts = events.filter(e => e.type === 'partial');
      const gaps = parts.slice(1).map((e, i) => e.at - parts[i].at).sort((a, b) => a - b);
      const out = {
        text: r.type === 'final' ? r.text : '',
        rawText: r.type === 'final' ? r.raw : '',
        error: r.type === 'error' ? (r.code ?? 'error') : null,
        speechEndToFinalMs: r.type === 'final' ? r.speechEndToFinalMs : null,
        partialCount: parts.length,
        partialFirstMs: parts.length ? Math.round(parts[0].at - t0) : null,
        partialGapMs: gaps.length ? Math.round(gaps[Math.floor(gaps.length / 2)]) : null,
        tookMs: Math.round(performance.now() - t0),
        correction: r.info ? { ...r.info, finalToReadyMs: r.finalToReadyMs, speechEndToReadyMs: r.speechEndToReadyMs } : null,
        speculation: corrected ? { ...specStats } : null,
      };
      if (spec) { try { spec.controller.abort(); } catch { /* 既に終わっている */ } spec = null; }
      t.close();
      resolve(out);
    }

    const frames = [];
    for (let at = 0; at < pcm.length; at += FRAME_BYTES) frames.push(new Uint8Array(pcm.subarray(at, at + FRAME_BYTES)));
    const silence = new Uint8Array(FRAME_BYTES);
    const tail = Math.ceil(TAIL_MS / FRAME_MS);
    let i = 0;
    t0 = performance.now();
    tick = setInterval(() => {
      if (finished) return;
      const now = performance.now();
      const frame = i < frames.length ? frames[i] : i < frames.length + tail ? silence : null;
      i++;
      if (frame) {
        if (rmsOfS16(frame) >= VOICED_THRESHOLD) {
          lastVoiceAt = now;
          if (spec) cancelSpec();
        }
        t.push(frame);
      }
      if (afterMs && !spec && !finalEvent && lastPartial && lastVoiceAt != null && (now - lastVoiceAt) >= afterMs) fireSpec();
    }, FRAME_MS);
    timer = setTimeout(() => finish({ type: 'error', code: 'timeout' }), TIMEOUT_MS);
  });
}
