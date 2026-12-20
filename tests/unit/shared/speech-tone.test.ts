// 文の調子の印（[[tone:X]]）を流れから剥がす（src/shared/speech-tone.ts）
import { describe, expect, it } from 'vitest';
import { createToneStreamParser, parseToneText, type TonePiece } from '../../../src/shared/speech-tone';

/** 差分を順に入れて、最後に flush する。出た本文・区切り・全体の調子 */
function run(chunks: string[]) {
  const parser = createToneStreamParser();
  const pieces: TonePiece[] = [];
  // 印の付かない区切りは直前の区切りの続き（差分の割れ目では分けない）
  const add = (ps: TonePiece[]) => {
    for (const p of ps) {
      const last = pieces.at(-1);
      if (last && !p.tone) last.text += p.text; else pieces.push({ ...p });
    }
  };
  for (const c of chunks) add(parser.push(c));
  add(parser.flush());
  return { text: pieces.map((p) => p.text).join(''), tones: pieces.filter((p) => p.tone).map((p) => [p.tone, p.text]), tone: parser.tone() };
}

describe('印を剥がす', () => {
  it('強調の途中で差分が割れても記号を出さず、計算やコードの星印は残す', () => {
    const raw = '**Annual** costs 2 * 3. `x ** 2`\n```js\nx ** 2\n```\n**Done.**';
    for (let i = 0; i <= raw.length; i++) {
      expect(run([raw.slice(0, i), raw.slice(i)]).text).toBe('Annual costs 2 * 3. `x ** 2`\n```js\nx ** 2\n```\nDone.');
    }
  });

  it('二重括弧の印を剥がし、直後の半角空白 1 つも捨てる', () => {
    const r = parseToneText('[[tone:alert]] この操作は元に戻せません。');
    expect(r.text).toBe('この操作は元に戻せません。');
    expect(r.pieces).toEqual([{ text: 'この操作は元に戻せません。', tone: 'alert' }]);
    expect(r.tone).toBe('alert');
  });

  it('空白は 1 つだけ捨てる（2 つ目からは本文）', () => {
    expect(parseToneText('[[tone:highlight]]  要点です。').text).toBe(' 要点です。');
  });

  it('一重括弧・大文字小文字の揺れも印として読む', () => {
    expect(parseToneText('[tone:alert]危ないです。').pieces).toEqual([{ text: '危ないです。', tone: 'alert' }]);
    expect(parseToneText('[[Tone:HIGHLIGHT]]結論です。').pieces).toEqual([{ text: '結論です。', tone: 'highlight' }]);
    expect(parseToneText('[TONE:Ask] どうしますか？').pieces).toEqual([{ text: 'どうしますか？', tone: 'ask' }]);
    expect(parseToneText('[[tone:normal]]ふつうです。').tone).toBe('normal');
  });

  it('割れて届いた印も 1 文字も漏らさない', () => {
    const r = run(['[[to', 'ne:ale', 'rt]]危ないです']);
    expect(r.text).toBe('危ないです');
    expect(r.tones).toEqual([['alert', '危ないです']]);
    // 1 文字ずつ
    const chars = run([...'前置きです。[[tone:highlight]] 結論はこれです。']);
    expect(chars.text).toBe('前置きです。結論はこれです。');
    expect(chars.tones).toEqual([['highlight', '結論はこれです。']]);
  });

  it('印だけが届き、本文が次の差分で来ても、その本文に調子を付ける', () => {
    const parser = createToneStreamParser();
    expect(parser.push('[[tone:ask]]')).toEqual([]);
    expect(parser.push(' 送りますか？')).toEqual([{ text: '送りますか？', tone: 'ask' }]);
  });
});

