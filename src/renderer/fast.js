// 設定とオンボーディングで共通の決定モデルの状態。キーの値は保存の呼び出しにだけ渡す。
const api = window.albireo;
// 保存は順番に 1 つずつ行う（前の保存が終わる前に押された操作も、黙って捨てずに続けて保存する）
let saving = Promise.resolve();
export function saveFast(fast) {
  const way = fast.way === "or" ? "openrouter" : fast.way || undefined;
  const patch = { fast: { enabled: fast.on, way } };
  const run = async () => {
    try {
      await api.invoke("settings:set", patch);
      return true;
    } catch { return false; }
  };
  const result = saving.then(run, run);
  saving = result.then(() => undefined, () => undefined);
  return result;
}

export async function verifyFast(value) {
  let r;
  try { r = await api.invoke("fast:testKey", { value }); }
  catch { return { ok: false, error: "net" }; }
  if (value && (r.ok || r.issue)) {
    // 鍵は通ったが保存できなかった。「つながらない」ではなく保存の失敗として返す
    try { await api.invoke("secrets:set", { name: "OPENROUTER_API_KEY", value }); }
    catch { return { ok: false, error: "save" }; }
  }
  return r;
}

export async function loadFast(fast, saved, sync, issue) {
  fast.on = !!saved?.enabled;
  fast.way = saved?.way === "openrouter" ? "or" : saved?.way || null;
  const device = (info) => {
    fast.accelerator = info.memoryEnough ? info.accelerator : null;
    fast.mem = info.memoryEnough && info.accelerator !== "cpu";
  };
  const update = (st, got, need) => {
    Object.assign(fast.dl, { st: st === "network" ? "stop" : st, got, need: need || 0 });
  };
  // 状態の読み込みに失敗しても、あとから届く知らせ（鍵の停止・ダウンロードの進み）は受け取れるようにする
  api.on("fast:openRouterIssue", issue);
  api.on("onboarding:progress", (p) => {
    if (p.id === "stt" && p.done && !fast.mem) {
      // 初回は音声の実行系を取得して初めて GPU を確認できる。
      api.invoke("fast:state").then(info => {
        device(info);
        if (fast.mem) sync(true);
      }).catch(() => {});
    }
    if (p.id !== "fast") return;
    update(p.error?.split(".").pop() || (p.done ? "ok" : p.received === p.total ? "verify" : "run"), p.received, p.missing);
    sync();
  });
  const state = await api.invoke("fast:state").catch(() => null);
  if (!state) return;
  device(state);
  if (state.hasKey) issue(state.issue);
  const d = state.download;
  update(d.state, d.received, d.missing);
  if (fast.on && fast.mem && fast.way === "local" && d.state === "none") {
    fast.dl.st = "run";
    api.invoke("onboarding:startDownload", { id: "fast" }).catch(() => {});
  }
  return d.total;
}
