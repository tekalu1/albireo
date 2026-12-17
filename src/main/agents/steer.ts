// 作業中に足した頼み（Pleiad の途中送信）。作業は止めず、次の区切りで AI に渡す。
//
// 写し元（Pleiad 8310b603c）:
//   - core/backends/claude-background.mjs の createInputQueue（流し込みの列。push・close・非同期の取り出し）
//   - core/backends/claude.mjs の openSteer・pendingSteers・takeDelivered（priority "next" で流し込み、
//     replay-user-messages の echo（isReplay の user）を uuid で突き合わせて「渡った」とする。uuid の無い echo は本文で当てる）
//   - core/server.mjs の pending → userMessage.delivered と、ターンの終わりまでに渡らなかった分の late（次のターンで送る）
// API の鍵で動く AI（pleiad.ts。Pleiad Agent）は stream() で session.steer に流し込み、区切りで折り込まれた知らせを echo で突き合わせる。
// 途中送信を受けられない CLI（codex など）は、Pleiad の steer = false と同じく、作業の後で送る（late）。
import { randomUUID } from 'node:crypto';

export interface SteerItem {
  id: string;
  text: string;
  via: 'voice' | 'text';
  /** 裏のシェルのジョブが終わった知らせ（人の頼みではない。画面に出さず、渡しきれなければ保留にせず新しいターンで渡す） */
  notice?: boolean;
  /** CLI に流し込んだときに振る uuid（echo との突き合わせ。使い回さない） */
  uuid?: string;
  /** 流し込んだ後に CLI の内部のターンが終わった（result を見た） */
  sawResult?: boolean;
  /** 添付（画像）。区切りでは渡せないので、作業の後で送る */
  attachments?: string[];
  /**
   * 声の言い足しで書き替えた前の頼み（前の言い方がもう AI に流れていて、本文を替えられなかったとき）。
   * 渡ったら記録のその行を置き換え、渡らずに残ったら前の頼みは送らない（言い足しの本文が前の言い方を含む）
   */
  replaces?: SteerItem;
  /** 後の言い足しで書き替えられた（渡らずに残っても送らない。言い足しの本文がこの言い方を含む） */
  superseded?: boolean;
  /** 渡ったときに足した記録の行の id */
  recordId?: string;
}

export type Steers = ReturnType<typeof createSteers>;

