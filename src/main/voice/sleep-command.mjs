// 声の「休んで」（アプリを休ませる言葉）。Siri・Alexa・Google アシスタントの会話を切り上げる言葉に寄せ、
// Albireo のほかの操作とぶつかる言葉（止めて・キャンセル・以上・終わり・ありがとう）は入れない。
// 発話全体がこの言葉だけのときだけ判定する（「休んでから出かける」「休みたい」のような文は AI に送る）。

/** 空白・句読点・記号と、最後に伸ばした「ー」を除く。全角英数は半角、英字は小文字、カタカナはひらがなにする */
function normalize(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s。、，．,.!！?？…‥・~〜「」『』（）()\-‐'’]/gu, '')
    .replace(/ー+$/u, '')
    .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

// 前につく言いよどみ（「もういいや、休んで」「そろそろ寝て」など）。言葉そのものは後ろに要る
const LEAD = '(?:もういいや|もういいよ|もういい|じゃあ|じゃ|では|そろそろ|もう)?';

// 休む・寝る（おやすみなさいと返す）
const REST = new RegExp(
  '^' + LEAD + '(?:' + [
    '(?:休んで|やすんで)(?:ください|下さい)?(?:ね|よ)?',
    'お(?:やすみ|休み)(?:なさい)?(?:ね|よ)?',
    '(?:寝て|ねて)(?:ください|下さい)?(?:ね|よ)?',
    '眠って(?:ください|下さい)?(?:ね|よ)?',
    'すりーぷ',
    'goodnight', 'gotosleep',
  ].join('|') + ')$',
  'u',
);

// 別れ・切り上げ（バイバイと返す。good bye・good-bye・bye-bye は記号を除いてから当てる）
const BYE = new RegExp(
  '^' + LEAD + '(?:' + [
    'さようなら', 'さよなら', 'ばいばい', 'またね', 'じゃあね', 'もういい(?:や|よ|ね)?', 'おしまい',
    'また明日(?:ね|よ)?', 'またあした(?:ね|よ)?',
    '(?:今日は)?(?:もう)?ここまで(?:にしよう|にする|にするね|にするよ|でいい|でいいよ)?(?:ね|よ)?',
    'goodbye', 'byebye', 'bye',
  ].join('|') + ')$',
  'u',
);

/** 発話全体が休む言葉なら 'rest'（休む・寝る）か 'bye'（別れ・切り上げ）。違えば null */
export function sleepKind(text) {
  const t = normalize(text);
  if (REST.test(t)) return 'rest';
  if (BYE.test(t)) return 'bye';
  return null;
}

/** 発話全体が「休んで」などの言葉だけか */
export function isSleepCommand(text) {
  return sleepKind(text) !== null;
}

/** 休む前に言うひとこと */
export function sleepFarewell(kind, lang = 'ja') {
  if (lang === 'en') return kind === 'rest' ? 'Good night' : 'Bye';
  return kind === 'rest' ? 'おやすみなさい' : 'バイバイ';
}
