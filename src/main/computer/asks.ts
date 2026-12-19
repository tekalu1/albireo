// 人に頼む欄（承認済み 2026-12-17 の 03-login・04-captcha）。星の吹き出し・パネルに出し（computer:ask）、人の答え（computer:answer）を受ける。
// - ロボットの確認（hand_to_user）: 台帳は Pleiad の core/chrome/handoff.mjs の核の写し（pleiad-host 経由）。頼むと同時に裏の窓を前に出し、
//   ［終わった］で決着させる。通ったか（AI が次に進んだか）を見て窓を戻す。
// - ログイン情報（request_login）: Pleiad の secrets.request（core/server.mjs の requestSecret）を写した頼み。Pleiad は待たずに返すが、
//   Albireo は「保存かやめたかが分かるまで道具の返事を返さない」（03-login の決めたこと）。値は本体で保存するだけで、AI には名前だけを返す。
import { setAppState } from '../app-ipc';
import { broadcast } from '../ipc/handle';
import { LOGIN_PREFIX, listSecrets, setSecret } from '../store/secrets';
import type { ComputerAnswer, ComputerAsk } from '@shared/computer';
import type { ToolResult } from '@shared/tools';
import { toolFailure } from '../tools/result';
import type { LocalTool } from './elements';
import { agentT, BROWSER_WAIT_SLICE_MS, createChromeHandoffs, normalizeSite } from './pleiad-host';
import type { BrowserHost } from './browser';

/* eslint-disable @typescript-eslint/no-explicit-any -- Pleiad の JS の部品の境目 */
type Any = any;

/** 通ったとみなして窓を戻すまでに、［終わった］の後で AI が使う道具の数（1 つ目は確かめる道具。2 つ目で先へ進んだ） */
const CHECK_TOOLS = 1;

export function createAsks({ browser, locale, session, live }: { browser: () => BrowserHost | undefined; locale: () => string; session: string; live: () => boolean }) {
  let shown: ComputerAsk | null = null;
  const show = (ask: ComputerAsk | null) => { shown = ask; broadcast('computer:ask', ask); };

  // ---------- ロボットの確認（hand_to_user） ----------
  /** ［終わった］の後に AI が使った道具の数（null は数えていない）。CHECK_TOOLS を超えたら窓を戻す */
  let afterDone: number | null = null;
  const handoffs: Any = (createChromeHandoffs as Any)({
    turnLive: () => live(),
    onAsk(_sessionId: string, { message }: { message: string | null }) {
      afterDone = null;
      setAppState({ state: 'operating', where: 'handoff' });
      show({ kind: 'handoff', message: message ?? '' });
      // 頼むと同時に裏の窓を前に出す（04-1）。焦点は取らない（browser.front）
      void browser()?.front();
    },
    onSettle(_sessionId: string, result: { kind: string }) {
      if (shown?.kind === 'handoff') show(null);
      if (result.kind === 'resumed') { afterDone = 0; setAppState({ state: 'thinking', where: null }); }
    },
  });

  /** 道具を呼ぶ直前（computer/index.ts の before）。［終わった］の後、確かめる道具の次へ進んだら窓を戻す（04：通ったら窓を星へ戻す） */
  function beforeTool(name: string) {
    if (afterDone === null) return;
    if (name === 'hand_to_user') { afterDone = null; return; }
    afterDone++;
    if (afterDone > CHECK_TOOLS) { afterDone = null; void browser()?.back(); }
  }

  // ---------- ログイン情報（request_login） ----------
  let login: { site: string; resolve(result: string | ToolResult): void } | null = null;
  const lt = (key: string, params?: object) => agentT(locale(), `browserBridge.requestLogin.${key}`, params);

  const requestLogin: LocalTool = {
    name: 'request_login',
    get description() { return lt('description'); },
    get inputSchema() {
      return {
        type: 'object',
        properties: { site: { type: 'string', description: lt('site') }, failed: { type: 'boolean', description: lt('failed') } },
        required: ['site'], additionalProperties: false,
      };
    },
    run(args, signal) {
      const site = (normalizeSite as Any)(args.site) as string | null;
      if (!site) return Promise.resolve(toolFailure(lt('invalidSite')));
      // 前の頼みが開いていれば、やめたとして閉じてから出し直す
      login?.resolve(toolFailure(lt('cancelled', { site: login.site })));
      const user = listSecrets().find(s => s.name === LOGIN_PREFIX + site)?.user;
      const failed = args.failed === true;
      setAppState({ state: 'operating', where: 'loginWait' });
      show({ kind: 'login', site, ...(failed && user ? { user } : {}), ...(failed ? { failed } : {}) });
      return new Promise<string | ToolResult>((resolve) => {
        const done = (result: string | ToolResult) => {
          signal.removeEventListener('abort', abort);
          if (login?.resolve === done) login = null;
          if (shown?.kind === 'login') show(null);
          resolve(result);
        };
        const abort = () => done(toolFailure(lt('aborted')));
        if (signal.aborted) { abort(); return; }
        signal.addEventListener('abort', abort, { once: true });
        login = { site, resolve: done };
      }).then((result) => {
        // AI に戻った直後は「考えています」（03：鍵の札 → 考えています）
        if (!signal.aborted) setAppState({ state: 'thinking', where: null });
        return result;
      });
    },
  };

  /** 人の答え（computer:answer）。パスワードはここで保存するだけで、どこにも出さない */
  async function answer(req: ComputerAnswer): Promise<{ ok: boolean }> {
    if (req.kind === 'handoff') {
      const page = await browser()?.page().catch(() => null);
      return { ok: handoffs.answer(session, page ?? {}) };
    }
    if (!login) return { ok: false };
    if ('cancel' in req) { login.resolve(toolFailure(lt('cancelled', { site: login.site }))); return { ok: true }; }
    const user = String(req.user ?? '').trim(), password = String(req.password ?? '');
    if (!user || !password.trim()) return { ok: false };
    try { setSecret(LOGIN_PREFIX + login.site, password, user); }
    catch (error) { console.warn('[computer] could not save the sign-in:', (error as Error)?.message); return { ok: false }; }
    broadcast('secrets:changed', listSecrets());
    login.resolve(lt('saved', { site: login.site }));
    return { ok: true };
  }

  /** 止めた（■・止めるキー）。開いている頼みを閉じる（窓は前に残す。人が触っている途中かもしれない） */
  function stop() {
    handoffs.forget(session);
    login?.resolve(toolFailure(lt('aborted')));
    afterDone = null;
    if (shown) show(null);
  }

  /** AI への説明に足す一文（預けてあるログインのサイトの名前だけ。値は渡さない） */
  function guide(): string {
    const sites = listSecrets().filter(s => s.name.startsWith(LOGIN_PREFIX)).map(s => s.name.slice(LOGIN_PREFIX.length));
    return lt('guide', { sites: sites.length ? sites.join(', ') : lt('none') });
  }

  return {
    handoffs: {
      ask: (sessionId: string, args: object) => handoffs.ask(sessionId, args),
      wait: (sessionId: string, opts: object) => handoffs.wait(sessionId, opts),
    },
    waitSliceMs: BROWSER_WAIT_SLICE_MS as number,
    tools: [requestLogin],
    beforeTool, answer, stop, guide,
    turnChanged: (on: boolean) => handoffs.turnChanged(session, on),
    current: () => shown,
  };
}

export type Asks = ReturnType<typeof createAsks>;
