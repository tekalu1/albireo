import { expect, it } from 'vitest';
import { isBackchannelOnly } from '../../../src/main/voice/backchannel';

it.each(['うん', 'うん。', 'うんうん', 'はい', 'はい。', 'はーい', 'ええ', 'お願いします', 'なるほど',
  'ハハハ', 'あははは', 'ふふっ', '笑', 'www', 'haha', 'lol', 'OK', 'yes', 'uh-huh', 'ありがとう'])(
  '相づち・笑い声だけと判定する (%s)', text => {
    // 「お願いします」「ありがとう」は相づちとして扱わない（依頼・返礼の文になり得る）。
    const expected = !['お願いします', 'ありがとう'].includes(text);
    expect(isBackchannelOnly(text)).toBe(expected);
  });

it.each(['うん、描いて', 'はい、東京の人口は？', 'ハハハ、それで？', 'うん。閉じて', '東京のウィキペディア', '電卓で 12×34', ''])(
  '依頼や質問を含む文は相づちとして捨てない (%s)', text => {
    expect(isBackchannelOnly(text)).toBe(false);
  });

it.each(['あー', 'えー', 'へー', 'ほー', 'おー', 'あーあー', 'ふーん', 'はーい', 'えー。', 'あ'])(
  '長音の付いた相づち・言いよどみも相づちと判定する (%s)', text => {
    expect(isBackchannelOnly(text)).toBe(true);
  });

it.each(['えー、天気を教えて', 'あー、それ閉じて', 'へー、もっと詳しく'])(
  '長音の相づちの後に依頼が続く文は捨てない (%s)', text => {
    expect(isBackchannelOnly(text)).toBe(false);
  });
