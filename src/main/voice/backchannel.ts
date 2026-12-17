// 中身のない相づち・笑い声だけの発話か。依頼や質問を含む文は対象にしない。
const ACK = /^(?:(?:うん|うむ|はい|はーい|はあい|ええ|えぇ|えー|おー|おお|おう|ああ|あー|へえ|へー|へぇ|ふうん|ふーん|ふん|ほお|ほー|なるほど(?:ね)?|そっか|そうそう|そうか|そうだね|そうですね|たしかに|了解|りょうかい|わかった|わかります|okay|ok|k|yes|yeah|yep|yup|ya|sure|right|alright|uh-?huh|mm+|hm+|huh|isee|gotit|nice|cool|good|great)(?:[ねよな])?)+$/i;
const LAUGH = /^(?:[はハ][はハ]+|[あア][はハ]+|[ふフ][ふフ]+|[へヘ][へヘ]+|[ひヒ][ひヒ]+|[わワ][はハ]+|[ほホ][ほホ]+|[くク][すス][くク][すス]+|[にニ][こコ][にニ][こコ]+|笑+|[わワ]ら+|[wｗ]+|草+|lol+|lmao+|rofl+|ha(?:ha)+|he(?:he)+|hi(?:hi)+|kusa)$/i;

export function isBackchannelOnly(text: string) {
  const value = String(text ?? '').replace(/[\s。、．，,.!！?？…~～・\-ーっ]+/g, '');
  if (!value) return false;
  return ACK.test(value) || LAUGH.test(value);
}
