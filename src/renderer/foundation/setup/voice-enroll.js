// 自分の声を覚える欄（オンボーディングと設定で共通）。土台の部品（foundation/setup/）。
// 短い文を 3 つ、1 つずつ見せて読んでもらう。読み終えたら（声のあとに少し黙ったら）自動で次の文へ進む。
// - 音は 1 文ずつ切り出し（voice/enroll-cut.mjs）、3 文そろったら voice:enrollEnd で本体へ渡して、手元からは消す。音はどこにも保存しない
// - 本体が覚えるのは声の特徴だけ（src/main/voice/voice-profile.ts）。途中でやめたら voice:enrollCancel で、前に覚えた声をそのまま残す
// - 覚えている間は、本体が通話の聞き取りを止める（voice:enrollBegin）
// - 画面写し（shot）では、マイクも IPC も使わず、show() で決めた形を描くだけ
// 秒・px は書かない（トークンだけ。tools/lint-ui.py）。
import { CaptureError, createCapture } from "../../voice/capture.mjs";
import { createEnrollCut } from "../../voice/enroll-cut.mjs";
import { esc, fmt, platformKey, stat, spin } from "./parts.js";

const A = () => window.Albireo;
const t = (k) => A().i18n.t(k);
const api = () => window.albireo;
/** 読んでもらう文の数（本体の ENROLL_SENTENCES と同じ） */
export const ENROLL_LINES = 3;
/** マイクの音量の見せ方（音の強さ → 棒の高さ。設定の音量の棒と同じくらいに振れるように） */
const LEVEL_GAIN = 6;
const FAIL = {
  short: "pt.ve.fail.short", model: "pt.ve.fail.model", storage: "pt.ve.fail.storage", busy: "pt.ve.fail.busy",
  denied: "pt.ve.fail.denied", nodevice: "pt.ve.fail.nodevice", micbusy: "pt.ve.fail.micbusy", audio: "pt.ve.fail.audio",
};
/** 失敗の理由ごとの言葉の鍵（試験用に出す） */
export const ENROLL_FAIL_KEYS = FAIL;

/**
 * マイクを開く・録音の準備で落ちた理由を、欄に出す失敗の種類にする。
 * capture.mjs の CaptureError の理由（denied・no-device・busy・unavailable）を分ける。
 * unavailable（Worklet の読み込み・AudioContext の失敗など、マイクの許可と関係ないもの）や分からない例外は audio にして、
 * 「マイクの許可を確かめて」とは言わない
 * @param {unknown} error
 * @returns {"denied" | "nodevice" | "micbusy" | "audio"}
 */
export function enrollFailReason(error) {
  if (!(error instanceof CaptureError)) return "audio";
  if (error.reason === "denied") return "denied";
  if (error.reason === "no-device") return "nodevice";
  if (error.reason === "busy") return "micbusy";
  return "audio";
}

const btn = (label, act, variant = "solid") => `<button class="ui-btn st-tbtn" type="button" data-variant="${variant}" data-ve="${act}">${esc(label)}</button>`;

/** 欄の中身（phase：rec・save・done・fail。off は空） */
function enrollHTML(s) {
  const ui = A().ui;
  if (s.phase === "off") return "";
  if (s.phase === "save") return `<div class="ve" data-phase="save">${stat("busy", t("pt.ve.save"))}</div>`;
  if (s.phase === "done") return `<div class="ve" data-phase="done">${stat("ok", t("pt.ve.done"))}</div>`;
  if (s.phase === "fail") {
    const key = FAIL[s.reason] || FAIL.short;
    return `<div class="ve" data-phase="fail"><p class="ve-msg">${ui.icon("alert", "sm")}<span>${esc(t(s.reason === "storage" ? platformKey(key, isMac()) : key))}</span></p>
      <div class="ve-acts">${btn(t("pt.ve.cancel"), "cancel", "")}${btn(t("pt.ve.again"), "start", "pri")}</div></div>`;
  }
  const n = Math.min(s.i, ENROLL_LINES - 1);
  return `<div class="ve" data-phase="rec" role="group" aria-label="${esc(t("pt.ve.title"))}">
    <div class="ve-head"><span class="ve-step">${esc(fmt("pt.ve.step", { i: n + 1, n: ENROLL_LINES }))}</span><span class="ui-meter ve-meter" role="img" aria-label="${esc(t("pt.ve.aria.level"))}"></span></div>
    <p class="ve-line" aria-live="polite">${esc(t(`pt.ve.line${n + 1}`))}</p>
    <p class="ve-hint"${s.retry ? ' data-s="warn"' : ""}>${esc(t(s.retry ? "pt.ve.retry" : "pt.ve.read"))}</p>
    <span class="ve-bar" aria-hidden="true"><i></i></span>
    <div class="ve-acts">${btn(t("pt.ve.cancel"), "cancel", "")}</div>
  </div>`;
}

/**
 * @param {{ deviceId?: () => string, shot?: boolean, isMac?: () => boolean, onUpdate?: (s: object) => void, onEnd?: (ok: boolean) => void }} o
 *   onUpdate は形が変わるたび（呼ぶ側の行の言葉を合わせる）。onEnd は覚えた（true）・やめた（false）とき
 */