/** delivered は AI に渡った頼み（会話の記録に足し、画面の「次の区切りで渡します」を消す） */
export function createSteers(delivered: (item: SteerItem) => void) {
  /** まだ AI に渡していないもの */
  const items: SteerItem[] = [];
  /** CLI に流し込んだが、まだ折り込まれていないもの（Pleiad の pendingSteers） */
  const pushed: SteerItem[] = [];
  let wake: (() => void) | null = null;
  let sealed = false;
  /** 流し込んだがまだ折り込まれていない頼みの本文を、AI の側の列で書き替える（Pleiad Agent の pendingSteer。pleiad.ts が渡す） */
  let rewriter: ((uuid: string, text: string) => boolean) | null = null;
  const notify = () => { const w = wake; wake = null; w?.(); };
  const take = (list: SteerItem[], i: number) => list.splice(i, 1)[0];
  /** 渡った順に知らせる */
  const deliver = (list: SteerItem[]) => { list.forEach(item => delivered(item)); return list; };
  return {
    /** 足す。区切りを過ぎた（作業の終わり）なら false（呼ぶ側が次の作業で送る） */
    push(item: SteerItem): boolean {
      if (sealed) return false;
      items.push(item);
      notify();
      return true;
    },
    /**
     * まだ渡していない頼みの本文を替える（声の言い足し）。流し込んだ後でも、AI の側の列でまだ折り込まれていなければ
     * そこを書き替える（言い方が違うだけの同じ頼みを、AI に 2 度渡さない）。もう渡った・書き替えられないなら false
     */
    replace(id: string, text: string): boolean {
      const item = items.find(x => x.id === id);
      if (item) {
        item.text = text;
        return true;
      }
      const flowing = pushed.find(x => x.id === id);
      if (!flowing?.uuid || !rewriter?.(flowing.uuid, text)) return false;
      flowing.text = text;
      return true;
    },
    /** 流し込んだ頼みを AI の側の列で書き替える口（pleiad.ts）。回の終わりに null で外す */
    setRewriter(fn: ((uuid: string, text: string) => boolean) | null): void { rewriter = fn; },
    /** 区切りで渡す。取った分は渡ったものとする */
    take(): SteerItem[] {
      return deliver(items.splice(0));
    },
    /** まだ渡していないものがあるか（流し込み済みで折り込まれていない分も含む） */
    get waiting(): number { return items.length + pushed.length; },
    /** 流し込み済みで、まだ折り込まれていない数 */
    get inFlight(): number { return pushed.length; },
    get sealed(): boolean { return sealed; },
    /** CLI・Pleiad Agent へ流す（claude.ts・pleiad.ts）。流した分は折り込みの echo を待つ。seal で終わる */
    async *stream(): AsyncGenerator<SteerItem> {
      for (;;) {
        if (sealed) return;
        const next = items.shift();
        if (next) {
          next.uuid = randomUUID();
          pushed.push(next);
          yield next;
          continue;
        }
        await new Promise<void>(resolve => { wake = resolve; });
      }
    },
    /**
     * 折り込みの echo と突き合わせ、渡った分を返す（Pleiad の takeDelivered）。
     * 1. uuid で引く 2. 本文の完全一致 3. 本文がつないだもの（まとめて取り出された分）なら、含まれる分をまとめて
     */
    echo(uuid: string | undefined, text: string | null): SteerItem[] {
      return deliver(match(uuid, text));
    },
    /**
     * 保険（Pleiad の takeLeftovers）。CLI の内部のターンが終わった（result）後に次の内部のターンが始まった（system/init）なら、
     * その result より前に流し込んで残っている分は、もう取り出されている（CLI は区切りで溜まった分を全部取り出す）
     */
    resulted(): void { for (const p of pushed) p.sawResult = true; },
    started(): SteerItem[] {
      const out: SteerItem[] = [];
      for (let i = pushed.length - 1; i >= 0; i--) if (pushed[i].sawResult) out.unshift(take(pushed, i));
      return deliver(out);
    },
    /** これ以上流さない。作業の終わり（区切りが来ない）・中断で呼ぶ */
    seal(): void {
      sealed = true;
      notify();
    },
    /** 渡せなかった分（流し込んだが折り込まれていない分と、まだの分）を取り出す */
    rest(): SteerItem[] {
      return [...pushed.splice(0), ...items.splice(0)];
    },
  };

  /** echo に当たる流し込み済みの頼み（Pleiad の takeDelivered） */
  function match(uuid: string | undefined, text: string | null): SteerItem[] {
    if (!pushed.length) return [];
    const byUuid = uuid ? pushed.findIndex(p => p.uuid === uuid) : -1;
    if (byUuid >= 0) {
      const hit = pushed[byUuid];
      const taken = [take(pushed, byUuid)];
      if (text && text !== hit.text && text.endsWith('\n' + hit.text)) {
        taken.unshift(...merged(text.slice(0, text.length - hit.text.length - 1)));
      }
      return taken;
    }
    if (text === null) return [];
    const same = pushed.findIndex(p => p.text === text);
    if (same >= 0) return [take(pushed, same)];
    return merged(text);
  }

  /** まとめて取り出された分の本文（\n でつないだもの）から、含まれる途中送信を先頭から順に取り出す（Pleiad の takeMerged） */
  function merged(text: string): SteerItem[] {
    const hits: number[] = [];
    let pos = 0;
    for (let i = 0; i < pushed.length && pos < text.length; i++) {
      const t = pushed[i].text;
      if (!t || !text.startsWith(t, pos)) continue;
      const end = pos + t.length;
      if (end !== text.length && text[end] !== '\n') continue;
      hits.push(i);
      pos = end === text.length ? end : end + 1;
    }
    if (pos !== text.length || !hits.length) return [];
    return hits.reverse().map(i => take(pushed, i)).reverse();
  }
}