describe('ふつうの [ を壊さない', () => {
  it.each([
    'こちらの[リンク](https://example.com)を見てください。',
    '値は arr[0] です。',
    '- [x] 済み\n- [ ] まだ',
    '配列 [1, 2] を返します。',
    '[t] と [to] と [tone] と [tone:] と [tone:al] は印ではありません。',
    '[[link]] と [[name]] と [[tone-alert]] は印ではありません。',
    '[',
    '末尾が [[',
  ])('そのまま流す：%s', (text) => {
    expect(parseToneText(text).text).toBe(text);
    // 1 文字ずつ届いても同じ
    expect(run([...text]).text).toBe(text);
  });

  it('括弧の数の書き損じも印として読み、[ ] を漏らさない', () => {
    expect(parseToneText('[[tone:alert] 消えます。').pieces).toEqual([{ text: '消えます。', tone: 'alert' }]);
    expect(run([...'[tone:alert]] 消えます。']).tones).toEqual([['alert', '消えます。']]);
    expect(run([...'[tone:alert]] 消えます。']).text).toBe('消えます。');
  });

  it('外れた後ろから印が始まっても読む（[[[tone:alert]]）', () => {
    const r = parseToneText('[[[tone:alert]]危険です。');
    expect(r.text).toBe('[危険です。');
    expect(r.pieces.at(-1)).toEqual({ text: '危険です。', tone: 'alert' });
  });

  it('終わりの印の断片も本文には出さない', () => {
    const parser = createToneStreamParser();
    expect(parser.push('見てください [[tone:hi')).toEqual([{ text: '見てください ' }]);
    expect(parser.flush()).toEqual([]);
  });

  it.each(['[[/tone:ask]]', '[[/tone]]', '[[tone:off]]', '[[tone:alarm]]', '[[other-name:abc]]',
    '[[point:100]]', '[[point:x]]', '[[tone:a', '[[/tone:a'])('印 %s はどこで割れても本文に出さない', (tag) => {
    for (let i = 0; i <= tag.length; i++) {
      const parser = createToneStreamParser();
      expect(parser.push(tag.slice(0, i))).toEqual([]);
      expect(parser.push(tag.slice(i))).toEqual([]);
      expect(parser.flush()).toEqual([]);
    }
    expect(run([...('前' + tag + '後')]).text).toBe('前後');
  });

  it('コードの塊の中の印は読まず、そのまま流す', () => {
    const text = '例です。\n```md\n[[tone:alert]] サンプル\n```\n以上です。';
    const r = parseToneText(text);
    expect(r.text).toBe(text);
    expect(r.tone).toBe('normal');
    // 割れて届いても同じ（``` の途中で割れる）
    expect(run(['例です。\n`', '``\n[[tone', ':alert]] x\n``', '`\n[[tone:ask]]いいですか？']).text)
      .toBe('例です。\n```\n[[tone:alert]] x\n```\nいいですか？');
  });
});

describe('文ごとの調子と、返事の全体の調子', () => {
  it('highlight → normal → ask の 3 文', () => {
    const r = run(['[[tone:highlight]]結論は金曜です。', '理由は在庫です。', '[[tone:ask]]進めてよいですか？']);
    expect(r.text).toBe('結論は金曜です。理由は在庫です。進めてよいですか？');
    expect(r.tones).toEqual([['highlight', '結論は金曜です。理由は在庫です。'], ['ask', '進めてよいですか？']]);
    expect(r.tone).toBe('ask');
  });

  it('最後の文が ask でなければ alert ＞ highlight ＞ normal', () => {
    expect(parseToneText('[[tone:ask]]どうしますか？ 必要なら言ってください。').tone).toBe('normal');
    expect(parseToneText('[[tone:highlight]]要点です。[[tone:alert]]消えます。以上です。').tone).toBe('alert');
    expect(parseToneText('[[tone:highlight]]要点です。以上です。').tone).toBe('highlight');
    expect(parseToneText('[[tone:alert]]消えます。[[tone:ask]]よろしいですか？').tone).toBe('ask');
    expect(parseToneText('調べました。').tone).toBe('normal');
    expect(parseToneText('').tone).toBe('normal');
  });

  it('小数点・版の番号では文を切らない（ask のまま）', () => {
    expect(parseToneText('[[tone:ask]]v1.2 にしますか？').tone).toBe('ask');
    expect(parseToneText('[[tone:ask]] Shall I use 3.14?').tone).toBe('ask');
  });

  it('文の後の絵文字・閉じ括弧では ask を外さない', () => {
    expect(parseToneText('[[tone:ask]]送ってもいいですか？🙂').tone).toBe('ask');
  });

  it('質問が続く会話・危険が複数ある返事を数で絞らない', () => {
    const r = parseToneText('[[tone:alert]]1 つ目は消えます。[[tone:alert]]2 つ目も上書きされます。');
    expect(r.pieces.map((p) => p.tone)).toEqual(['alert', 'alert']);
  });

  it('返事の末尾に置かれた印（直しますか？[[tone:ask]]）も、flush で返事の調子に反映し、文字は漏らさない', () => {
    const r = run(['直しますか？', '[[tone:', 'ask]]']);
    expect(r.text).toBe('直しますか？');
    expect(r.text).not.toContain('[');
    expect(r.tone).toBe('ask');
    expect(parseToneText('消えます。[[tone:alert]]').tone).toBe('alert');
  });
});

