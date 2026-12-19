// 中身のない相づち・笑い声だけの発話か。依頼や質問を含む文は対象にしない。
// 照合の前に長音「ー」を消すので、「あー」「えー」「へー」「ほー」は「あ」「え」「へ」「ほ」として照合する（ーの付いた形を ACK に書いても当たらない）。
const ACK = /^(?:(?:うん|うむ|はい|はあい|ええ|えぇ|おお|おう|ああ|へえ|へぇ|ふうん|ふん|ほお|[あえおへほ]|なるほど(?:ね)?|そっか|そうそう|そうか|そうだね|そうですね|たしかに|了解|りょうかい|わかった|わかります|okay|ok|k|yes|yeah|yep|yup|ya|sure|right|alright|uh-?huh|mm+|hm+|huh|isee|gotit|nice|cool|good|great)(?:[ねよな])?)+$/i;
const LAUGH = /^(?:[はハ][はハ]+|[あア][はハ]+|[ふフ][ふフ]+|[へヘ][へヘ]+|[ひヒ][ひヒ]+|[わワ][はハ]+|[ほホ][ほホ]+|[くク][すス][くク][すス]+|[にニ][こコ][にニ][こコ]+|笑+|[わワ]ら+|[wｗ]+|草+|lol+|lmao+|rofl+|ha(?:ha)+|he(?:he)+|hi(?:hi)+|kusa)$/i;

export function isBackchannelOnly(text: string) {
  const value = String(text ?? '').replace(/[\s。、．，,.!！?？…~～・\-ーっ]+/g, '');
  if (!value) return false;
  return ACK.test(value) || LAUGH.test(value);
}
