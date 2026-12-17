import { DEFAULT_AGENT, type AgentProfile } from '@shared/agent';
import type { ToolDef } from '@shared/tools';

// 既定の Fireworks で操作先が PC だけなら、会話と操作で同じモデルを二重に呼ばない。
export function directDesktop(profile: AgentProfile, tools: ToolDef[]) {
  return profile.kind === 'fireworks' && profile.baseUrl === DEFAULT_AGENT.baseUrl && profile.model === DEFAULT_AGENT.model &&
    tools.length > 0 && tools.every(t => t.name.startsWith('computer_') && t.name !== 'computer_use');
}

// 会話と PC 操作の両方のモデルを、依頼単位で監視する。
// 起動・待機・要素の読み取りは道具ごとに時間がかかるので、全体の固定期限ではなく「道具が動いていない時間」で止める。
// 道具を始めた時・結果が返った時に計り直し、同じ失敗が続くか、同じ一覧を読み続けた時だけ止める。
export function operationWatch(request: string, progress: (text: string) => void) {
  const english = !/[ぁ-んァ-ヶ一-龠]/.test(request);
  const controller = new AbortController();
  const start = Date.now();
  const IDLE = 18_000;
  const toolIdle: Record<string, number> = { computer_open: 30_000, computer_calculate: 45_000 };
  let phase = '';
  let notice: NodeJS.Timeout | undefined;
  let deadline: NodeJS.Timeout | undefined;
  const reads = new Map<string, number>();
  let lastError = '';
  let sameErrors = 0;
  let extended = false;
  let extendedUntil: number | null = null;
  let currentIdle = IDLE;
  function clear() {
    clearTimeout(notice);
    clearTimeout(deadline);
  }
  function fail() {
    clear();
    controller.abort();
  }
  function arm() {
    clearTimeout(deadline);
    let ms = currentIdle;
    if (extendedUntil !== null) ms = Math.min(ms, Math.max(0, extendedUntil - Date.now()));
    deadline = setTimeout(fail, ms);
  }
  function begin(name = '', input?: unknown) {
    phase = name;
    currentIdle = toolIdle[name] ?? IDLE;
    // 「完了まで待って」のように利用者が明示した待機だけ、道具の期限を一度加算する。
    // モデルが自分で wait を繰り返しても、全体の期限は延ばさない。
    if (name === 'computer_wait_until') {
      const ms = input && typeof input === 'object' && 'timeoutMs' in input ? input.timeoutMs : 10_000;
      if (typeof ms === 'number' && ms >= 500 && ms <= 60_000) {
        currentIdle = Math.max(currentIdle, ms + 5_000);
        if (!extended && /待っ|待つ|待ち|待機|\b(?:wait|until)\b/i.test(request)) {
          extended = true;
          extendedUntil = start + 18_000 + ms;
          currentIdle = Math.max(currentIdle, ms + 18_000);
        }
      }
    }
    if (!notice) startNotice();
    arm();
  }
  function startNotice() {
    notice = setTimeout(() => {
      const browser = phase.startsWith('browser_');
      const opening = phase === 'computer_open' || phase === 'computer_calculate';
      if (english) progress(browser ? 'I’m checking the page. ' : opening ? 'I’m checking the app window. ' : 'I’m checking the requested action. ');
      else if (browser) progress('ページの表示を確認しています。');
      else if (opening) progress('アプリの表示を確認しています。');
      else if (phase === 'computer_windows') progress('操作する窓を探しています。');
      else if (phase === 'computer_elements') progress('窓の中の項目を確認しています。');
      else if (phase === 'computer_wait_until') progress('画面の変化を待っています。');
      else if (phase === 'computer_type') progress('入力結果を確認しています。');
      else progress('操作の状況を確認しています。');
    }, Math.max(0, 5000 - (Date.now() - start)));
  }
  function observe(name: string, result: unknown) {
    if (typeof result !== 'string') return;
    if (deadline) arm();
    if (/^computer\.\w+$/.test(result) || result === 'Tool failed') {
      sameErrors = lastError === result ? sameErrors + 1 : 1;
      lastError = result;
      if (sameErrors >= 3) fail();
      return;
    }
    if (['computer_windows','computer_elements','browser_snapshot'].includes(name)) {
      const key = name + result;
      const count = (reads.get(key) ?? 0) + 1;
      reads.set(key,count);
      if (count >= 5) fail();
    } else if (name !== 'computer_use') {
      reads.clear();
      lastError = '';
      sameErrors = 0;
    }
  }
  return {
    begin, clear, observe, signal:controller.signal,
    get active() { return !!deadline; },
    failure: english ? 'I couldn’t verify that the action completed, so I stopped.' : '操作の完了を確認できなかったので、ここで止めました。',
  };
}

// 単独の起動・計算は実測した結果で完結する。確認のための再実行を避ける。
export function operationReply(content: string, request: string): string | undefined {
  const labels: Record<string,[string,string]> = {
    explorer:['新しいエクスプローラーの窓','a new File Explorer window'],
    downloads:['ダウンロードフォルダー','Downloads'], documents:['ドキュメントフォルダー','Documents'],
    desktop:['デスクトップフォルダー','the Desktop folder'], notepad:['新しいメモ帳','a new Notepad window'],
    calculator:['電卓','Calculator'], settings:['設定','Settings'], display:['ディスプレイ設定','Display settings'],
    paint:['ペイント','Paint'],
  };
  try {
    const { opened, display, window } = JSON.parse(content);
    // 窓を確認できていない結果（unverified）は、完了した文にしない。モデルに続きを調べさせる。
    if (!Number.isInteger(window)) return;
    const ja = /[ぁ-んァ-ヶ一-龠]/.test(request);
    if (display) return ja ? '電卓の' + display + '。' : 'Calculator: ' + display + '.';
    if (typeof opened !== 'string') return;
    if (Object.hasOwn(labels,opened)) return ja ? labels[opened][0] + 'を開きました。' : 'I opened ' + labels[opened][1] + '.';
    const name = opened.replace(/の?(?:アプリ)$/, '').trim();
    if (name && name.length <= 40) return ja ? name + 'を開きました。' : 'I opened ' + name + '.';
  } catch { /* 確認できた結果がない */ }
}
