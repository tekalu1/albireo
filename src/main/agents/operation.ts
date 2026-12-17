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
    // 途中の実況は既定で出さない。長引いたときだけ、短く 1 回。
    notice = setTimeout(() => progress(english ? 'Still checking.' : '確認しています。'),
      Math.max(0, 10_000 - (Date.now() - start)));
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
    failure: english ? 'I couldn’t verify the action, so I stopped.' : '操作を確認できなかったので止めました。',
  };
}

// 単独の起動・計算は実測した結果で完結する。確認のための再実行を避ける。
// 起動は画面を見れば分かるので黙る（空文字）。電卓の答えは一言だけ返す。確認できなければ undefined。
export function operationReply(content: string, request: string): string | undefined {
  try {
    const { opened, display, window } = JSON.parse(content);
    // 窓を確認できていない結果（unverified）は、完了した文にしない。モデルに続きを調べさせる。
    if (!Number.isInteger(window)) return;
    const ja = /[ぁ-んァ-ヶ一-龠]/.test(request);
    if (display) return ja ? display + '。' : display + '.';
    // 名前を問わず、確認できた起動は黙って終える（ペイントなど任意のアプリも同じ）。
    if (typeof opened === 'string' && opened.trim()) return '';
  } catch { /* 確認できた結果がない */ }
}