// 指差しの印（[[point:N]]）。話している箇所の印の番号を読み上げと同じ時計で動かす
describe('指差しの印', () => {
  /** 差分を順に入れて flush まで。出た区切りをそのまま返す */
  function pieces(chunks: string[]) {
    const parser = createToneStreamParser();
    const out: TonePiece[] = [];
    for (const c of chunks) out.push(...parser.push(c));
    out.push(...parser.flush());
    return out;
  }
  const text = (ps: TonePiece[]) => ps.map((p) => p.text).join('');

  it('二重・一重括弧の番号を読み、直後の空白 1 つを捨てる', () => {
    expect(parseToneText('[[point:1]] 前半で照合します。').pieces).toEqual([{ text: '前半で照合します。', point: { index: 1 } }]);
    expect(parseToneText('[point:12]後半です。').pieces).toEqual([{ text: '後半です。', point: { index: 12 } }]);
  });

  it('off と 0 は指差しを外す（index null）', () => {
    for (const tag of ['[[point:off]]', '[point:off]', '[[point:0]]']) {
      expect(parseToneText(`${tag}おわり。`).pieces).toEqual([{ text: 'おわり。', point: { index: null } }]);
    }
  });

  it('対象（screen・c1）を読む', () => {
    expect(parseToneText('[[point:screen:1]]画面です。').pieces[0].point).toEqual({ index: 1, target: 'screen' });
    expect(parseToneText('[[point:c1:2]]表です。').pieces[0].point).toEqual({ index: 2, target: 'c1' });
    expect(parseToneText('[[point:screen:off]]x').pieces[0].point).toEqual({ index: null, target: 'screen' });
    expect(parseToneText('[[point:c1:off]]x').pieces[0].point).toEqual({ index: null, target: 'c1' });
  });

  it('括弧の数のずれも印として読む', () => {
    expect(parseToneText('[[point:2]x').pieces).toEqual([{ text: 'x', point: { index: 2 } }]);
    expect(parseToneText('[point:2]]x').pieces).toEqual([{ text: 'x', point: { index: 2 } }]);
  });

  it('1 文字ずつ割れて届いても漏らさない', () => {
    const ps = pieces([...'全体です。[[point:1]]前半です。[[point:2]] 後半です。']);
    expect(text(ps)).toBe('全体です。前半です。後半です。');
    expect(ps.filter((p) => p.point).map((p) => [p.point?.index, p.text[0]])).toEqual([[1, '前'], [2, '後']]);
  });

  it('調子と指差しが続けて付いても両方残す（順番は問わない）', () => {
    expect(parseToneText('[[point:3]][[tone:highlight]]止めます。').pieces).toEqual([{ text: '止めます。', tone: 'highlight', point: { index: 3 } }]);
    expect(parseToneText('[[tone:alert]] [[point:2]]危険です。').pieces).toEqual([{ text: '危険です。', tone: 'alert', point: { index: 2 } }]);
  });

  it('印が最後に残ったら、空の本文で指差しだけを流す', () => {
    const parser = createToneStreamParser();
    expect(parser.push('終わりです。[[point:off]]')).toEqual([{ text: '終わりです。' }]);
    expect(parser.flush()).toEqual([{ text: '', point: { index: null } }]);
  });

  it('コードブロックの中は剥がさない', () => {
    const src = '```\n[[point:1]]\n```';
    expect(parseToneText(src).text).toBe(src);
  });

  it('ふつうの [ ]は壊さない', () => {
    for (const s of ['[リンク](https://example.com)', 'arr[0] と [point]']) {
      expect(parseToneText(s).text).toBe(s);
    }
  });
});
