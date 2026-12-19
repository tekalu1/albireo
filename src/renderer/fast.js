// 設定とオンボーディングで共通の決定モデルの状態。キーの値は保存の呼び出しにだけ渡す。
const api = window.albireo;
let saving = false;
export async function saveFast(fast) {
  if (saving) return false;
  saving = true;
  const way = fast.way === "or" ? "openrouter" : fast.way || undefined;
  try {
    await api.invoke("settings:set", { fast: { enabled: fast.on, way } });
    return true;
  } catch { return false; }
  finally { saving = false; }
}

export async function verifyFast(value) {
  try {
    const r = await api.invoke("fast:testKey", { value });
    if (value && (r.ok || r.issue)) await api.invoke("secrets:set", { name: "OPENROUTER_API_KEY", value });
    return r;
  } catch { return { ok: false, error: "net" }; }
}

export async function loadFast(fast, saved, sync, issue) {
  fast.on = !!saved?.enabled;
  fast.way = saved?.way === "openrouter" ? "or" : saved?.way || null;
  const state = await api.invoke("fast:state").catch(() => null);
  if (!state) return;
  const device = (info) => {
    fast.accelerator = info.memoryEnough ? info.accelerator : null;
    fast.mem = info.memoryEnough && info.accelerator !== "cpu";
  };
  device(state);
  if (state.hasKey) issue(state.issue);
  api.on("fast:openRouterIssue", issue);
  const update = (st, got, need) => {
    Object.assign(fast.dl, { st: st === "network" ? "stop" : st, got, need: need || 0 });
  };
  const d = state.download;
  update(d.state, d.received, d.missing);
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
  if (fast.on && fast.mem && fast.way === "local" && d.state === "none") {
    fast.dl.st = "run";
    api.invoke("onboarding:startDownload", { id: "fast" }).catch(() => {});
  }
  return d.total;
}
