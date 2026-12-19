// Albireo: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の desktop/computer-overlay.cjs を写したもの（commit 8310b60）。
// Albireo では AI のカーソルだけを表示し、最後の操作から 6 秒間 Esc で停止できるようにする。
// オーバーレイの窓だけを setContentProtection(true) で撮影から外す。Pleiad 本体の窓には掛けない（契約）。
// macOS: 座標は point のまま（DIP = point）。全画面の Space にも出す。Esc に ⌘Esc も足す（⌥⌘Esc は強制終了なので奪わない）。
const path = require('node:path');

// 停止後に同じ操作から遅れて届く通知を無視する時間は従来どおり。
const TIMING = { idleMs: 6000, stopMs: 1500, exitMs: 260, keepMs: 60_000, escapeWaitMs: 3000 };

/**
 * @param {object} options
 * @param {{ BrowserWindow, globalShortcut, screen }} options.electron
 * @param {(message: object) => void} options.post  core へ送る（worker.postMessage）
 * @param {(owner: string|null) => any} [options.onEscape]  物理の Esc を拾った。押したままの入力を離し、以後の input を stopped にする（desktop/computer の担当）
 * @param {() => boolean|undefined} [options.reducedMotion]  true / false で描画側の判定を上書き（確認用）。undefined なら描画側が OS の設定を読む
 * @param {boolean} [options.contentProtection]  オーバーレイの窓を撮影から外す（既定 true。確認で写したいときだけ false）
 * @param {string} [options.platform]  process.platform（試験で差し替える）
 */