export function createEnroll({ deviceId = () => "", shot = false, isMac = () => api().platform === "darwin", onUpdate = () => {}, onEnd = () => {} } = {}) {
  const s = { phase: "off", i: 0, retry: false, reason: "" };
  let host = null, setLevel = null, cap = null, ctx = null, cut = null, samples = [], begin = null, run = 0;

  function paint() {
    if (!host) return;
    const ui = A().ui;
    host.hidden = s.phase === "off";
    host.innerHTML = enrollHTML(s);
    ui.mount(host);
    host.querySelectorAll('[data-s="busy"] .ico').forEach(spin);
    host.querySelectorAll("[data-ve]").forEach((b) => b.addEventListener("click", () => (b.dataset.ve === "start" ? start() : cancel())));
    const bar = host.querySelector(".ve-bar i");
    bar?.style.setProperty("--p", String(Math.min(s.i, ENROLL_LINES) / ENROLL_LINES));
    const m = host.querySelector(".ve-meter");
    setLevel = m ? ui.meter(m) : null;
    if (shot) setLevel?.(.42);
  }
  function set(next) { Object.assign(s, next); paint(); onUpdate(s); }

  async function stopMic() {
    const c = cap, x = ctx;
    cap = null; ctx = null; setLevel?.(0);
    await c?.stop().catch(() => {});
    await x?.close().catch(() => {});
  }
  function drop() { samples = []; cut?.reset(); cut = null; }

  async function finish(id) {
    await stopMic();
    if (id !== run) return;
    set({ phase: "save", i: ENROLL_LINES, retry: false });
    const ready = await begin;
    if (id !== run) return;
    if (!ready?.ok) { drop(); fail("model"); return; }
    const list = samples;
    samples = [];   // 送ったら手元には残さない
    const r = await api().invoke("voice:enrollEnd", { samples: list }).catch(() => ({ ok: false, reason: "model" }));
    list.length = 0;
    if (id !== run) return;
    if (r.ok) { set({ phase: "done" }); A().ui.sfx("done"); onEnd(true); }
    else fail(r.reason);
  }
  function fail(reason) {
    set({ phase: "fail", reason });
    A().ui.sfx("close");
  }
  function onFrame(frame, id) {
    if (id !== run || !cut) return;
    setLevel?.(Math.min(1, frame.rms * LEVEL_GAIN));
    const r = cut.push(frame);
    if (r === "retry") { set({ retry: true }); return; }
    if (r !== "done") return;
    samples.push(cut.take());
    A().ui.sfx("tick");
    if (samples.length >= ENROLL_LINES) { cut = null; void finish(id); return; }
    set({ i: samples.length, retry: false });
  }

  async function start() {
    const id = ++run;
    drop();
    set({ phase: "rec", i: 0, retry: false, reason: "" });
    if (shot) return;
    begin = api().invoke("voice:enrollBegin").catch(() => ({ ok: false }));
    cut = createEnrollCut();
    try {
      ctx = new AudioContext();
      // 選んだマイクが外されていたら、既定のマイクで覚える（capture.mjs の fallback）
      cap = createCapture({ context: ctx, deviceId: deviceId() || "", fallback: true, onFrame: (fr) => onFrame(fr, id) });
      await cap.start();
    } catch (e) {
      if (id !== run) return;
      const reason = enrollFailReason(e);
      // 理由を捨てない（マイクと関係のない失敗を、画面だけでなく開発者ツールからも追えるように）
      console.warn(`[voice-enroll] could not start the mic (${reason})`, e, e?.cause ?? "");
      await stopMic(); drop();
      api().invoke("voice:enrollCancel").catch(() => {});
      fail(reason);
      return;
    }
    // 本体が別の窓で覚えている途中・部品が用意できないときは、読み終わるのを待たずに知らせる
    const ready = await begin;
    if (id === run && !ready?.ok && s.phase === "rec") {
      await stopMic(); drop();
      api().invoke("voice:enrollCancel").catch(() => {});
      fail(ready?.reason === "busy" ? "busy" : "model");
    }
  }
  /** やめる（前に覚えた声はそのまま残る） */
  async function cancel() {
    const was = s.phase;
    ++run;
    await stopMic(); drop();
    if (!shot && (was === "rec" || was === "save" || was === "fail")) api().invoke("voice:enrollCancel").catch(() => {});
    set({ phase: "off", i: 0, retry: false, reason: "" });
    if (was !== "off") { A().ui.sfx("close"); onEnd(false); }
  }

  return {
    state: s,
    /** 欄を置く場所（描き直したら毎回渡し直す） */
    mount(el) { host = el; paint(); },
    start,
    cancel,
    /** 終わった欄（覚えた・失敗）を閉じる。覚えている途中ならやめる */
    close() { if (s.phase === "rec" || s.phase === "save") return cancel(); set({ phase: "off" }); return Promise.resolve(); },
    /** 画面写し：決めた形を描く（マイクも IPC も使わない） */
    show(phase, i = 0, extra = {}) { set({ phase, i, retry: false, reason: "", ...extra }); },
    active: () => s.phase === "rec" || s.phase === "save",
  };
}
