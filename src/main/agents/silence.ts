// 「言うことが無い」と終える仕組み（Pleiad の core/bots/silence.mjs の SILENT_MARK と、通話の core/bots/call-reply.mjs の deltas の写し）。
// AI が返事の頭に [[no-reply]] だけを書いたら、字幕にも読み上げにも出さない。
// 頭の数文字が印の頭と同じ間は流さずに待ち、印と違うと分かったところで溜めた分を流す（Pleiad の call-reply と同じ）。
// 道具の呼び出しで返事の流れは区切られるので、区切りごとに判定し直す（作業の後の「言うことが無い」も印で終えられる）。
export const SILENT_MARK = '[[no-reply]]';

/**
 * Albireo に向けた頼み・問いでない発話（独り言・ほかの人への言葉・雑音・考えながらの言いかけ）に答えない指示。
 * Pleiad の通話の指示（call-turn.mjs の「If no answer is needed, return only [[no-reply]]」）と guide.bot.silent を 1 文にしたもの
 */
export const SILENT_EN = `If the latest message is not a request or question for you (muttering, words to someone else, noise, a half-finished thought), reply with only ${SILENT_MARK}: nothing is shown or spoken. ` +
  'A remark about the work or the screen in front of you ("the picture size looks wrong", "that is too dark") is a request to fix it: act on it, do not stay silent.';
export const SILENT_JA = `最新の発話があなたへの頼み・問いでない（独り言・ほかの人への言葉・雑音・考えながらの言いかけ）ときは、${SILENT_MARK} だけを返す（字幕にも読み上げにも出ない）。` +
  '作業や画面の様子の指摘（「絵の大きさが違うみたい」「暗すぎる」）は直してほしいという頼み。黙らず直す。';

export const silentFor = (lang: 'ja' | 'en') => (lang === 'ja' ? SILENT_JA : SILENT_EN);

export function createSilence(out: (text: string) => void) {
  let mode: 'open' | 'speak' | 'silent' = 'open';
  let held = '';
  const flush = () => {
    if (mode !== 'open' || !held) return;
    const text = held;
    held = '';
    mode = 'speak';
    out(text);
  };
  return {
    /** 返事の断片。印で始まる区切りは捨て、そうでなければ流す */
    push(text: string): void {
      if (mode === 'speak') { out(text); return; }
      if (mode === 'silent') return;
      held += text;
      const head = held.trimStart();
      if (head.startsWith(SILENT_MARK)) { mode = 'silent'; held = ''; return; }
      if (SILENT_MARK.startsWith(head)) return;
      const text2 = held;
      held = '';
      mode = 'speak';
      out(text2);
    },
    /** 区切り（道具の呼び出し）。溜めた分を流し、次の区切りを判定し直す */
    reset(): void {
      flush();
      mode = 'open';
    },
    /** 返事の終わり。印の頭と同じまま終わった分（「[[」だけなど）は、印ではないので流す */
    flush,
  };
}