function createComputerOverlay({ electron, post, makeClickThrough, onEscape, reducedMotion, contentProtection = true, timing, platform = process.platform, log = (...args) => console.warn('[computer-overlay]', ...args),
  page = path.join(__dirname, 'computer-overlay.html'), preload = path.join(__dirname, 'computer-overlay-preload.cjs') }) {
  const { BrowserWindow, globalShortcut, screen } = electron;
  const T = { ...TIMING, ...timing };
  const mac = platform === 'darwin';
  let handler = onEscape;
  let armed; // undefined = まだ便りが無い / null = 持ち主なし / 文字列 = 持ち主
  let cur = null;
  let escRegistered = false, suspended = 0, closed = false;
  const entries = new Map(); // display.id → { display, win, loaded, queue, destroyTimer }

  // ------------------------------------------------------------------ 窓
  function send(entry, payload) {
    if (!entry.win || entry.win.isDestroyed?.()) return;
    if (!entry.loaded) { entry.queue.push(payload); return; }
    entry.win.webContents.send('pleiad:computer-overlay', payload);
  }

  function createEntry(display) {
    const win = new BrowserWindow({
      ...display.bounds, show: false, transparent: true, backgroundColor: '#00000000', frame: false, thickFrame: false, hasShadow: false,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true,
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
    });
    const entry = { display, win, loaded: false, queue: [], destroyTimer: null };
    win.setAlwaysOnTop(true, 'screen-saver');
    if (mac) win.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true }); // 全画面のアプリの Space でもカーソルを出す
    makeClickThrough(win);
    if (contentProtection) win.setContentProtection(true);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.webContents.once('did-finish-load', () => {
      entry.loaded = true;
      for (const payload of entry.queue.splice(0)) send(entry, payload);
    });
    win.webContents.on('render-process-gone', () => dropEntry(entry));
    win.on('closed', () => { if (entries.get(entry.display.id) === entry) entries.delete(entry.display.id); });
    win.loadFile(page).catch(error => log('load failed:', error?.message ?? error));
    return entry;
  }

  function entryFor(display) {
    let entry = entries.get(display.id);
    if (entry?.win.isDestroyed?.()) { entries.delete(display.id); entry = null; }
    if (!entry) { entry = createEntry(display); entries.set(display.id, entry); }
    entry.display = display;
    clearTimeout(entry.destroyTimer);
    return entry;
  }

  function dropEntry(entry) {
    clearTimeout(entry.destroyTimer);
    if (entries.get(entry.display.id) === entry) entries.delete(entry.display.id);
    if (cur?.entry === entry) { clearTimers(cur); cur = null; releaseEscape(); }
    try { if (!entry.win.isDestroyed()) entry.win.destroy(); } catch { /* 破棄済み */ }
  }

  function park(entry) {
    // 次の操作で使い回す。しばらく使わなければ破棄する（窓 1 つにつき描画のプロセスが 1 つ付く）
    try { if (!entry.win.isDestroyed()) entry.win.hide(); } catch { /* 破棄済み */ }
    clearTimeout(entry.destroyTimer);
    entry.destroyTimer = setTimeout(() => dropEntry(entry), T.keepMs);
    entry.destroyTimer.unref?.();
  }

  /** カーソルが引き終わってから隠す。同じ窓をすぐ使い直したら（entryFor）取り消す */
  function parkLater(entry, ms) {
    clearTimeout(entry.destroyTimer);
    entry.destroyTimer = setTimeout(() => park(entry), ms);
  }

  function place(entry) {
    // 倍率の違うモニターでは、作った直後の bounds が主モニターの倍率で丸められることがある。出す前に決め、出した後にもう一度合わせる
    const { bounds } = entry.display;
    entry.win.setBounds(bounds);
    entry.win.showInactive();
    entry.win.setAlwaysOnTop(true, 'screen-saver');
    const now = entry.win.getBounds?.();
    if (now && (now.x !== bounds.x || now.y !== bounds.y || now.width !== bounds.width || now.height !== bounds.height)) entry.win.setBounds(bounds);
  }

  // ------------------------------------------------------------------ ディスプレイと座標
  /** core の display（{ id, index, bounds(物理), scale } か番号）を Electron の display にする */
  function findDisplay(spec) {
    const all = screen.getAllDisplays();
    if (spec && typeof spec === 'object' && spec.bounds) {
      const cx = spec.bounds.x + spec.bounds.width / 2, cy = spec.bounds.y + spec.bounds.height / 2;
      for (const d of all) {
        const r = mac ? d.bounds : screen.dipToScreenRect(null, d.bounds); // macOS は core の座標も point
        if (cx >= r.x && cx < r.x + r.width && cy >= r.y && cy < r.y + r.height) return d;
      }
    }
    const id = spec && typeof spec === 'object' ? spec.id : spec;
    const index = spec && typeof spec === 'object' ? spec.index : spec;
    return all.find(d => d.id === id) ?? (Number.isInteger(index) ? all[index - 1] : undefined) ?? null;
  }

  /** 物理の仮想デスクトップ座標 → その窓の中の DIP */
  function toLocal(entry, point) {
    const dip = mac ? point : screen.screenToDipPoint ? screen.screenToDipPoint({ x: point.x, y: point.y }) : { x: point.x / (entry.display.scaleFactor || 1), y: point.y / (entry.display.scaleFactor || 1) };
    return { x: dip.x - entry.display.bounds.x, y: dip.y - entry.display.bounds.y };
  }

  // ------------------------------------------------------------------ Esc
  // RegisterHotKey は修飾キーまで一致しないと反応しない。エージェントが Shift・Ctrl・Alt を押したままにしている最中（hold_key・keyDown）は
  // 素の Esc が合わず、止めたいときに限って止まらない（2026-10-01 に本物で確認）。修飾キーつきの Esc も同じ手で握る。
  // Ctrl+Shift+Esc はタスクマネージャーの起動なので奪わない
  const ESC_WITH_MODIFIERS = mac
    ? ['Shift+Escape', 'Control+Escape', 'Alt+Escape', 'Control+Alt+Escape', 'Alt+Shift+Escape', 'Control+Shift+Escape', 'Control+Alt+Shift+Escape',
      'Command+Escape', 'Command+Shift+Escape', 'Control+Command+Escape', 'Control+Command+Shift+Escape']
    : ['Shift+Escape', 'Control+Escape', 'Alt+Escape', 'Control+Alt+Escape', 'Alt+Shift+Escape'];
  const extraEsc = new Set();
  function onKey() {
    if (!cur || cur.phase !== 'active') return;
    stop({ escape: true });
  }

  /** 操作中だけ Esc を登録する。 */
  function ensureEscape() {
    if (!cur || cur.phase !== 'active' || suspended || escRegistered) return; // 注入の間だけ外している。戻すときにもう一度握る
    let ok = false;
    try { ok = globalShortcut.register('Escape', onKey); } catch (error) { log('could not register Escape:', error?.message ?? error); }
    if (ok) {
      escRegistered = true;
      for (const accelerator of ESC_WITH_MODIFIERS) { // 握れなくても（ほかのアプリが持っている）素の Esc があれば足りる
        try { if (globalShortcut.register(accelerator, onKey)) extraEsc.add(accelerator); } catch { /* 無視 */ }
      }
    } else log('could not register Escape (another app holds it)');
  }

  function releaseEscape() {
    if (!escRegistered) return;
    escRegistered = false;
    for (const accelerator of extraEsc) { try { globalShortcut.unregister(accelerator); } catch { /* 解除済み */ } }
    extraEsc.clear();
    try { globalShortcut.unregister('Escape'); } catch { /* 解除済み */ }
  }

  /**
   * 自分で注入する Esc で止まらないように、送る前に外し、送った後に戻す（desktop/computer が key / keyDown の Escape の前後で使う）。
   * 戻す関数を返す。入れ子でも数える
   */
  function suspendEscape() {
    suspended++;
    releaseEscape();
    let resumed = false;
    return () => {
      if (resumed) return;
      resumed = true;
      suspended--;
      if (suspended || !cur || cur.phase !== 'active') return;
      ensureEscape();
    };
  }

  async function withEscapeSuspended(fn) {
    const resume = suspendEscape();
    try { return await fn(); } finally { resume(); }
  }

  // ------------------------------------------------------------------ 流れ
  function clearTimers(c) { clearTimeout(c.idleTimer); clearTimeout(c.exitTimer); c.idleTimer = c.exitTimer = null; }

  function finish(c) {
    if (cur !== c) return;
    cur = null;
    releaseEscape();
    park(c.entry);
  }

  /** 前の表示が別のディスプレイなら引っ込める（switch_display・持ち主の交代）。同じ窓なら消えかけを取り消して使い回す */
  function takeOver(entry) {
    if (!cur) return;
    clearTimers(cur);
    if (cur.entry === entry) return;
    send(cur.entry, { op: 'hide' }); parkLater(cur.entry, T.exitMs); cur = null;
  }

  function activity(message) {
    const display = findDisplay(message.display);
    if (!display) { log('unknown display for the overlay:', JSON.stringify(message.display)); return; }
    if (cur?.phase === 'stopping') {
      if (cur.owner === message.owner) return; // 止めた後の古い便り
      clearTimers(cur); const old = cur; cur = null; park(old.entry);
    }
    const entry = entryFor(display);
    const show = !cur || cur.phase !== 'active' || cur.entry !== entry;
    if (cur && cur.entry !== entry) takeOver(entry); // 操作するディスプレイが移った（switch_display）。前の窓は引っ込める
    if (!cur) cur = { entry, idleTimer: null, exitTimer: null };
    clearTimeout(cur.exitTimer);
    Object.assign(cur, { owner: message.owner, phase: 'active' });
    if (show) {
      ensureEscape();
      place(entry);
      send(entry, { op: 'show', rm: reducedMotion?.() });
    }
    if (message.cursor && Number.isFinite(message.cursor.x) && Number.isFinite(message.cursor.y)) {
      send(entry, { op: 'cursor', ...toLocal(entry, message.cursor), pressed: message.cursor.pressed === true });
    }
    clearTimeout(cur.idleTimer);
    const c = cur;
    c.idleTimer = setTimeout(hide, T.idleMs);
    c.idleTimer.unref?.();
  }

  function hide() {
    const c = cur;
    if (c?.phase !== 'active') return;
    clearTimers(c);
    c.phase = 'exiting';
    releaseEscape();
    send(c.entry, { op: 'hide' });
    c.exitTimer = setTimeout(() => finish(c), T.exitMs);
    c.exitTimer.unref?.();
  }

  /** Esc のときだけ onEscape → computer-escape。 */
  function stop({ escape }) {
    const c = cur;
    if (!c || c.phase === 'stopping') return;
    clearTimers(c);
    c.phase = 'stopping';
    releaseEscape();
    send(c.entry, { op: 'hide' });
    c.exitTimer = setTimeout(() => finish(c), T.stopMs);
    c.exitTimer.unref?.();
    if (!escape) return;
    const owner = c.owner;
    // 先に入力を離す（A）。固まっても core への知らせは必ず送る
    const released = Promise.resolve().then(() => handler?.(owner)).catch(error => log('onEscape:', error?.message ?? error));
    const wait = new Promise(resolve => { const timer = setTimeout(resolve, T.escapeWaitMs); timer.unref?.(); });
    Promise.race([released, wait]).then(() => post({ type: 'computer-escape', owner }));
  }

  /** core からの便り。扱ったら true */
  function handleMessage(message) {
    if (closed || !message || typeof message.type !== 'string') return false;
    switch (message.type) {
      case 'computer-overlay': {
        if (armed !== undefined && armed !== message.owner) return true; // 持ち主でない便りは捨てる
        if (message.state === 'activity') activity(message);
        else if (message.state === 'stopped') { if (cur && cur.owner === message.owner) stop({ escape: false }); }
        else if (message.state === 'hide') { if (cur && cur.owner === message.owner) hide(); }
        return true;
      }
      case 'computer-arm': {
        const owner = message.owner ?? null;
        armed = owner;
        if (cur && cur.owner !== owner) {
          hide();
        }
        return true;
      }
      case 'computer-stop': if (cur && cur.owner === message.owner) stop({ escape: false }); return true;
      case 'computer-turn-ended':
        if (cur && cur.owner === message.owner) hide();
        return true;
      default: return false;
    }
  }

  function onDisplayRemoved(_event, display) {
    const entry = entries.get(display.id);
    if (entry) dropEntry(entry);
  }
  function onMetricsChanged(_event, display) {
    const entry = entries.get(display.id);
    if (!entry) return;
    entry.display = display;
    if (!entry.win.isDestroyed()) entry.win.setBounds(display.bounds);
  }
  screen.on?.('display-removed', onDisplayRemoved);
  screen.on?.('display-metrics-changed', onMetricsChanged);

  /** 全部消す（core の終了・アプリの終了）。押したままの入力は desktop/computer 側が離す */
  function hideAll() {
    if (cur) { clearTimers(cur); cur = null; }
    releaseEscape();
    for (const entry of [...entries.values()]) dropEntry(entry);
  }

  function close() {
    if (closed) return;
    hideAll();
    closed = true;
    screen.removeListener?.('display-removed', onDisplayRemoved);
    screen.removeListener?.('display-metrics-changed', onMetricsChanged);
  }

  return {
    handleMessage, suspendEscape, withEscapeSuspended, hideAll, close,
    setOnEscape(fn) { handler = fn; },
    /** 確認と単体テスト用 */
    snapshot: () => ({ armed, owner: cur?.owner ?? null, phase: cur?.phase ?? null, escapeRegistered: escRegistered, windows: entries.size }),
  };
}

/** main.cjs から。worker（core の utilityProcess）のメッセージをつなぐ */
function attachComputerOverlay(worker, options = {}) {
  const electron = options.electron ?? require('electron');
  const overlay = createComputerOverlay({ ...options, electron, post: message => worker.postMessage(message) });
  worker.on('message', message => { overlay.handleMessage(message); });
  // on（once ではない）: つなぎ直した包み（切り替えの S2・付け直し。desktop/server-link.cjs）でも、次の切断で片付ける
  worker.on('exit', () => overlay.hideAll());
  return overlay;
}

module.exports = { createComputerOverlay, attachComputerOverlay, TIMING };
