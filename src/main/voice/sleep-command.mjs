// 声の「休んで」（アプリを休ませる言葉）。Siri・Alexa・Google アシスタントの会話を切り上げる言葉に寄せ、
// Albireo のほかの操作とぶつかる言葉（止めて・キャンセル・以上・終わり）と、日常会話で出やすい「ありがとう」は入れない。
// 発話全体がこの言葉だけのときだけ true（「休んでから出かける」のような文は AI に送る）。

/** 空白・句読点・記号と、最後に伸ばした「ー」を除く。全角英数は半角、英字は小文字、カタカナはひらがなにする */
function normalize(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s。、，．,.!！?？…‥・~〜「」『』（）()\-‐]/gu, '')
    .replace(/ー+$/u, '')
    .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

const SLEEP = new RegExp(
  '^(?:' + [
    // 休む系
    '(?:休んで|やすんで)(?:ください|下さい)?(?:ね|よ)?',
    'お(?:やすみ|休み)(?:なさい)?(?:ね|よ)?',
    '(?:寝て|ねて)(?:ください|下さい)?(?:ね|よ)?',
    '眠って(?:ください|下さい)?(?:ね|よ)?',
    'すりーぷ',
    // 別れ・切り上げ
    'さようなら', 'さよなら', 'ばいばい', 'またね', 'もういい(?:よ|ね)?', 'おしまい',
    // 英語（good bye・good-bye・bye-bye は記号を除いてから当てる）
    'goodbye', 'byebye', 'bye', 'goodnight', 'gotosleep',
  ].join('|') + ')$',
  'u',
);

/** 発話全体が「休んで」などの言葉だけか */
export function isSleepCommand(text) {
  return SLEEP.test(normalize(text));
}
